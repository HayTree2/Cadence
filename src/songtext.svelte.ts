// Lyrics shown over the song screen. Nothing is looked up until the lyrics button is pressed for the first time.
import {invoke} from '@tauri-apps/api/core';
import {setting,getSetting,type Track} from './library';
import {names} from './scrobbler.svelte';

export type Word={at:number,text:string};
export type Line={at:number,text:string,words?:Word[]};
/** `used` is set once lyrics have been opened. From then on they are looked up as each song starts. */
export const lyrics=$state({open:false,online:true,used:false});
export async function loadLyrics(){lyrics.online=await getSetting('lyrics-online')!=='off';lyrics.used=await getSetting('lyrics-used')==='yes'}
export function openLyrics(){lyrics.open=true;if(!lyrics.used){lyrics.used=true;void setting('lyrics-used','yes')}}
export async function setOnline(on:boolean){lyrics.online=on;await setting('lyrics-online',on?'on':'off')}

// "[01:02.50]words" lines become timed ones; anything else is shown as it is.
export function parse(text:string):{timed:boolean,lines:Line[]}{
 const timed:Line[]=[];
 for(const line of text.split(/\r?\n/)){
  const stamps=[...line.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)];
  const body=line.replace(/\[[^\]]*\]/g,''),words=body.replace(/<\d+:[\d.]+>/g,'').trim();
  // Some .lrc files also time every word, as "<00:12.30>word".
  const each=[...body.matchAll(/<(\d+):(\d+(?:\.\d+)?)>([^<]*)/g)].map(m=>({at:Number(m[1])*60+Number(m[2]),text:m[3].trim()})).filter(w=>w.text);
  for(const s of stamps)timed.push({at:Number(s[1])*60+Number(s[2].replace(':','.')),text:words,words:each.length?each:undefined});
 }
 if(timed.length)return {timed:true,lines:timed.sort((a,b)=>a.at-b.at)};
 return {timed:false,lines:text.trim().split(/\r?\n/).map(t=>({at:0,text:t.trim()}))};
}

// Most lyrics time only their lines. The words of such a line are spread over it by their length,
// and never slower than people sing, so a pause before the next line stays a pause.
export function spread(lines:Line[]):{lines:Line[],guessed:boolean}{
 let guessed=false;
 const out=lines.map((line,i)=>{
  if(line.words||!line.text)return line;
  const words=line.text.split(/\s+/),sizes=words.map(w=>w.length+2),all=sizes.reduce((a,b)=>a+b,0);
  const next=lines.slice(i+1).find(l=>l.at>line.at)?.at??Infinity,long=Math.min((next-line.at)*.92,all*.085);
  let gone=0;guessed=true;
  return {...line,words:words.map((text,n)=>{const at=line.at+long*gone/all;gone+=sizes[n];return {at,text}})};
 });
 return {lines:out,guessed};
}

type Found={text:string,online:boolean}|null;
const found=new Map<string,Promise<Found>>();
/** The lyrics of a song, asked for once in a run of the app, also when it has none. */
export function lookup(track:Track,length:number){
 const key=`${track.source}:${track.locator}:${lyrics.online}:${length>0}`;
 let job=found.get(key);
 if(!job){found.set(key,job=search(track,length));job.catch(()=>found.delete(key))}
 return job;
}
async function search(track:Track,length:number){
 const song=await names(track);
 return invoke<Found>('lyrics',{path:track.source==='local'?track.locator:null,artist:song?.artist??'',track:song?.track??track.title,album:song?.album??'',duration:length||0,online:lyrics.online});
}
