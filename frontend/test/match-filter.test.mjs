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
