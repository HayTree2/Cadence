import {invoke} from '@tauri-apps/api/core';
import {SvelteSet} from 'svelte/reactivity';
import {query,desktop,type Track} from './library';

type Notify=(message:string)=>void;
export const downloads={items:new SvelteSet<string>(),busy:new SvelteSet<string>()};
const mediaKey=(t:Track)=>`${t.source}:${t.locator}`;
export const isDownloaded=(t:Track)=>downloads.items.has(mediaKey(t));

export async function loadDownloads(){
 if(!desktop)return;
 const rows=await invoke<{media:string,video:string}[]>('downloads');
 downloads.items.clear();
 for(const {media} of rows)downloads.items.add(media);
}

async function download(t:Track){
 const media=mediaKey(t);
 downloads.busy.add(media);
 try{
  await invoke('download_track',{media,video:t.locator});
  downloads.items.add(media);
 }finally{downloads.busy.delete(media)}
}

export async function downloadTrack(t:Track,notify:Notify){
 if(!desktop||t.source!=='youtube'||isDownloaded(t)||downloads.busy.has(mediaKey(t)))return;
 notify(`Downloading ${t.title}…`);
 try{await download(t);notify(`Downloaded ${t.title}`)}
 catch(e){notify(`Download failed: ${e}`)}
}

export async function removeDownload(t:Track,notify:Notify){
 const media=mediaKey(t);
 if(!desktop||t.source!=='youtube'||!isDownloaded(t)||downloads.busy.has(media))return;
 downloads.busy.add(media);
 try{
  await invoke('delete_download',{media});
  downloads.items.delete(media);
  notify('Download removed');
 }catch(e){notify(`Could not remove download: ${e}`)}
 finally{downloads.busy.delete(media)}
}

export async function downloadList(ids:number[],label:string,notify:Notify){
 if(!desktop)return;
 const tracks=await query<Track>("SELECT t.* FROM json_each(?) q JOIN tracks t ON t.id=q.value WHERE t.source='youtube' ORDER BY q.key",[JSON.stringify(ids)]);
 if(!tracks.length){notify('No YouTube tracks to download.');return}
 const pending=tracks.filter(t=>!isDownloaded(t)&&!downloads.busy.has(mediaKey(t)));
 let failed=0;
 for(const [i,t] of pending.entries()){
  // Another download may have started while the previous track was saving.
  if(isDownloaded(t)||downloads.busy.has(mediaKey(t)))continue;
  notify(`Downloading ${i+1} / ${pending.length}…`);
  try{await download(t)}catch{failed++}
 }
 notify(`${label}: ${tracks.filter(isDownloaded).length} of ${tracks.length} available offline${failed?` · ${failed} failed`:''}`);
}
