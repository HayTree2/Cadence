// Videos and pictures from this PC: one behind the whole app, and a banner for any song.
import {locate} from './importer';
import {convertFileSrc,invoke} from '@tauri-apps/api/core';
import {open} from '@tauri-apps/plugin-dialog';
import {android,db,desktop,engine,one,query,type Track} from './library';

/** A phone picks files another way, so these are for the desktop app. */
export const movable=desktop&&!android;
export const isVideo=(file:string)=>/\.(mp4|m4v|mov|webm)$/i.test(file);
const moving=['mp4','webm','mov','m4v','gif'],still=['jpg','jpeg','png','webp'],
 more=['gif',...still,'avif','bmp','ico','svg','jfif','apng','tif','tiff','heic','heif','jxr','dds'];

function shows(file:string){
 return new Promise<boolean>(done=>{
  const url=convertFileSrc(file);
  if(!isVideo(file)){const i=new Image();i.onload=()=>done(true);i.onerror=()=>done(false);i.src=url;return}
  const v=document.createElement('video');v.muted=true;v.preload='auto';
  const end=(ok:boolean)=>{clearTimeout(limit);v.onloadeddata=v.onerror=null;v.removeAttribute('src');v.load();done(ok)};
  const limit=setTimeout(()=>end(false),15000);
  v.onloadeddata=()=>end(v.videoWidth>0);v.onerror=()=>end(false);v.src=url;
 });
}
/** Asks for a file and keeps a copy of it. Nothing comes back if the choice was cancelled. */
export async function choose(title:string,pictures:boolean,films=true){
 const stills=engine?more:['gif',...still];
 const path=await open({title,filters:[{name:!films?'Pictures':pictures?'Videos and pictures':'Videos',extensions:!films?stills:pictures?[...new Set([...moving,...stills])]:moving}]});
 if(!path)return;
 const file=await invoke<string>('keep_media',{path});
 if(await shows(file))return file;
 await drop(file);throw Error('Cadence cannot show that file. An MP4 (H.264) or WebM video works best.');
}
export const drop=(path:string)=>invoke('drop_media',{path});
/** Forgets a kept picture that was a song's cover, unless another song still shows it. */
export async function dropCover(art:string){
 if(!art.startsWith(convertFileSrc(''))||await one("SELECT 1 FROM tracks WHERE art=? UNION ALL SELECT 1 FROM edits WHERE art=?",[art,art]))return;
 await drop(decodeURIComponent(art.slice(convertFileSrc('').length)));
}

const id=(t:Track)=>`${t.source}:${t.locator}`;
const banners=$state<Record<string,string>>({});
export const banner=(t?:Track)=>t?banners[id(t)]??'':'';
export async function prepareBanners(){
 await db.execute('CREATE TABLE IF NOT EXISTS banners(source TEXT NOT NULL,locator TEXT NOT NULL,file TEXT NOT NULL,PRIMARY KEY(source,locator))');
 for(const b of await query<{source:string,locator:string,file:string}>('SELECT * FROM banners'))banners[`${b.source}:${b.locator}`]=b.file;
}
export async function setBanner(t:Track,file:string){
 // An imported song is known by its video from its first play on.
 await locate(t).catch(()=>{});
 const old=banner(t);
 if(file)await db.execute('INSERT OR REPLACE INTO banners VALUES(?,?,?)',[t.source,t.locator,file]);
 else await db.execute('DELETE FROM banners WHERE source=? AND locator=?',[t.source,t.locator]);
 if(file)banners[id(t)]=file;else delete banners[id(t)];
 if(old)await drop(old);
}
