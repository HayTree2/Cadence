// One search over every platform. A song that several of them have is shown once.
import {best,versions,wanted,words,type Wanted} from './importer';
import {invoke} from '@tauri-apps/api/core';
import type {Track} from './library';
import {clean,found,keepLinks,names,places,platforms,type Links,type Places,type Platform} from './links.svelte';
import {appleSearch} from './apple';
import {deezerSearch,soundcloudSearch,soundcloudSounds,spotifySearch,type Sighting} from './streaming';
import {lookup,search,video} from './youtube';

export type Where='all'|Platform;
type Hit=Sighting&{on:Platform,id?:string};
type Result=Omit<Track,'id'|'liked'>&{places:Places};

const tube=(host:string)=>(v:{id:string,title:string,artist:string,duration:number})=>({...v,url:`https://${host}.youtube.com/watch?v=${v.id}`});
const ask:Record<Platform,(q:string)=>Promise<(Sighting&{id?:string})[]>>={
 youtube:async q=>(await search(q,false).catch(async()=>(await lookup(q,'')).tracks.map(t=>({...t,id:t.locator})))).map(tube('www')),
 ytmusic:async q=>(await search(q,true)).map(tube('music')),
 spotify:spotifySearch,soundcloud:soundcloudSearch,apple:appleSearch,deezer:deezerSearch,
};

const bare=(s:string)=>words(s.replace(/[([].*?[)\]]/g,'')).join(' ');
/** What is compared. A video's title also holds the artist. */
function plain(h:Hit){
 const w=h.on==='youtube'?wanted({...h,album:'YouTube'}):h;
 return {name:bare(w.title.replace(/\s+-\s.*$/,''))||words(w.title).join(' '),by:words(w.artist.split(/,|&|\sfeat\.?\s|\sft\.?\s/i)[0].replace(/vevo$/i,'')).join(''),all:words(`${h.artist} ${h.title}`).join(''),kind:versions(h.title),long:h.duration};
}
type Plain=ReturnType<typeof plain>;
const same=(a:Plain,b:Plain)=>!!a.name&&a.name===b.name&&a.kind===b.kind&&!!a.by&&!!b.by&&(b.all.includes(a.by)||a.all.includes(b.by))&&(!a.long||!b.long||Math.abs(a.long-b.long)<=12);

// Music services name a song best, and their covers are the real ones.
const naming:Platform[]=['spotify','apple','deezer','ytmusic','soundcloud','youtube'];
function result(hits:Hit[],all:boolean):Result{
 const on=(p:Platform)=>hits.find(h=>h.on===p),said=naming.map(on).find(h=>h)!,plays=on('ytmusic')??on('youtube');
 const links=Object.fromEntries(hits.map(h=>[h.on,clean(h.url)])) as Links;
 // What YouTube Music has is on YouTube as well.
 if(links.ytmusic)links.youtube??=links.ytmusic.replace('music.','www.');
 const duration=plays?.duration||said.duration,t=plays?.id?video(plays.id,said.title,said.artist,duration):video(`find:${said.artist} - ${said.title} ${duration}`,said.title,said.artist,duration);
 const extra=naming.map(on).filter(h=>h!==undefined);
 return {...t,art:extra.find(h=>h.cover)?.cover||(plays?t.art:''),album:extra.find(h=>h.album)?.album||(plays?t.album:names[said.on]),places:{links,all}};
}
/** Joins the lists of all platforms. Songs that many have, and have near the top, come first. */
export function merge(lists:Hit[][]){
 const groups:{hits:Hit[],like:Plain[],score:number}[]=[],asked=lists.filter(l=>l.length);
 for(const list of asked)list.forEach((hit,i)=>{
  const like=plain(hit);let group=groups.find(g=>g.like.some(p=>same(p,like)));
  if(!group)groups.push(group={hits:[],like:[],score:0});
  // A platform that has the song several times, as a single and on an album, counts once.
  if(group.hits.some(h=>h.on===hit.on))return;
  group.hits.push(hit);group.like.push(like);group.score+=1/(i+4);
 });
 const searched=new Set(asked.map(l=>l[0].on));
 return groups.sort((a,b)=>b.score-a.score).map(g=>{
  const has=new Set(g.hits.map(h=>h.on));if(has.has('ytmusic')&&searched.has('youtube'))has.add('youtube');
  return result(g.hits,searched.size>2&&has.size===searched.size);
 });
}
const limit=<T>(job:Promise<T>,ms:number)=>Promise.race([job,new Promise<never>((_,no)=>setTimeout(()=>no(Error('took too long to answer')),ms))]);
/** Songs on one platform or on all of them, and the platforms that did not answer. */
export async function searchSongs(q:string,where:Where){
 if(where!=='all')return {songs:(await ask[where](q)).map(h=>result([{...h,on:where}],false)),missed:[]};
 const got=await Promise.allSettled(platforms.map(p=>limit(ask[p](q),8000)));
 const missed=platforms.flatMap((p,i)=>{const g=got[i];return g.status==='rejected'?[{on:p,why:String(g.reason?.message??g.reason)}]:[]});
 if(missed.length===platforms.length)throw Error('No platform answered. Check your connection.');
 return {songs:merge(platforms.map((p,i)=>{const g=got[i];return g.status==='fulfilled'?g.value.map(h=>({...h,on:p})):[]})),missed};
}
/** The song's own page on a platform, looked up by its name the first time. */
export async function linkTo(t:Track,on:Platform){
 const there=places(t).links[on];if(there)return there;
 const want:Wanted=wanted(t),hit=best(want,(await ask[on](`${want.artist} ${want.title}`.trim())).map((h,i)=>({...h,id:String(i)})),5);
 if(!hit)throw Error(`${names[on]} does not have "${want.title}".`);
 found(t,{links:{[on]:clean(hit.url)}});if(t.id>0)await keepLinks(t);
 return clean(hit.url);
}
const sounds=new Map<string,Promise<{path:string,duration:number}|undefined>>();
/** The same song from SoundCloud, on disk. Nothing when SoundCloud does not have it, or only a remix or a preview. */
export function fromSoundcloud(t:Track){
 const have=sounds.get(t.locator);if(have)return have;
 const job=(async()=>{
  const want=wanted(t),from=performance.now(),all=await soundcloudSounds(`${want.artist} ${want.title}`.trim());
  // It plays in place of the song, so it has to be that song: name, artist, version and length.
  const hit=best(want,all.filter(o=>versions(o.title)===versions(want.title)&&(!want.duration||Math.abs(o.duration-want.duration)<=8)),6.5);
  if(!hit)return undefined;
  const id=/^[\w-]{11}$/.test(t.locator)?t.locator:'sc'+hit.id;
  const searched=performance.now(),parts=await hit.parts(),listed=performance.now();
  const path=await invoke<string>('keep_sound',{id,kind:hit.kind,parts});
  console.log(`[sc] ${t.locator} search ${Math.round(searched-from)} ms, address ${Math.round(listed-searched)} ms, ${parts.length} parts ${Math.round(performance.now()-listed)} ms`);
  found(t,{links:{soundcloud:clean(hit.url)}});
  return {path,duration:hit.duration};
 })();
 sounds.set(t.locator,job);job.catch(()=>sounds.delete(t.locator));return job;
}
