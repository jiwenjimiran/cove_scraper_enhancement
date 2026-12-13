import { createAllPages } from "./all-pages.js";
const storageKey = "better-scrapers.match-filter.v1";
const defaults = { hideByDefault: true, duration: true, seconds: 10, fingerprints: true, minimum: 1 };
const hiddenClass = "better-scrapers-unmatched";

export function qualifies({ video, state }, rules) {
  const result = state?.results?.[state.selectedIndex ?? 0];
  if (!result) return false;
  if (rules.duration) {
    const local = video.files.find(file => file.id === video.primaryFileId)?.duration;
    if (!Number.isFinite(local) || !Number.isFinite(result.duration) ||
        Math.abs(local - result.duration) > rules.seconds) return false;
  }
  return !rules.fingerprints || (result.matchCount ?? 0) >= rules.minimum;
}

export function createMatchFilter(document) {
  let rules = { ...defaults };
  try { Object.assign(rules, JSON.parse(document.defaultView.localStorage.getItem(storageKey))); } catch {}
  const allPages = createAllPages(document);
  let section;
  let initializedToggle;
  let visitUrl;
  let nativeButton;
  let filteredButton;
  let running = false;
  let cancelled = false;

  function restoreButton() {
    cancelled = true;
    filteredButton?.remove();
    nativeButton?.style.removeProperty("display");
    nativeButton = filteredButton = undefined;
  }

  function targets(list) {
    const key = Object.keys(list).find(name => name.startsWith("__reactProps$"));
    const elements = list[key]?.children;
    const ready = [];
    for (const [index, row] of Array.from(list.children).entries()) {
      const props = elements?.[index]?.props;
      if (!props?.video || props.state?.saved || row.classList.contains(hiddenClass)) continue;
      if (!qualifies(props, rules)) continue;
      const button = Array.from(row.querySelectorAll("button")).find(item =>
        !item.disabled && /^Apply(?: \d+ changes?)?$/i.test(item.textContent.trim()));
      if (button) ready.push({row, button, result: props.state.results[props.state.selectedIndex ?? 0]});
    }
    return ready;
  }

  async function applyVisible(list) {
    if (running) {
      cancelled = true;
      return;
    }
    const batch = targets(list);
    running = true;
    cancelled = false;
    filteredButton.textContent = "Cancel apply";
    try {
      for (const target of batch) {
        if (cancelled || !list.isConnected) break;
        const current = targets(list).find(item => item.row === target.row && item.result === target.result);
        if (!current) continue;
        current.button.click();
        // Let Cove finish this import before starting another one.
        const deadline = Date.now() + 60000;
        while (!cancelled && current.row.isConnected) {
          await new Promise(resolve => setTimeout(resolve, 100));
          const key = Object.keys(list).find(name => name.startsWith("__reactProps$"));
          const index = Array.prototype.indexOf.call(list.children, current.row);
          const state = list[key]?.children?.[index]?.props?.state;
          if (!state || state.saved || state.error) break;
          if (Date.now() >= deadline) {
            document.defaultView.alert("Apply stopped while waiting for Cove. Check the last video before retrying.");
            return;
          }
        }
      }
    } finally {
      running = false;
      sync();
    }
  }

  function syncApply(toolbar, list, active) {
    const native = Array.from(toolbar.querySelectorAll("button")).find(button =>
      button !== filteredButton && !button.hasAttribute("data-all-pages") && /^Apply all\b/i.test(button.textContent.trim()));
    if (native !== nativeButton) restoreButton();
    if (!native || (!running && (!active || !list.querySelector("." + hiddenClass)))) {
      restoreButton();
      return;
    }
    if (!filteredButton) {
      nativeButton = native;
      filteredButton = native.cloneNode(false);
      filteredButton.addEventListener("click", () => applyVisible(list));
      native.style.display = "none";
      native.after(filteredButton);
    }
    if (running) return;
    const count = targets(list).length;
    const label = "Apply all (" + count + ")";
    if (filteredButton.textContent !== label) filteredButton.textContent = label;
    if (filteredButton.disabled !== !count) filteredButton.disabled = !count;
    const title = "Apply ready matches on " + count + " visible videos";
    if (filteredButton.title !== title) filteredButton.title = title;
  }
  function buildSection() {
    const fieldset = document.createElement("fieldset");
    fieldset.className = "space-y-2 text-xs";
    fieldset.innerHTML = `<legend class="text-sm font-bold">Show/Hide unmatched button settings</legend>
      <fieldset><legend>Button default state</legend><label><input type="checkbox" role="switch" name="hideByDefault"> Hide unmatched results</label></fieldset>
      <div><label><input type="checkbox" name="duration"> Duration must be within</label>
      <input class="bg-input border border-border rounded px-1 w-16" type="number" name="seconds" aria-label="Allowable duration difference in seconds" min="0" step="1"> seconds</div>
      <label class="block"><input type="checkbox" name="fingerprints"> Require fingerprint match</label>
      <label class="block pl-4">Minimum number of fingerprint matches
      <input class="bg-input border border-border rounded px-1 w-16" type="number" name="minimum" min="1" step="1"></label>`;
    function render() {
      for (const input of fieldset.querySelectorAll("input")) {
        if (input.type === "checkbox") input.checked = rules[input.name];
        else {
          input.value = rules[input.name];
          input.disabled = !(input.name === "seconds" ? rules.duration : rules.fingerprints);
        }
      }
    }
    render();
    fieldset.addEventListener("change", ({target}) => {
      if (target.type === "checkbox") rules[target.name] = target.checked;
      else if (target.value && target.validity.valid) rules[target.name] = target.valueAsNumber;
      render();
      try { document.defaultView.localStorage.setItem(storageKey, JSON.stringify(rules)); } catch {}
      sync();
    });
    return fieldset;
  }
  function sync() {
    const list = document.querySelector('[role="region"][aria-label="Videos"].divide-y');
    const root = list?.parentElement;
    const settings = root?.querySelector('button[aria-label="Tagger settings"]');
    const toolbar = settings?.parentElement;
    const toggle = toolbar?.querySelector('button[aria-pressed]');
    if (!toggle || !/^(hide|show) unmatched$/i.test(toggle.textContent.trim())) {
      allPages.clear();
      initializedToggle = undefined;
      restoreButton();
      return;
    }

    const url = document.defaultView.location.href;
    if (toggle !== initializedToggle || url !== visitUrl) {
      initializedToggle = toggle;
      visitUrl = url;
      if ((toggle.getAttribute("aria-pressed") === "true") !== rules.hideByDefault) toggle.click();
    }
    const panel = toolbar.nextElementSibling;
    if (settings.getAttribute("aria-expanded") === "true" && panel?.classList.contains("bg-card")) {
      section ??= buildSection();
      if (section.parentElement !== panel) panel.append(section);
    }
    // Cove renders one TaggerVideoRow element per child. Its props retain exact
    // durations even when the displayed duration difference rounds to zero.
    const propsKey = Object.keys(list).find(key => key.startsWith("__reactProps$"));
    const elements = list[propsKey]?.children;
    const active = toggle.getAttribute("aria-pressed") === "true";
    Array.from(list.children).forEach((row, index) => {
      const props = elements?.[index]?.props;
      const hide = Boolean(active && props?.video && !qualifies(props, rules));
      if (row.classList.contains(hiddenClass) !== hide) row.classList.toggle(hiddenClass, hide);
    });
    syncApply(toolbar, list, active);
    allPages.sync(toolbar, list, rules);
  }
  function clear() {
    allPages.clear();
    restoreButton();
    initializedToggle = undefined;
    section?.remove();
    for (const row of document.querySelectorAll("." + hiddenClass)) row.classList.remove(hiddenClass);
  }
  return {sync, clear};
}
