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
type Runs={runs?:{text?:string}[],simpleText?:string};
const said=(t?:Runs)=>t?.simpleText??(t?.runs??[]).map(r=>r.text??'').join('');
const clock=(s:string)=>s.split(':').reduce((sum,part)=>sum*60+Number(part),0);
function* inside(node:unknown,key:string):Generator<any>{
 if(node&&typeof node==='object')for(const [name,value] of Object.entries(node))if(name===key)yield value;else yield* inside(value,key);
}
let refused=0;
/** Asks YouTube itself: only songs, as YouTube Music has them, or all videos. yt-dlp finds the same, but
 * starts a program for every search, which takes seconds. */
export async function search(query:string,songs:boolean):Promise<Found['videos']>{
 if(Date.now()<refused)throw Error('YouTube asked for a pause');
 const [host,clientName,clientVersion,params]=songs?['music.youtube.com','WEB_REMIX','1.20241201.01.00','EgWKAQIIAWoKEAkQBRAKEAMQBA==']:['www.youtube.com','WEB','2.20241201.00.00','EgIQAQ=='];
 const answer=await invoke<{status:number,body:string}>('net',{url:`https://${host}/youtubei/v1/search?prettyPrint=false`,method:'POST',headers:{'Content-Type':'application/json',Origin:'https://'+host},body:JSON.stringify({context:{client:{clientName,clientVersion,hl:'en'}},query,params})});
 // It does this to a connection that searched a lot, and takes its time to say so. yt-dlp may still get through.
 if(answer.status===403||answer.status===429)refused=Date.now()+6e5;
 if(answer.status!==200)throw Error(`YouTube did not search (${answer.status})`);
 const data=JSON.parse(answer.body);
 if(!songs)return [...inside(data,'videoRenderer')].filter(v=>v.videoId&&v.lengthText).map(v=>({id:v.videoId,title:said(v.title),artist:said(v.ownerText),duration:clock(said(v.lengthText))}));
 return [...inside(data,'musicResponsiveListItemRenderer')].filter(v=>v.playlistItemData?.videoId).map(v=>{
  // "Artist • Album • 3:12"
  const [title,about='']=v.flexColumns.map((c:any)=>said(c.musicResponsiveListItemFlexColumnRenderer?.text)),parts=about.split(' • ');
  return {id:v.playlistItemData.videoId,title,artist:parts[0],duration:/^[\d:]+$/.test(parts.at(-1))?clock(parts.at(-1)):0};
 });
}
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
