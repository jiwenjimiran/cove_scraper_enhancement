using Cove.BetterScrapers;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Mvc.Infrastructure;
using System.Text.Json.Nodes;

internal sealed class BatchChecks : IActionDescriptorCollectionProvider, Cove.Core.Interfaces.IJobProgress
{
    public ActionDescriptorCollection ActionDescriptors { get; } = new([
        new ControllerActionDescriptor { ControllerName = "Videos", ControllerTypeInfo = (System.Reflection.TypeInfo)typeof(FakeVideos) }
    ], 1);
    private double progress;
    public void Report(double value, string? message = null) => progress = value;
    public static async Task Run()
    {
        var checks = new BatchChecks();
        await using var services = new ServiceCollection().AddLogging()
            .AddSingleton<IActionDescriptorCollectionProvider>(checks).BuildServiceProvider();
        var input = new AllPagesRequest([1,2,3,4,5], 2, "metadata-server:test", new(true,10,true,1), new() { ["onlyExistingPerformers"] = false });
        var job = new AllPagesJob(services.GetRequiredService<IServiceScopeFactory>(), input, new() { PauseSeconds = 0 });
        await job.Run(checks, default);
        if (checks.progress != 1 || string.Join(",",FakeVideos.Events) != "s1,s2,a1,s3,s4,a3,a4,s5,a5")
            throw new Exception("Unexpected page order: " + string.Join(",",FakeVideos.Events));
        try { await job.Run(checks, new CancellationToken(true)); throw new Exception("Cancellation ignored"); }
        catch (OperationCanceledException) {}
        Console.WriteLine("PASS: page boundaries, skipped match, failed import, progress and cancellation");
    }
}

public class FakeVideos : ControllerBase
{
    public static readonly List<string> Events = [];
    public Task<ActionResult<object>> GetById(int id, CancellationToken ct) =>
        Task.FromResult<ActionResult<object>>(Ok(new {primaryFileId=id, files=new[]{new{id,duration=100}}}));
    public Task<ActionResult<object>> SearchMetadataServer(int id, string term, string source, string strategy, CancellationToken ct)
    {
        Events.Add("s"+id);
        return Task.FromResult<ActionResult<object>>(Ok(new[]{new {endpoint=source,id="remote",duration=100,matchCount=id==2?0:1}}));
    }
    public Task<ActionResult<object>> ImportFromMetadataServer(int id, JsonObject dto, CancellationToken ct)
    {
        if (dto["onlyExistingPerformers"]?.GetValue<bool>() != false || dto["setPerformers"]?.GetValue<bool>() != true || dto["performerGenders"] != null)
            throw new Exception("Incorrect performer settings");
        Events.Add("a"+id);
        if (id == 3) throw new InvalidOperationException("Simulated failure");
        return Task.FromResult<ActionResult<object>>(Ok(new {id}));
    }
}
