// Keeps the song, queue and place, so Cadence can open where you left off.
import {byId,getSetting,setting} from './library';
import type {Playback} from './playback.svelte';

export async function recall(player:Playback){
 const saved=JSON.parse(await getSetting('resume')||'null') as {id:number,order:number[],position:number}|null;
 const track=saved&&await byId(saved.id);
 if(!saved||!track)return;
 const order=saved.order.includes(saved.id)?saved.order:[saved.id];
 player.restore(track,order,order.indexOf(saved.id),saved.position);
}
export function remember(player:Playback){
 let last='';
 const save=()=>{
  const id=player.current?.id;
  // Unsaved search results have no lasting id to come back to.
  if(!id||id<0)return;
  const value=JSON.stringify({id,order:player.order.filter(n=>n>0),position:Math.floor(player.position)});
  if(value!==last){last=value;void setting('resume',value).catch(()=>{last=''})}
 };
 const timer=setInterval(save,3000);
 return ()=>{clearInterval(timer);save()};
}
