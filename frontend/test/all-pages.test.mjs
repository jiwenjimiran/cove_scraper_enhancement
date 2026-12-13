import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createAllPages, importConfig } from "../src/all-pages.js";

test("all pages snapshots the filtered IDs and queues separate selections without dialogs", async t => {
  const {window} = new JSDOM('<header><select><option value="metadata-server:test">test</option></select><button>Apply all</button></header><main></main>', {url:"https://cove.test"});
  const doc = window.document;
  const list = doc.querySelector("main");
  const toolbar = doc.querySelector("header");
  const page = {queryKey:["videos",{page:2,perPage:2},{organized:false},null,"text",true],state:{data:{items:[{id:3},{id:4}]}}};
  const count = {queryKey:["videos","aggregate"],state:{data:{count:5}}};
  list.__reactFiber$test = {memoizedState:{memoizedState:{getCurrentQuery:()=>page},next:{memoizedState:{getCurrentQuery:()=>count}}}};
  const calls = [];
  globalThis.window = window;
  t.after(() => { delete globalThis.window; window.close(); });
  let dialogs = 0;
  window.confirm = () => ++dialogs;
  window.alert = () => ++dialogs;
  let ids = [1,2,3,4,5];
  t.mock.method(globalThis,"fetch",async (url,options) => {
    calls.push([url,JSON.parse(options.body)]);
    return Response.json({ids});
  });
  const control = createAllPages(doc);
  control.sync(toolbar,list,{duration:true});
  const button = toolbar.lastElementChild;
  assert.equal(button.textContent,"Apply all - all pages (3)");
  await button.onclick();
  assert.equal(calls.length,2);
  assert.deepEqual(calls[0][1].objectFilter,{organized:false});
  assert.deepEqual(calls[1][1].ids,[1,2,3,4,5]);
  assert.equal(calls[1][0],"/api/ext/better-scrapers/all-pages");
  ids = [6,7,8,9,10];
  page.queryKey[2] = {organized:true};
  page.state.data.items = [{id:8},{id:9}];
  control.sync(toolbar,list,{duration:true});
  await button.onclick();
  assert.deepEqual(calls[3][1].ids,ids);
  page.state.data.items[0].id = 99;
  await button.onclick();
  assert.equal(calls.length,5);
  assert.equal(dialogs,0);
  assert.match(toolbar.querySelector("[role=alert]").textContent,/result list changed/);
});

test("performer filters match Cove migrations and preserve deliberate exclusions", () => {
  const legacy = {performerGenders:[], onlyExistingPerformers:false};
  assert.deepEqual(importConfig(legacy), {onlyExistingPerformers:false});
  assert.deepEqual(importConfig({...legacy, configVersion:2}).performerGenders, []);
  assert.deepEqual(importConfig({performerGenders:["Female"]}).performerGenders, ["Female","Unknown"]);
  assert.deepEqual(importConfig({configVersion:2, performerGenders:["Female"]}).performerGenders, ["Female"]);
  const all = ["Female","Male","Transgender Female","Transgender Male","Intersex","Non-Binary","Unknown"];
  assert.equal(importConfig({configVersion:2, performerGenders:all}).performerGenders, undefined);
});
