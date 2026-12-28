import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {mkdtempSync,copyFileSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
const native=process.argv[2]==='native';
let b,p,proc;
const errors=[];
try{
 if(native){
  const dir=mkdtempSync(join(tmpdir(),'cadence-smoke-'));
  proc=spawn('src-tauri/target/debug/cadence.exe',[],{env:{...process.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port=9398',WEBVIEW2_USER_DATA_FOLDER:dir}});
  proc.stderr.on('data',s=>console.log(String(s).slice(0,200)));
  for(let i=0;i<30&&!p;i++){
   await sleep(400);
   try{b??=await chromium.connectOverCDP('http://127.0.0.1:9398',{timeout:1000});p=b.contexts()[0]?.pages().find(x=>x.url().includes('tauri.localhost'))}catch{}
  }
  assert.ok(p,'No native window');
 }else{b=await chromium.launch({channel:'chrome'});p=await b.newPage()}
 const watch=e=>{errors.push(String(e).slice(0,250));console.error(errors.at(-1))};
 p.on('console',m=>{if(m.type()==='error')watch(m.text())});p.on('pageerror',watch);p.on('response',r=>{if(r.status()>=400)watch(r.status()+' '+r.url())});
 p.setDefaultTimeout(4200);
 if(!native)await p.goto(process.argv[2]);else await p.reload();
 const click=s=>p.locator(s).first().click();
 const title=t=>click(`[title="${t}"]`);
 const wait=async(s,value)=>p.waitForFunction(([sel,v])=>document.querySelector(sel)?.textContent?.trim()===v,[s,value]);
 await p.waitForSelector('.song');
 if(native){
  console.log('WebView2',p.url(),await p.locator('.count').innerText());
  const folder=mkdtempSync(join(tmpdir(),'cadence-audio-'));copyFileSync('tools/demo/sessions/3.mp3',join(folder,'cadence-test-only.mp3'));
  console.log('Native scan + audio:',await p.evaluate(async folders=>{
   const call=window.__TAURI_INTERNALS__.invoke;
   const db='sqlite:cadence.db';const values=[folders[0]+'\\cadence-test-only.mp3'];
   const stats=await call('scan',{folders});const [row]=await call('plugin:sql|select',{db,query:'SELECT id,title,duration FROM tracks WHERE locator=?',values});
   try{
    const audio=(action,value)=>call('audio',{action,value,id:action==='load'?row.id:null});
    await audio('load',0);await audio('pause');await audio('seek',6);await audio('play');await new Promise(r=>setTimeout(r,400));const status=await audio('state');await audio('stop');
    return {stats,row,status};
   }finally{
    await call('plugin:sql|execute',{db,query:'DELETE FROM tracks WHERE locator=?',values});await call('plugin:sql|execute',{db,query:'DELETE FROM folders WHERE path=?',values:folders});
   }
  },[folder]));
 }else{
  for(const [width,height] of [[360,760],[760,590],[990,768],[1300,866]]){
   await p.setViewportSize({width,height});await sleep(170);
   const info=await p.evaluate(()=>[...document.querySelectorAll('main,header,footer,.hero,.sectionhead,.columns,.now,.controls,.utilities')].filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>el.className||el.tagName));
   console.log(width,'overflow:',info);assert.equal(info.length,0);
   if(width===360||width===1300)await p.screenshot({path:join(tmpdir(),`cadence-${width}.png`)});
  }
  for(const f of readdirSync('dist',{recursive:true}).filter(f=>f.includes('.'))){const r=await p.request.get(new URL(f.replaceAll('\\','/'),p.url()).href);assert.ok(r.ok(),f);await r.dispose()}
  console.log('Assets and rendering passed');
  await title('Next playlist');await wait('h1','Night Drive');await title('Previous playlist');
 }
 await click('.actions .primary');await p.waitForSelector('footer [title=Pause]');await sleep(1200);await p.keyboard.press('Space');await p.waitForSelector('footer [title=Play]');await p.keyboard.press('ArrowRight');await sleep(200);
 console.log('After seek',await p.locator('.timeline').innerText());assert.ok(Number(await p.locator('.timeline input').inputValue())>=5);
 await title('Next');await wait('.now strong','Midnight City Lights');await title('Previous');await wait('.now strong','Afterglow');await title('Pause');
 await title('Shuffle');await title('Repeat off');await title('Repeat all');await title('Repeat one');await title('Shuffle');await title('Queue');await wait('h2','Play Queue');await title('Queue');
 console.log('Transport and queue passed');
 if(!native){
  await p.fill('.search input','Eden');await wait('.count','2');await title('Clear search');await wait('.count','12');
  await title('Track options');await click('.popup button:has-text("Add to playlist")');await click('.popup .flyout button:has-text("Create Playlist")');await p.fill('dialog input','Test mix');await click('dialog .primary');await wait('h2','Test mix');await wait('.count','1');
  await p.reload();await title('Test mix');await wait('.count','1');console.log('Playlist creation, add, search, persistence passed');
  await click('nav button:text("Home")');await title('Unlike');await click('nav button:text("Liked Songs")');await wait('.count','3');
  await click('nav button:text("YouTube Search")');await p.route('https://i.ytimg.com/**',r=>r.fulfill({path:'tools/demo/covers/1.jpg'}));
  await p.fill('.connect input','https://youtu.be/abcdefghijk');await click('.connect .primary');await wait('.count','1');
  await p.evaluate(()=>{window.YT={PlayerState:{PLAYING:1,ENDED:0},Player:class{constructor(host,{events}){this.playVideo=()=>events.onStateChange({target:this,data:1});this.setVolume=()=>{};this.getVideoData=()=>({title:'Fixture video',author:'Test'});this.getDuration=()=>126;this.destroy=()=>{};this.getCurrentTime=()=>1;window.endVideo=()=>events.onStateChange({target:this,data:0});queueMicrotask(()=>events.onReady({target:this}))}}}});
  await click('.trackname');await wait('.now strong','Fixture video');await click('nav button:text("Local Library")');await title('Track options');await click('.popup button[aria-label="Play next"]');await p.evaluate(()=>window.endVideo());await wait('.now strong','Afterglow');console.log('Mock YouTube -> local transition passed');
 }
 assert.deepEqual(errors,[]);console.log('PASS: no console or response errors');
} catch(e){if(p)console.log((await p.locator('body').innerText()).slice(-480));throw e}
finally{if(native&&p)await p.close().catch(()=>{});await b?.close();if(proc)proc.unref()}
