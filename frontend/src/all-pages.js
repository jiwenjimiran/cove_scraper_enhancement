import { request } from "./api.js";

// Read the active video page's query observers, including filters that never
// appear in the URL. Never fall back to running against the whole library.
export function pageQuery(list) {
  const key = Object.keys(list).find(name => name.startsWith("__reactFiber$"));
  for (let fiber = list[key]; fiber; fiber = fiber.return) {
    const queries = [];
    for (let hook = fiber.memoizedState; hook; hook = hook.next) {
      const observer = hook.memoizedState;
      if (typeof observer?.getCurrentQuery === "function") queries.push(observer.getCurrentQuery());
    }
    const page = queries.find(q => q.queryKey[0] === "videos" && q.queryKey[1]?.perPage > 0);
    if (!page) continue;
    const [, findFilter, objectFilter, filterExpression, mode, aggregate] = page.queryKey;
    if (mode === "visual" && findFilter.q) return;
    const count = queries.find(q => q.queryKey[0] === "videos" && q.queryKey[1] === "aggregate");
    const total = aggregate ? count?.state.data?.count : page.state.data?.totalCount;
    if (!total || !page.state.data?.items?.length) return;
    return {findFilter, objectFilter, filterExpression, total, items:page.state.data.items};
  }
}

export function importConfig(saved) {
  const config = {...saved};
  const genders = saved.performerGenders;
  if (!Array.isArray(genders)) return config;
  const keys = new Set(genders.map(value => value.replace(/[^a-z0-9]/gi, "").toUpperCase()));
  // Mirror Cove's migration of the formerly inactive gender controls.
  if ((saved.configVersion ?? 0) < 2) {
    if (!genders.length) delete config.performerGenders;
    else if (!keys.has("UNKNOWN")) {
      config.performerGenders = [...genders, "Unknown"];
      keys.add("UNKNOWN");
    }
  }
  const all = ["FEMALE", "MALE", "TRANSGENDERFEMALE", "TRANSGENDERMALE", "INTERSEX", "NONBINARY", "UNKNOWN"];
  if (all.every(key => keys.has(key))) delete config.performerGenders;
  return config;
}

export function createAllPages(document) {
  const button = document.createElement("button");
  button.dataset.allPages = "";
  button.type = "button";
  button.className = "rounded bg-green-600 px-3 py-1 text-xs font-medium text-white hover:bg-green-500 disabled:opacity-50";
  let busy = false;
  function sync(toolbar, list, rules) {
    const apply = Array.from(toolbar.querySelectorAll("button")).find(item =>
      item !== button && item.style.display !== "none" && /^Apply all\b/i.test(item.textContent.trim()));
    if (!apply) return button.remove();
    const query = pageQuery(list);
    if (!query) return button.remove();
    const pages = query && Math.ceil(query.total / query.findFilter.perPage);
    const label = busy ? "Queuing…" : "Apply all - all pages (" + (pages || "…") + ")";
    if (button.textContent !== label) button.textContent = label;
    if (button.disabled !== (busy || !pages)) button.disabled = busy || !pages;
    if (apply.nextElementSibling !== button) apply.after(button);
    button.onclick = async () => {
      if (busy || !query) return;
      const source = toolbar.querySelector("select")?.value;
      if (!source) return;
      const config = importConfig(JSON.parse(document.defaultView.localStorage.getItem("cove-tagger-config") || "{}"));
      let performers = config.onlyExistingPerformers === false ? "Create missing performers" : "Existing performers only";
      if (config.setPerformers === false) performers = "Performer import disabled";
      else if (source.startsWith("metadata-server:") && config.performerGenders)
        performers += " · " + (config.performerGenders.join(", ") || "all genders excluded");
      if (source.startsWith("scraper:") && (rules.duration || rules.fingerprints)) {
        return window.alert("Cove scraper results lack duration and fingerprint evidence. Choose a metadata server or disable both match requirements.");
      }
      if (!window.confirm("Queue " + query.total + " videos across " + pages + " pages using " + source + "? The top result will be applied automatically if it passes your match rules. This includes previously reviewed videos in the filter.\n\n" + performers)) return;
      busy = true;
      const matchRules = {...rules};
      sync(toolbar, list, rules);
      try {
        const {findFilter, objectFilter, filterExpression} = query;
        const {ids} = await request("/api/videos/find-ids", {method:"POST",
          body:JSON.stringify({findFilter, objectFilter, filterExpression}, (key, value) =>
            key === "modifier" && typeof value === "string" && value === value.toUpperCase()
              ? value.toLowerCase().replace(/_(.)/g, (_, c) => c.toUpperCase()) : value)});
        const offset = ((findFilter.page || 1) - 1) * findFilter.perPage;
        if (ids.length !== query.total || query.items.some((item,index) => ids[offset + index] !== item.id))
          throw new Error("The result list changed. Refresh the video list before queuing.");
        await request("/api/ext/better-scrapers/all-pages", {method:"POST",
          body:JSON.stringify({ids, pageSize:findFilter.perPage, source, rules:matchRules, config})});
        window.alert("Queued in Jobs. You can close this page.");
      } catch (error) {
        window.alert(error.message);
      } finally {
        busy = false;
        if (toolbar.isConnected) sync(toolbar, list, rules);
      }
    };
  }
  return {sync, clear: () => button.remove()};
}
