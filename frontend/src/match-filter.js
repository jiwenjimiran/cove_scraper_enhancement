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
  let section;
  let initializedToggle;
  let visitUrl;
  let guardedToolbar;
  function guardApply(event) {
    const button = event.target.closest?.("button");
    if (!button || !/^Apply all\b/i.test(button.textContent.trim())) return;
    const list = guardedToolbar.parentElement.querySelector('[role="region"][aria-label="Videos"]');
    if (!list?.querySelector("." + hiddenClass)) return;
    const elements = list[Object.keys(list).find(key => key.startsWith("__reactProps$"))]?.children;
    const unsafe = Array.from(list.children).some((row, index) =>
      row.classList.contains(hiddenClass) && !elements?.[index]?.props?.state?.saved);
    if (unsafe) {
      event.stopImmediatePropagation();
      event.preventDefault();
      document.defaultView.alert("Apply all includes hidden unmatched results. Apply visible matches individually, or show unmatched results to review the full batch.");
    }
  }
  function attachGuard(toolbar) {
    if (toolbar === guardedToolbar) return;
    guardedToolbar?.removeEventListener("click", guardApply, true);
    guardedToolbar = toolbar;
    toolbar?.addEventListener("click", guardApply, true);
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
      initializedToggle = undefined;
      attachGuard(undefined);
      return;
    }
    attachGuard(toolbar);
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
  }
  function clear() {
    attachGuard(undefined);
    initializedToggle = undefined;
    section?.remove();
    for (const row of document.querySelectorAll("." + hiddenClass)) row.classList.remove(hiddenClass);
  }
  return {sync, clear};
}
