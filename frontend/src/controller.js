import { createMatchFilter } from "./match-filter.js";
import { DEFAULT_SETTINGS, normalizeSettings } from "./api.js";
const CONTROLS_ID="better-scrapers-controls", STYLE_ID="better-scrapers-styles", ORIGINAL_ATTRIBUTE="data-better-scrapers-original";

export function chunk(items,size){const groups=[];for(let i=0;i<items.length;i+=size)groups.push(items.slice(i,i+size));return groups;}

export function createBetterScrapersController({document,location,MutationObserver,settingsProvider,delay=sleep}){
  const matchFilter = createMatchFilter(document);
  let observer,scheduled=false,running=false,cancelled=false;
  function start(){injectStyles(document);observer=new MutationObserver(schedule);observer.observe(document.documentElement,{attributes:true,childList:true,subtree:true});ensureControls();}
  function stop(){cancelled=true;observer?.disconnect();matchFilter.clear();cleanup();document.getElementById(STYLE_ID)?.remove();}
  function schedule(){if(scheduled)return;scheduled=true;queueMicrotask(()=>{scheduled=false;ensureControls();});}
  function ensureControls(){
    matchFilter.sync();
    if(new URLSearchParams(location.search).get("view")!=="tagger")return cleanup();
    const tagger=findVideoTagger(document);if(!tagger)return cleanup();const existing=tagger.toolbar.querySelector(`#${CONTROLS_ID}`);if(existing){syncSelectedButton(existing,tagger.list);return;}
    cleanup();tagger.original.setAttribute(ORIGINAL_ATTRIBUTE,"true");tagger.original.style.display="none";
    const controls=document.createElement("div");controls.id=CONTROLS_ID;
    controls.className="flex items-center gap-2 flex-wrap";
    controls.innerHTML=`<button type="button" data-action="scrape" class="flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium bg-accent text-white hover:bg-accent-hover disabled:opacity-60"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-cloud-download w-3.5 h-3.5" aria-hidden="true"><path d="M12 13v8l-4-4"></path><path d="m12 21 4-4"></path><path d="M4.393 15.269A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.436 8.284"></path></svg><span data-label>Scrape All</span></button><button type="button" data-action="selected" class="flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium bg-accent text-white hover:bg-accent-hover disabled:opacity-60"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-list-checks w-3.5 h-3.5" aria-hidden="true"><path d="m3 17 2 2 4-4"></path><path d="m3 7 2 2 4-4"></path><path d="M13 6h8"></path><path d="M13 12h8"></path><path d="M13 18h8"></path></svg><span data-label>Scrape Selected</span></button><button type="button" data-action="save" class="flex items-center gap-1.5 px-4 py-1 rounded text-xs font-medium bg-green-600 text-white hover:bg-green-500 disabled:opacity-60 flex-shrink-0"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-check w-3.5 h-3.5" aria-hidden="true"><path d="M20 6 9 17l-5-5"></path></svg><span data-label>Save All</span></button><span role="status" aria-live="polite" class="text-xs text-muted-foreground min-w-36"></span>`;
    controls.querySelector('[data-action="scrape"]').addEventListener("click",()=>runScrapeAll(controls));
    controls.querySelector('[data-action="selected"]').addEventListener("click",()=>runScrapeSelected(controls));
    controls.querySelector('[data-action="save"]').addEventListener("click",()=>runSaveAll(controls));
    tagger.toolbar.insertBefore(controls,tagger.original);
    syncSelectedButton(controls,tagger.list);
  }
  function cleanup(){document.getElementById(CONTROLS_ID)?.remove();for(const button of document.querySelectorAll(`[${ORIGINAL_ATTRIBUTE}]`)){button.style.removeProperty("display");button.removeAttribute(ORIGINAL_ATTRIBUTE);}}
  function runScrapeAll(controls){return runScrape(controls,false);}
  function runScrapeSelected(controls){return runScrape(controls,true);}
  async function runScrape(controls,selectedOnly){
    if(running){cancelled=true;setStatus(controls,"Stopping after current batch…");return;}running=true;cancelled=false;setBusy(controls,true,selectedOnly?"selected":"scrape");let succeeded=0,failures=0,saved=0,saveFailures=0;
    try{const settings=normalizeSettings(await safeSettings(settingsProvider));const tagger=findVideoTagger(document);const buttons=tagger?findSearchButtons(tagger.list,selectedOnly):[];let cursor=0,retries=[],backoff=0,waitBeforeNext=0,waitMessage="";
      while((cursor<buttons.length||retries.length)&&!cancelled){
        if(waitBeforeNext>0){setStatus(controls,waitMessage);await delay(waitBeforeNext*1000);if(cancelled)break;}
        const batch=retries.splice(0,settings.batchSize);
        while(batch.length<settings.batchSize&&cursor<buttons.length)batch.push(buttons[cursor++]);
        setStatus(controls,`Scraping ${batch.length} item${batch.length===1?"":"s"}; ${succeeded+failures} of ${buttons.length} complete…`);
        const outcomes=await Promise.allSettled(batch.map(button=>scrapeAndMaybeSave(button,settings)));
        const rateLimited=[];
        outcomes.forEach((outcome,index)=>{if(outcome.status==="fulfilled"){succeeded++;if(outcome.value.saved)saved++;if(outcome.value.saveFailed)saveFailures++;}else if(settings.useBackoff&&isRateLimited(outcome.reason)){rateLimited.push(batch[index]);}else failures++;});
        retries.push(...rateLimited);
        const remaining=buttons.length-cursor;
        if(rateLimited.length){backoff=backoff===0?Math.min(settings.maximumBackoff,Math.max(1,settings.pauseSeconds*2)):Math.min(settings.maximumBackoff,backoff*2);const refill=Math.min(settings.batchSize-rateLimited.length,remaining);waitBeforeNext=backoff;waitMessage=`429 received. Retrying ${rateLimited.length}${refill?` with ${refill} new`:""} after ${backoff}s backoff…`;}
        else{backoff=0;waitBeforeNext=(remaining||retries.length)?settings.pauseSeconds:0;waitMessage=`Scraped ${succeeded+failures} of ${buttons.length}. Pausing ${settings.pauseSeconds}s…`;}
      }
      const saveSummary=settings.automaticallySaveAfterScrape?` ${saved} saved${saveFailures?`, ${saveFailures} save failed`:""}.`:"";
      const action=selectedOnly?"Selected scrape":"Scrape";
      setStatus(controls,cancelled?`Stopped after ${succeeded+failures} of ${buttons.length}.`:`${action} complete: ${succeeded} succeeded${failures?`, ${failures} failed`:""}.${saveSummary}`);
    }catch(reason){setStatus(controls,`Scrape failed: ${reason?.message||reason}`);}finally{running=false;cancelled=false;setBusy(controls,false);}
  }
  async function scrapeAndMaybeSave(button,settings){
    await clickAndWaitForSearch(button);
    if(!settings.automaticallySaveAfterScrape)return{saved:false,saveFailed:false};
    const saveButton=findExactTextButtons(closestRow(button),"Save")[0];
    if(!saveButton)return{saved:false,saveFailed:false};
    try{await clickAndWaitForSave(saveButton);return{saved:true,saveFailed:false};}
    catch{return{saved:false,saveFailed:true};}
  }
  async function runSaveAll(controls){
    if(running)return;running=true;setBusy(controls,true,"save");let saved=0,failures=0;
    try{const tagger=findVideoTagger(document);const buttons=tagger?findExactTextButtons(tagger.list,"Save"):[];for(const button of buttons){setStatus(controls,`Saving ${saved+failures+1} of ${buttons.length}…`);try{await clickAndWaitForSave(button);saved++;}catch{failures++;}}setStatus(controls,buttons.length?`Save complete: ${saved} saved${failures?`, ${failures} failed`:""}.`:"Nothing is ready to save.");}
    finally{running=false;setBusy(controls,false);}
  }
  function clickAndWaitForSearch(button){
    const row=closestRow(button);
    return new Promise((resolve,reject)=>{
      let sawLoading=false,settled=false;
      const finish=(callback,value)=>{if(settled)return;settled=true;clearTimeout(timeout);observer.disconnect();callback(value);};
      const check=()=>{
        const loading=button.disabled||Boolean(button.querySelector(".animate-spin"));
        if(loading)sawLoading=true;
        if(!sawLoading||loading)return;
        const error=row.querySelector(".text-red-400");
        if(error)return finish(reject,new Error(error.textContent.trim()||"Scrape failed"));
        finish(resolve);
      };
      const observer=new MutationObserver(check);
      const timeout=setTimeout(()=>finish(reject,new Error("Timed out waiting for Cove.")),120000);
      observer.observe(row,{attributes:true,childList:true,subtree:true});
      button.click();
      check();
    });
  }
  function clickAndWaitForSave(button){const row=closestRow(button);button.click();return waitUntil(()=>/Saved successfully/i.test(row.textContent)||!button.isConnected,30000);}
  return {start,stop,ensureControls,runScrapeAll,runScrapeSelected,runSaveAll};
}

function findVideoTagger(document){for(const button of findExactTextButtons(document,"Scrape All")){if(button.closest(`#${CONTROLS_ID}`))continue;for(let toolbar=button.parentElement;toolbar&&toolbar!==document.body;toolbar=toolbar.parentElement){const root=toolbar.parentElement;const list=root&&[...root.children].find(child=>child.classList.contains("divide-y")&&child.classList.contains("divide-border"));if(!root||!list||!/\d+\s+videos?/i.test(toolbar.textContent))continue;let original=button;while(original.parentElement&&original.parentElement!==toolbar)original=original.parentElement;return{original,toolbar,root,list};}}return null;}
function findSearchButtons(list,selectedOnly=false){return[...list.children].filter(row=>!selectedOnly||row.querySelector('button[aria-label="Deselect video"]')).map(row=>[...row.querySelectorAll("button")].find(button=>!button.disabled&&button.querySelector("svg.lucide-search"))).filter(Boolean);}
function findExactTextButtons(document,text){return[...document.querySelectorAll("button")].filter(button=>button.textContent.trim()===text&&!button.disabled);}
function closestRow(element){const list=element.closest(".divide-y.divide-border");return(list&&[...list.children].find(row=>row.contains(element)))||element.closest("[data-testid='tagger-row']")||element.parentElement;}
export function isRateLimited(reason){return /\b429\b|too many requests/i.test(reason?.message||String(reason||""));}
async function safeSettings(provider){try{return await provider();}catch{return DEFAULT_SETTINGS;}}
function waitUntil(predicate,timeout){return new Promise((resolve,reject)=>{const started=Date.now();const check=()=>{try{if(predicate())return resolve();if(Date.now()-started>=timeout)return reject(new Error("Timed out waiting for Cove."));setTimeout(check,100);}catch(reason){reject(reason);}};check();});}
function syncSelectedButton(controls,list){const button=controls.querySelector('[data-action="selected"]');const count=list.querySelectorAll('button[aria-label="Deselect video"]').length;const display=count>0?"":"none",hidden=count>0?"false":"true";if(button.style.display!==display)button.style.display=display;if(button.getAttribute("aria-hidden")!==hidden)button.setAttribute("aria-hidden",hidden);}
function setBusy(controls,busy,active){for(const button of controls.querySelectorAll("button"))button.disabled=busy;const selected=active&&controls.querySelector(`[data-action="${active}"]`);if(selected){selected.disabled=false;setButtonLabel(selected,active==="save"?"Saving…":"Stop");}if(!busy){setButtonLabel(controls.querySelector('[data-action="scrape"]'),"Scrape All");setButtonLabel(controls.querySelector('[data-action="selected"]'),"Scrape Selected");setButtonLabel(controls.querySelector('[data-action="save"]'),"Save All");}}
function setButtonLabel(button,label){button.querySelector("[data-label]").textContent=label;}
function setStatus(controls,message){controls.querySelector('[role="status"]').textContent=message;}
function sleep(ms){return new Promise(resolve=>setTimeout(resolve,ms));}
function injectStyles(document){if(document.getElementById(STYLE_ID))return;const style=document.createElement("style");style.id=STYLE_ID;style.textContent=`.better-scrapers-unmatched{display:none!important}#${CONTROLS_ID}>button{cursor:pointer}#${CONTROLS_ID}>button:disabled{cursor:not-allowed}`;document.head.appendChild(style);}
