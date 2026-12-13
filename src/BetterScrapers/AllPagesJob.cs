using System.Text.Json;
using System.Text.Json.Nodes;
using Cove.Core.Interfaces;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Mvc.Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Cove.BetterScrapers;

public record MatchRules(bool Duration, double Seconds, bool Fingerprints, int Minimum)
{
    public bool Accept(double? local, double? remote, int matches) =>
        (!Duration || local.HasValue && remote.HasValue && Math.Abs(local.Value - remote.Value) <= Seconds)
        && (!Fingerprints || matches >= Minimum);
}

public record AllPagesRequest(int[] Ids, int PageSize, string Source, MatchRules Rules, JsonObject Config);

internal sealed class AllPagesJob(IServiceScopeFactory scopes, AllPagesRequest request, BetterScrapersSettings settings)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly object QueueLock = new();
    private static string? lastJob;
    private readonly JsonObject config = request.Config;
    private bool Flag(string key, bool fallback = true) => config[key]?.GetValue<bool>() ?? fallback;

    public static IResult Queue(HttpContext context, AllPagesRequest input, BetterScrapersSettings settings)
    {
        if (input.Ids is not { Length: > 0 } || input.Ids.Any(id => id <= 0) ||
            input.PageSize < 1 || input.Config is null || input.Rules is null ||
            input.Rules.Seconds < 0 || input.Rules.Minimum < 1 || string.IsNullOrWhiteSpace(input.Source) ||
            !(input.Source.StartsWith("metadata-server:") || input.Source.StartsWith("scraper:")))
            return Results.BadRequest(new { message = "Invalid page selection or match rules." });
        if (input.Source.StartsWith("scraper:") && (input.Rules.Duration || input.Rules.Fingerprints))
            return Results.BadRequest(new { message = "Scrapers lack duration and fingerprint evidence." });
        var services = context.RequestServices;
        var jobs = services.GetRequiredService<IJobService>();
        var job = new AllPagesJob(services.GetRequiredService<IServiceScopeFactory>(),
            input with { Ids = input.Ids.Distinct().ToArray() }, settings);
        lock (QueueLock)
        {
            if (lastJob != null && jobs.GetJob(lastJob)?.Status is JobStatus.Pending or JobStatus.Running)
                return Results.Conflict(new { message = "An all-pages job is already queued or running." });
            lastJob = jobs.Enqueue("better-scrapers", $"Scrape and apply all pages ({input.Ids.Length} videos)", job.Run);
            return Results.Ok(new { id = lastJob });
        }
    }
    internal async Task Run(IJobProgress progress, CancellationToken ct)
    {
        int scanned = 0, applied = 0, failed = 0, page = 0;
        int total = request.Ids.Length;
        var pages = (int)Math.Ceiling((double)total / request.PageSize);
        string Summary() => $"{scanned}/{total} scanned, {applied} applied, {scanned - applied - failed} skipped, {failed} failed";
        try
        {
            foreach (var ids in request.Ids.Chunk(request.PageSize))
            {
                page++;
                var pending = new List<(int Id, JsonObject Body, Guid? Attempt)>();
                int start = scanned;
                foreach (var id in ids)
                {
                    ct.ThrowIfCancellationRequested();
                    if (scanned > 0 && scanned % settings.BatchSize == 0)
                        await Task.Delay(TimeSpan.FromSeconds(settings.PauseSeconds), ct);
                    progress.Report((start + (scanned - start) * .5) / total, $"Page {page}/{pages} · searching {scanned + 1}/{total}");
                    try
                    {
                        var match = await Search(id, ct);
                        if (match != null) pending.Add((id, match.Value.Body, match.Value.Attempt));
                    }
                    catch (Exception ex) when (!ct.IsCancellationRequested) { Log(id, ex); failed++; }
                    scanned++;
                }
                int index = 0;
                foreach (var item in pending)
                {
                    ct.ThrowIfCancellationRequested();
                    progress.Report((start + ids.Length * (.5 + .5 * index++ / pending.Count)) / total,
                        $"Page {page}/{pages} · applying {index}/{pending.Count} · {applied} applied");
                    try
                    {
                        await using var scope = scopes.CreateAsyncScope();
                        var host = new Host(scope.ServiceProvider);
                        if (item.Attempt is Guid attempt)
                            await host.Invoke("ApplyVideoAttemptAsync", attempt, item.Body, ct);
                        else
                            await host.Invoke("ImportFromMetadataServer", item.Id, item.Body, ct);
                        applied++;
                    }
                    catch (Exception ex) when (!ct.IsCancellationRequested) { Log(item.Id, ex); failed++; }
                }
                progress.Report((double)scanned / total, Summary());
            }
            if (failed == total) throw new InvalidOperationException(Summary() + ". See Cove logs for the first error.");
            progress.SetSummary(Summary());
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            progress.Report((double)scanned / total, "Cancelled · " + Summary());
            throw;
        }
    }

    private void Log(int id, Exception error)
    {
        using var scope = scopes.CreateScope();
        scope.ServiceProvider.GetRequiredService<ILogger<AllPagesJob>>().LogWarning(error, "All pages failed for video {Id}", id);
    }

    private async Task<(JsonObject Body, Guid? Attempt)?> Search(int id, CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var host = new Host(scope.ServiceProvider);
        var video = await host.Invoke("GetById", id, ct);
        var file = video["files"]?.AsArray().FirstOrDefault(f => f?["id"]?.ToString() == video["primaryFileId"]?.ToString());
        var filename = Path.GetFileNameWithoutExtension(file?["basename"]?.ToString());
        var term = config["queryMode"]?.ToString() switch {
            "filename" => filename,
            "path" => file?["path"]?.ToString(),
            "dir" => file?["path"]?.ToString().Replace('\\','/').Split('/').SkipLast(1).LastOrDefault(),
            _ => video["title"]?.ToString()
        };
        if (string.IsNullOrWhiteSpace(term)) term = filename;
        var mode = config["queryMode"]?.ToString() ?? "auto";
        if (mode == "metadata" || (mode == "auto" && video["date"] != null && video["studioName"] != null))
        {
            var names = video["performers"]?.AsArray().Select(p => p?["name"]?.ToString()) ?? [];
            term = $"{video["date"]} {video["studioName"]} {string.Join(" ", names)} {video["title"]}";
        }
        term = (term ?? "").Replace('_', ' ').Replace('.', ' ');
        foreach (var pattern in config["denylist"]?.AsArray() ?? [])
        {
            try
            {
                term = System.Text.RegularExpressions.Regex.Replace(term, pattern!.ToString(), "",
                    System.Text.RegularExpressions.RegexOptions.IgnoreCase, TimeSpan.FromMilliseconds(100));
            }
            catch (ArgumentException) { /* Cove ignores invalid denylist entries. */ }
        }
        term = term.Trim();
        var source = request.Source.Split(':', 2)[1];
        JsonNode? match;
        Guid? attempt = null;
        if (request.Source.StartsWith("scraper:"))
        {
            var url = video["urls"]?.AsArray().FirstOrDefault()?.ToString();
            bool useUrl = config["defaultScraperInputKind"]?.ToString() == "url";
            var result = await host.Invoke("CreateAttemptAsync", new JsonObject {
                ["scraperId"] = source, ["entityType"] = "video", ["entityId"] = id,
                ["inputKind"] = useUrl ? "url" : "name", ["name"] = useUrl ? null : term, ["url"] = useUrl ? url : null
            }, ct);
            if (result["status"]?.ToString().ToLowerInvariant() == "failure") throw new InvalidOperationException("Scrape failed.");
            attempt = Guid.Parse(result["id"]!.ToString());
            var data = result["candidateResultsJson"] ?? result["resultJson"];
            if (data == null) return null;
            match = JsonNode.Parse(data.ToString());
            if (match is JsonArray candidates) match = candidates.FirstOrDefault();
        }
        else
        {
            var strategy = config["bulkMatchStrategy"]?.ToString() ?? "remote-id-and-fingerprint-text";
            var results = await host.Invoke("SearchMetadataServer", id, term, source, strategy, ct);
            match = results.AsArray().FirstOrDefault();
        }
        if (match == null || !request.Rules.Accept(file?["duration"]?.GetValue<double>(),
            match["duration"]?.GetValue<double>(), match["matchCount"]?.GetValue<int>() ?? 0)) return null;
        var fields = new JsonObject();
        var replace = new JsonArray();
        foreach (var key in new[] { "title", "code", "details", "director", "date", "productionDate" })
        {
            var manual = video["fieldProvenance"]?.AsArray().Any(p =>
                string.Equals(p?["fieldKey"]?.ToString(), key, StringComparison.OrdinalIgnoreCase)
                && p?["sourceKey"]?.ToString().ToLowerInvariant() is "manual" or "user") == true;
            var update = !manual && !string.IsNullOrWhiteSpace(match[key]?.ToString());
            fields[key] = update ? "overwrite" : "ignore";
            if (update) replace.Add(key);
        }
        var body = new JsonObject { ["markOrganized"] = Flag("markOrganized", false) };
        var modes = new JsonObject { ["urls"] = "merge" };
        fields["urls"] = "merge";
        foreach (var name in new[] { "Tags", "Performers", "Studio" })
        {
            var key = name.ToLowerInvariant();
            var enabled = Flag("set" + name);
            var collectionMode = name == "Studio" ? "replace" : "merge";
            modes[key] = enabled ? collectionMode : "skip";
            fields[key] = enabled ? (name == "Studio" ? "overwrite" : "merge") : "ignore";
            body["set" + name] = enabled;
            body["onlyExisting" + name] = Flag("onlyExisting" + name);
            body["createMissing" + name] = !Flag("onlyExisting" + name);
        }
        if (attempt != null)
        {
            body["hydratePerformers"] = true;
            body["replaceFields"] = replace;
            body["collectionModes"] = modes;
            body["selectedCandidateIndex"] = 0;
        }
        else
        {
            body["endpoint"] = match["endpoint"]!.ToString();
            body["videoId"] = match["id"]!.ToString();
            body["fieldStrategies"] = fields;
            body["performerGenders"] = config["performerGenders"]?.DeepClone();
            body["setCoverImage"] = Flag("setCoverImage") && video["imagePath"] == null;
        }
        return (body, attempt);
    }

    // Resolve the running host's concrete types without shipping Cove.Api or its database assemblies.
    private sealed class Host(IServiceProvider services)
    {
        public async Task<JsonNode> Invoke(string name, params object?[] args)
        {
            var descriptors = services.GetRequiredService<IActionDescriptorCollectionProvider>();
            var type = descriptors.ActionDescriptors.Items.OfType<ControllerActionDescriptor>()
                .First(a => a.ControllerName == "Videos").ControllerTypeInfo.AsType();
            bool scraper = name.EndsWith("AttemptAsync");
            if (scraper) type = type.Assembly.GetType("Cove.Api.Services.ScrapeAttemptService", true)!;
            var target = scraper ? services.GetRequiredService(type) : ActivatorUtilities.CreateInstance(services, type);
            if (target is ControllerBase controller)
                controller.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { RequestServices = services } };
            var method = type.GetMethod(name) ?? throw new MissingMethodException(name);
            var parameters = method.GetParameters();
            for (int i = 0; i < args.Length; i++)
                if (args[i] is JsonObject body) args[i] = body.Deserialize(parameters[i].ParameterType, Json);
            var task = (Task)method.Invoke(target, args)!;
            await task;
            var response = task.GetType().GetProperty("Result")!.GetValue(task);
            if (response is IConvertToActionResult mvc)
            {
                var action = mvc.Convert();
                if (action is not ObjectResult obj || obj.StatusCode >= 400)
                    throw new InvalidOperationException($"Cove rejected {name}: {action.GetType().Name}");
                response = obj.Value;
            }
            return JsonSerializer.SerializeToNode(response, Json) ?? throw new InvalidOperationException($"No response from {name}");
        }
    }
}
