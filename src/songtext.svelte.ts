// Lyrics shown on the song screen. Nothing is looked up until the lyrics button is pressed.
import {invoke} from '@tauri-apps/api/core';
import {one,db,setting,getSetting,type Track} from './library';
import {names} from './scrobbler.svelte';

export type Word={at:number,text:string};
export type Line={at:number,text:string,words?:Word[]};
export const lyrics=$state<{open:boolean,online:boolean}>({open:false,online:true});
export async function loadLyrics(){lyrics.online=await getSetting('lyrics-online')!=='off'}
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

// Lyrics the person wrote for a song. They win over anything looked up, until removed.
export const drafts=new Map<string,string>();
// Made on first use: the library may not be open yet when the player first appears.
const table=()=>db.execute('CREATE TABLE IF NOT EXISTS own_lyrics(source TEXT NOT NULL,locator TEXT NOT NULL,text TEXT NOT NULL,PRIMARY KEY(source,locator))');
const ownText=async(track:Track)=>(await table(),await one<{text:string}>('SELECT text FROM own_lyrics WHERE source=? AND locator=?',[track.source,track.locator]))?.text;
export async function saveOwn(track:Track,text:string){
 await table();
 if(text.trim())await db.execute('INSERT OR REPLACE INTO own_lyrics(source,locator,text) VALUES(?,?,?)',[track.source,track.locator,text]);
 else await db.execute('DELETE FROM own_lyrics WHERE source=? AND locator=?',[track.source,track.locator]);
}

const found=new Map<string,{text:string,online:boolean,id?:number|null}>();
export async function lookup(track:Track,length:number):Promise<{text:string,online:boolean,id?:number|null,own?:boolean}|null|undefined>{
 const own=await ownText(track);
 if(own)return {text:own,online:false,own:true};
 const key=`${track.source}:${track.locator}`,kept=found.get(key);
 if(kept&&(lyrics.online||!kept.online))return kept;
 const song=await names(track);
 const result=await invoke<{text:string,online:boolean,id?:number|null}|null>('lyrics',{path:track.source==='local'?track.locator:null,artist:song?.artist??'',track:song?.track??track.title,album:song?.album??'',duration:length||0,online:lyrics.online});
 if(result)found.set(key,result);
 return result;
}
