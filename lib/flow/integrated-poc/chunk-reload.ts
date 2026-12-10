// Chunk reload (12/10, Codex repro yearcross d2907129): Vercel gives every deploy new chunk names, so a phone tab left open
// can fail to load a screen's code later (ChunkLoadError, "Loading chunk … failed") and Next drew its bare "Application
// error". Such a failure reloads the page by itself once per tab (sessionStorage); every later one in that tab shows one
// line instead: "새 버전을 불러오지 못했어요. [다시 열기]". Pressing [다시 열기] is the person's own reload and counts for
// nothing. (Codex a6efbd3e FIX 2: a 60 s window let a chunk that kept failing reload every 2 minutes, webpack's chunk
// timeout being 120 s; one rule now, no time window.) Any other error is left as it was.
// What was being typed survives the reload: a task line or memo's text is in the line journal (localStorage) on every
// input (store/line-journal via store.noteInput), and the store saves it when it opens again (saveSettledJournal); queued
// changes wait in IndexedDB and are sent then.
// The decision runs from an inline script in app/alpha/layout.tsx (before the app's chunks, so it still works when they
// fail) as window.__flowmeChunkFailed; app/alpha/error.tsx asks the same function. This file only holds its source.

export const CHUNK_RELOAD_KEY = 'flowme:chunk-reload-at';
export const CHUNK_RELOAD_TEXT = '새 버전을 불러오지 못했어요.';
export const CHUNK_RELOAD_BUTTON = '다시 열기';
export type ChunkDecision = 'reload' | 'notice';
/** window.__flowmeChunkFailed(error, quiet?): null for any error that is not a chunk load; else what was decided for this
 * page (once per page: a later call gives the same answer and does nothing more). quiet: no DOM notice (React draws it). */
export type ChunkFailed = (error: unknown, quiet?: boolean) => ChunkDecision | null;

export const CHUNK_RELOAD_SCRIPT = `(function(w){
var KEY=${JSON.stringify(CHUNK_RELOAD_KEY)},TEXT=${JSON.stringify(CHUNK_RELOAD_TEXT)},BUTTON=${JSON.stringify(CHUNK_RELOAD_BUTTON)},done=null;
function isChunk(e){if(!e)return false;var o=typeof e==='object',n=o&&e.name?String(e.name):'',m=o?String(e.message==null?'':e.message):String(e);
return n==='ChunkLoadError'||/ChunkLoadError|Loading (CSS )?chunk \\S+ failed/i.test(m);}
function decide(now){var seen;try{seen=w.sessionStorage.getItem(KEY);}catch(x){return 'notice';}
if(seen!=null)return 'notice';
try{w.sessionStorage.setItem(KEY,String(now));}catch(x){return 'notice';}
return 'reload';}
function notice(){var d=w.document;if(!d||!d.body||d.getElementById('flowme-chunk-notice'))return;
var box=d.createElement('div');box.id='flowme-chunk-notice';box.setAttribute('role','alert');
box.style.cssText='position:fixed;inset:0;z-index:2147483647;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px;padding:16px;background:#fbfaf7;color:#141417;font:16px/1.5 system-ui,sans-serif;text-align:center';
var t=d.createElement('span');t.textContent=TEXT;var b=d.createElement('button');b.type='button';b.textContent=BUTTON;
b.style.cssText='min-height:44px;padding:0 12px;border:1px solid #c8c8cc;border-radius:8px;background:#fff;color:#2f5d50;font:inherit';
b.onclick=function(){w.location.reload();};box.appendChild(t);box.appendChild(b);d.body.appendChild(box);}
w.__flowmeChunkFailed=function(e,quiet){if(!isChunk(e))return null;
if(!done){done=decide(Date.now());if(done==='reload')w.location.reload();}
if(done==='notice'&&!quiet)notice();return done;};
w.addEventListener('error',function(ev){w.__flowmeChunkFailed(ev&&(ev.error||ev.message));});
w.addEventListener('unhandledrejection',function(ev){w.__flowmeChunkFailed(ev&&ev.reason);});
})(window);`;
