import {invoke} from '@tauri-apps/api/core';
import {video} from './youtube';

export type Kind='songs'|'albums'|'artists'|'playlists';
export type Card={id:string,title:string,subtitle:string,image:string};
export const browse=(kind:'albums'|'artists'|'playlists'|'releases'|'cover'|'uploads',query:string)=>invoke<Card[]>('youtube_browse',{kind,query});

/** The songs of an album or playlist. */
export async function collection(id:string,album:string){
 const found=await invoke<{videos:{id:string,title:string,artist:string,duration:number}[]}>('youtube',{query:id,playlist:true});
 return found.videos.map(v=>({...video(v.id,v.title,v.artist,v.duration),...(album?{album}:{})}));
}
/** A channel's own uploads, newest first. */
export async function uploads(id:string,artist:string){
 return (await browse('uploads',id)).filter(v=>v.id.length===11).map(v=>video(v.id,v.title,artist,Number(v.subtitle)));
}
