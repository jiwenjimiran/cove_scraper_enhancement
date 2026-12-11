import test from "node:test";
import assert from "node:assert/strict";
import { qualifies } from "../src/match-filter.js";

test("selected candidate must meet every enabled filter", () => {
  const candidate = { duration: 110, matchCount: 1 };
  const props = {video: {primaryFileId: 4, files: [{id:4, duration:100}]}, state:{selectedIndex:1, results:[{},candidate]}};
  const rules = {duration:true, seconds:10, fingerprints:true, minimum:1};
  assert.ok(qualifies(props, rules));
  assert.equal(qualifies(props, {...rules, minimum:2}), false);
  candidate.duration = 100.1;
  assert.equal(qualifies(props, {...rules, seconds:0}), false);
  candidate.duration = 100;
  assert.ok(qualifies(props, {...rules, seconds:0}));
  delete candidate.duration;
  delete candidate.matchCount;
  assert.equal(qualifies(props, {...rules, duration:false}), false);
  assert.equal(qualifies(props, {...rules, fingerprints:false}), false);
  assert.ok(qualifies(props, {...rules, duration:false, fingerprints:false}));
});

test("default hide respects manual toggles and blocks bulk apply on hidden candidates", async () => {
  const { JSDOM } = await import("jsdom");
  const { createMatchFilter } = await import("../src/match-filter.js");
  const {window} = new JSDOM('<main><header><button aria-pressed="false">Hide Unmatched</button><button>Apply all (1)</button><button aria-label="Tagger settings" aria-expanded="true"></button></header><section class="bg-card"></section><div class="divide-y" role="region" aria-label="Videos"><article></article></div></main>', {url:"https://cove.test/videos"});
  const doc = window.document;
  const [toggle, apply] = doc.querySelectorAll("button");
  toggle.onclick = () => toggle.setAttribute("aria-pressed", String(toggle.getAttribute("aria-pressed") !== "true"));
  let applied = 0;
  apply.onclick = () => applied++;
  window.alert = () => {};
  const list = doc.querySelector(".divide-y");
  list.__reactProps$test = {children:[{props:{video:{files:[]}, state:{results:[{}]}}}]};
  const filter = createMatchFilter(doc);
  filter.sync();
  assert.equal(toggle.getAttribute("aria-pressed"), "true");
  apply.click();
  assert.equal(applied, 0);
  toggle.click();
  filter.sync();
  apply.click();
  assert.equal(applied, 1);
  doc.querySelector("[name=hideByDefault]").click();
  filter.clear();
  createMatchFilter(doc).sync();
  assert.equal(toggle.getAttribute("aria-pressed"), "false");
});
