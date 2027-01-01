// Shows the playing song on the listener's Discord profile, when switched on in Settings.
import {invoke} from '@tauri-apps/api/core';
import {engine,getSetting,mine,setting} from './library';
import type {Track} from './library';
import type {Playback} from './playback.svelte';
import {best,unfound,words,type Offer} from './importer';
import {names} from './scrobbler.svelte';
import {tempo} from './sound.svelte';

// Cadence's own application at discord.com/developers. The number is public; its name is what profiles show.
const APP='1587975141311381636',HOME='https://github.com/HayTree2/Cadence',LOGO='https://raw.githubusercontent.com/HayTree2/Cadence/HEAD/src-tauri/icons/icon.png';
export const discord=$state({ready:engine||navigator.userAgent.includes('Linux')&&!navigator.userAgent.includes('Android'),on:false,shown:false,note:''});
export async function loadDiscord(){
 if(discord.ready)discord.on=await getSetting('discord')==='on';
}
export async function setDiscord(on:boolean){
 discord.on=on;discord.note='';await setting('discord',on?'on':'off');
}
// Discord wants between 2 and 128 characters.
const fit=(s:string)=>[...s].slice(0,127).join('').padEnd(2);

// Discord can only show pictures from the web, so the cover of the album is looked up by name.
type Cover=Offer&{album:string};
const covers=new Map<string,Cover|undefined>();
async function cover(title:string,artist:string,duration:number){
 const key=`${artist}\n${title}`;if(covers.has(key))return covers.get(key);
 try{
  const by=new Set(words(artist)),offers=await invoke<Cover[]>('find_covers',{title,artist});
  const found=best({title,artist,duration},offers.filter(o=>words(o.artist).some(w=>by.has(w))));
  covers.set(key,found);return found;
 }catch{return}
}
// Discord refuses long addresses, and letters outside English take nine characters each in one.
function search(what:string){
 let query=[...what];while(encodeURIComponent(query.join('')).length>180)query=query.slice(0,-5);
 return `https://www.youtube.com/results?search_query=${encodeURIComponent(query.join(''))}`;
}
async function card(t:Track,position:number,duration:number){
 const begun=Math.round(Date.now()-position/tempo()*1000);
 const song=await names(t),title=song?.track||t.title,artist=song?.artist||'',found=song&&await cover(title,artist,duration);
 const album=song?.album||found?.album||'',link=t.source==='youtube'&&!unfound(t)?`https://www.youtube.com/watch?v=${t.locator}`:search(`${artist} ${title}`.trim());
 const picture=found?.id||(t.source==='youtube'&&!mine(t.art)?t.art:'');
 return {
  // Listening, with the song itself as the short text under the listener's name.
  type:2,status_display_type:2,
  details:fit(title),details_url:link,...(artist?{state:fit(artist),state_url:search(artist)}:{}),
  timestamps:{start:begun,...(duration?{end:Math.round(begun+duration/tempo()*1000)}:{})},
  assets:{large_image:picture||LOGO,large_text:fit(album||'Cadence'),...(picture?{small_image:LOGO,small_text:'Cadence'}:{})},
  buttons:[{label:'Listen on YouTube',url:link},{label:'Get Cadence',url:HOME}],
 };
}

export function showOnDiscord(player:Playback){
 if(!discord.ready)return ()=>{};
 let last='',expected=0,at=0,timer=0,turn=0;
 async function send(){
  const t=player.current,on=discord.on&&!!t&&player.playing,mine=++turn;
  if(!on&&!discord.shown)return;
  try{
   if(!discord.on){discord.shown=false;await invoke('discord',{id:'',activity:null});return}
   const activity=on?await card(t,player.position,player.duration):null;
   // Another song, a pause or the switch came while the cover was looked up.
   if(mine!==turn)return;
   await invoke('discord',{id:APP,activity});
   discord.shown=on;discord.note='';
  }catch(e){discord.shown=false;discord.note=String(e)}
 }
 // Discord only takes a few changes in a row, so quick skips are sent as one.
 const soon=()=>{clearTimeout(timer);timer=window.setTimeout(()=>void send(),1200)};
 const stop=$effect.root(()=>{$effect(()=>{
  const t=player.current,playing=player.playing,position=player.position;
  const key=[discord.on,t?.id,t?.title,t?.artist,playing,Math.round(player.duration),tempo()].join('\n');
  const due=expected+(playing?(Date.now()-at)/1000*tempo():0),jumped=Math.abs(position-due)>2;
  expected=position;at=Date.now();
  if(key===last&&!jumped)return;
  last=key;soon();
 })});
 // Discord may be opened after Cadence.
 const again=window.setInterval(()=>{if(discord.on&&player.playing&&!discord.shown)void send()},20000);
 return ()=>{stop();clearTimeout(timer);clearInterval(again)};
}
