import {invoke,isTauri} from '@tauri-apps/api/core';
import type {Track} from './library';
type Video=Omit<Track,'liked'|'id'>;
export function video(id:string,title='YouTube video',artist='YouTube',duration=0):Video{return {source:'youtube',locator:id,title,artist,album:'YouTube',art:`https://i.ytimg.com/vi/${id}/hqdefault.jpg`,duration}}
export function parseLink(input:string){
 try{
 const u=new URL(/^https?:/.test(input)?input:'https://'+input);
 if(!/^(?:(?:www|m|music)\.)?(?:youtube\.com|youtu\.be)$/.test(u.hostname))return null;
 const list=u.searchParams.get('list');const id=u.searchParams.get('v')||u.pathname.split('/').pop();
 if(list&&/^[\w-]+$/.test(list))return {list};if(id&&/^[\w-]{11}$/.test(id))return {id};
 }catch{}return null;
}
function duration(d:string){const [,h,m,s]=d.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/)||[];return Number(h||0)*3600+Number(m||0)*60+Number(s||0)}
async function request(endpoint:string,options:Record<string,string>,key:string){
 const params=new URLSearchParams({...options,key});const res=await fetch('https://www.googleapis.com/youtube/v3/'+endpoint+'?'+params,{referrerPolicy:'strict-origin-when-cross-origin'});const data=await res.json();if(!res.ok)throw Error(data.error?.message||'YouTube request failed');return data;
}
type Found={title:string|null,videos:{id:string,title:string,artist:string,duration:number}[]};
// The desktop app searches with yt-dlp, no key needed. A saved API key is the fallback if that fails.
export async function lookup(q:string,key:string):Promise<{title?:string,tracks:Video[]}>{
 const link=parseLink(q);if(link?.id&&!key)return {tracks:[video(link.id)]};
 if(isTauri()&&!link?.id){
  try{
   const found=await invoke<Found>('youtube',{query:link?.list??q,playlist:!!link?.list});
   return {title:link?.list?found.title||'YouTube playlist':undefined,tracks:found.videos.map(v=>video(v.id,v.title,v.artist,v.duration))};
  }catch(e){if(!key)throw e}
 }
 return official(q,key);
}
async function official(q:string,key:string){
 const link=parseLink(q);
 if(!key)throw Error('Enter a YouTube Data API key in Settings for search or playlist imports. Single video links work without a key.');
 let title:string|undefined;const ids:string[]=[];
 if(link?.list){
 const info=await request('playlists',{part:'snippet',id:link.list},key);title=info.items[0]?.snippet.title||'YouTube playlist';
 let pageToken='';do{const page=await request('playlistItems',{part:'contentDetails',playlistId:link.list,pageToken,maxResults:'50'},key);for(const item of page.items)ids.push(item.contentDetails.videoId);pageToken=page.nextPageToken}while(pageToken);
 }else if(link?.id){ids.push(link.id)}else{const page=await request('search',{type:'video',videoEmbeddable:'true',part:'snippet',q,maxResults:'25'},key);for(const v of page.items)ids.push(v.id.videoId)}
 const tracks:Video[]=[];
 for(let start=0;start<ids.length;start+=50){const page=await request('videos',{part:'snippet,contentDetails,status',id:ids.slice(start,start+50).join(',')},key);for(const item of page.items)if(item.status.embeddable)tracks.push(video(item.id,item.snippet.title,item.snippet.channelTitle,duration(item.contentDetails.duration)))}
 return {title,tracks};
}
let promise:Promise<void>|undefined;
export function loadAPI(){
 if(window.YT?.Player)return Promise.resolve();
 return promise??=new Promise<void>((resolve,reject)=>{
 const script=document.createElement('script');const timeout=setTimeout(fail,16000);
 function fail(){script.remove();clearTimeout(timeout);promise=undefined;reject(Error('Could not load the YouTube player. Check your connection.'))}
 Object.assign(window,{onYouTubeIframeAPIReady(){clearTimeout(timeout);resolve()}});
 script.src='https://www.youtube.com/iframe_api';script.onerror=fail;document.head.appendChild(script);
 });
}
