// Streaming accounts and import. Spotify signs in with the same device flow as Rustify
// (github.com/Davidonchik/rustify, MIT): a code is approved in the browser and Cadence keeps the
// refresh token. SoundCloud and Deezer read public profiles; Apple Music and YouTube Music read a
// shared playlist or album link. Every song then joins Cadence as a YouTube track, so playback
// keeps its ad-free, cache-backed engine.
import {ownFiles,songKey} from './owned';
import {invoke} from '@tauri-apps/api/core';
import {getSetting,setting} from './library';
import type {Loaded,Wanted} from './importer';
import {parseLink} from './youtube';

export type ProviderId='ytmusic'|'soundcloud'|'spotify'|'apple'|'deezer';
export type Account={name:string,detail?:string,image?:string,id?:string};
export type Entry={key:string,title:string,subtitle?:string,image?:string,count?:number};
export type Song=Loaded['songs'][number];
/** A song found by a search, with its page there. */
export type Sighting=Omit<Song,'id'>&{url:string};

const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
type Answer={status:number,body:string};
type RequestOptions={method?:string,headers?:Record<string,string>,body?:string};
function request(url:string,options:RequestOptions={}){
 return invoke<Answer>('net',{url,method:options.method??'GET',headers:options.headers??{},body:options.body??''});
}
function failure(what:string,answer:Answer){
 let detail='';
 try{
  const data=JSON.parse(answer.body);
  detail=typeof data?.error==='string'?data.error:data?.error?.message||data?.error_description||data?.message||'';
 }catch{}
 return Error(detail?`${what}: ${detail}`:`${what} (${answer.status})`);
}
export async function getJson<T>(url:string,what:string,headers:Record<string,string>={}):Promise<T>{
 const answer=await request(url,{headers:{Accept:'application/json','User-Agent':UA,...headers}});
 if(answer.status<200||answer.status>=300)throw failure(what,answer);
 try{return JSON.parse(answer.body) as T}catch{throw Error(`${what} sent an answer Cadence could not read.`)}
}
/** Opens a sign-in page in the computer's browser. */
export async function openPage(url:string){
 try{await invoke('open_url',{url})}catch{window.open(url,'_blank','noopener')}
}

// ---- saved accounts -----------------------------------------------------------------

const accounts:Partial<Record<ProviderId,Account>>={};
const ACCOUNT_KEYS=['spotify','ytmusic','soundcloud','deezer'] as const;
export async function loadAccounts(){
 for(const provider of ACCOUNT_KEYS){
  try{
   const saved=JSON.parse(await getSetting('stream-'+provider)||'null');
   if(saved?.name)accounts[provider]={name:saved.name,detail:saved.detail,image:saved.image,id:saved.id};
   else delete accounts[provider];
  }catch{delete accounts[provider]}
 }
 if(accounts.ytmusic&&!(await youtubeCookieStatus())){delete accounts.ytmusic;await setting('stream-ytmusic','')}
 return {...accounts};
}
async function remember(provider:ProviderId,account:Account){
 accounts[provider]=account;
 await setting('stream-'+provider,JSON.stringify(account));
}
export async function signOut(provider:ProviderId){
 delete accounts[provider];
 if(provider==='spotify')spotifySessionCache=undefined;
 await setting('stream-'+provider,'');
 if(provider==='ytmusic')await invoke('youtube_forget_cookies');
}
export async function youtubeCookieStatus(){
 try{return await invoke<boolean>('youtube_cookie_status')}catch{return false}
}
/** Closes the sign-in window. */
export const ytmusicCancel=()=>invoke('youtube_cancel_sign_in').catch(()=>{});
/** Opens the in-app Google sign-in window and keeps the YouTube cookies it collects. */
export async function ytmusicSignIn(){
 const got=await invoke<{signed_in:boolean,cookies?:number}>('youtube_sign_in');
 const account:Account={name:'YouTube Music account',detail:'Signed in with Google'};
 await remember('ytmusic',account);
 return account;
}

// ---- Spotify (device sign-in from Rustify) ------------------------------------------

const SPOTIFY_ID='65b708073fc0480ea92a077233ca87bd';
const SPOTIFY_DEVICE='https://accounts.spotify.com/oauth2/device/authorize';
const SPOTIFY_TOKEN='https://accounts.spotify.com/api/token';
// Spotify limits this client on its public Web API, where every request ends in "API rate limit
// exceeded". Rustify reads the library through the player's own queries instead, and so does this:
// crates/rustify-core/src/catalog.rs and crates/rustify-proto/src/web_graphql.rs.
const SPOTIFY_QUERY='https://api-partner.spotify.com/pathfinder/v2/query';
const SPOTIFY_QUERIES={
 profileAttributes:'08ffb4730af3746e04a8301396f20875dbbce10c75243803091a9274eacc8ac0',
 libraryV3:'83c39c86ce0bd2f045ba068154ef1bf7a75483951fa1c7f1bf28a77b9540f38c',
 fetchLibraryTracks:'087278b20b743578a6262c2b0b4bcd20d879c503cc359a2285baf083ef944240',
 fetchPlaylist:'9d10e82a075b6d371a5a8161fc8b1b802ca55971d52bb79d127a0251a432c57e',
 searchTracks:'b02683192a98dde7966b5e6655a79eeb62713eab703eda9902c932818dd52751',
};
// Rustify's scope list, client and endpoints: crates/rustify-core/src/login.rs.
const SPOTIFY_SCOPES='streaming playlist-read-private playlist-modify-private playlist-modify-public ugc-image-upload user-read-private user-read-email user-library-read user-follow-read user-follow-modify user-read-playback-state user-modify-playback-state app-remote-control';
const form=(fields:Record<string,string>)=>new URLSearchParams(fields).toString();
const formHeader={'Content-Type':'application/x-www-form-urlencoded','User-Agent':UA};

type SpotifySession={access:string,refresh:string,expires:number,name:string,detail?:string,image?:string,id?:string};
let spotifySessionCache:SpotifySession|undefined;
async function spotifySession(){
 if(!spotifySessionCache){
  try{
   const saved=JSON.parse(await getSetting('stream-spotify')||'null');
   if(saved?.refresh||saved?.access)spotifySessionCache={access:saved.access||'',refresh:saved.refresh||'',expires:Number(saved.expires)||0,name:saved.name||'',detail:saved.detail,image:saved.image,id:saved.id};
  }catch{}
 }
 if(!spotifySessionCache)throw Error('Sign in to Spotify first.');
 return spotifySessionCache;
}

export type DeviceLogin={device:string,code:string,url:string,interval:number,expires:number};
/** Starts the device flow: show `code`, open `url`, then poll with `spotifyPoll`. */
export async function spotifyBegin():Promise<DeviceLogin>{
 const answer=await request(SPOTIFY_DEVICE,{method:'POST',headers:formHeader,body:form({client_id:SPOTIFY_ID,scope:SPOTIFY_SCOPES})});
 if(answer.status!==200)throw failure('Spotify did not start signing in',answer);
 const data=JSON.parse(answer.body);
 return {device:String(data.device_code||''),code:String(data.user_code||''),url:String(data.verification_uri_complete||data.verification_uri||'https://spotify.com/pair'),interval:Math.max(1,Number(data.interval)||5),expires:Date.now()+(Number(data.expires_in)||300)*1000};
}
/** One poll of the token endpoint: `pending`/`slow` keep waiting, an `Account` is signed in. */
export async function spotifyPoll(device:string):Promise<'pending'|'slow'|Account>{
 const answer=await request(SPOTIFY_TOKEN,{method:'POST',headers:formHeader,body:form({grant_type:'urn:ietf:params:oauth:grant-type:device_code',device_code:device,client_id:SPOTIFY_ID})});
 const data=JSON.parse(answer.body||'{}');
 if(answer.status!==200){
  if(data.error==='authorization_pending')return 'pending';
  if(data.error==='slow_down')return 'slow';
  if(data.error==='expired_token')throw Error('The Spotify code expired. Start again.');
  if(data.error==='access_denied')throw Error('Spotify sign-in was declined.');
  throw failure('Spotify refused the sign-in',answer);
 }
 spotifySessionCache={access:String(data.access_token||''),refresh:String(data.refresh_token||''),expires:Date.now()+(Number(data.expires_in)||3600)*1000,name:''};
 // The sign-in is done at this point. The name is only for show, so it must not be lost over that.
 const me=await spotifyQuery<{me?:{profile?:SpotifyProfile}}>('profileAttributes',{}).then(d=>d.me?.profile,()=>undefined);
 const account:Account={name:me?.name||me?.username||'Spotify',detail:me?.username||'',image:me?.avatar?.sources?.[0]?.url||'',id:me?.username||''};
 Object.assign(spotifySessionCache,account);
 await setting('stream-spotify',JSON.stringify(spotifySessionCache));
 accounts.spotify=account;
 return account;
}
async function spotifyToken(){
 const session=await spotifySession();
 if(session.access&&session.expires>Date.now()+60000)return session.access;
 if(!session.refresh)throw Error('Sign in to Spotify again.');
 const answer=await request(SPOTIFY_TOKEN,{method:'POST',headers:formHeader,body:form({grant_type:'refresh_token',refresh_token:session.refresh,client_id:SPOTIFY_ID})});
 if(answer.status!==200)throw failure('Spotify sign-in expired',answer);
 const data=JSON.parse(answer.body);
 session.access=String(data.access_token||'');
 if(data.refresh_token)session.refresh=String(data.refresh_token);
 session.expires=Date.now()+(Number(data.expires_in)||3600)*1000;
 await setting('stream-spotify',JSON.stringify(session));
 return session.access;
}
const sleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
async function spotifyQuery<T>(operationName:keyof typeof SPOTIFY_QUERIES,variables:Record<string,unknown>):Promise<T>{
 const body=JSON.stringify({variables,operationName,extensions:{persistedQuery:{version:1,sha256Hash:SPOTIFY_QUERIES[operationName]}}});
 for(let attempt=0;;attempt++){
  const token=await spotifyToken();
  const answer=await request(SPOTIFY_QUERY,{method:'POST',headers:{Authorization:'Bearer '+token,Accept:'application/json','Content-Type':'application/json','App-Platform':'WebPlayer','User-Agent':UA},body});
  if(answer.status===401&&attempt<2){const session=await spotifySession();session.expires=0;continue}
  if(answer.status===429){
   if(attempt<2){await sleep(1500*(attempt+1));continue}
   throw Error('Spotify is busy right now. Try again in a few minutes.');
  }
  if(answer.status<200||answer.status>=300)throw failure('Spotify',answer);
  let data:{data?:T,errors?:{message?:string}[]};
  try{data=JSON.parse(answer.body)}catch{throw Error('Spotify sent an answer Cadence could not read.')}
  if(data.errors?.length||!data.data)throw Error('Spotify: '+(data.errors?.[0]?.message||'nothing was sent back'));
  return data.data;
 }
}

type SpotifyImage={sources?:{url?:string,width?:number|null}[]};
type SpotifyProfile={name?:string,username?:string,avatar?:SpotifyImage|null};
type SpotifyTrack={__typename?:string,name?:string,artists?:{items?:{profile?:{name?:string}}[]},albumOfTrack?:{name?:string,coverArt?:SpotifyImage},duration?:{totalMilliseconds?:number},trackDuration?:{totalMilliseconds?:number}};
type SpotifyRow={itemV2?:{data?:SpotifyTrack|null},track?:{data?:SpotifyTrack|null}};
type SpotifySongs={items?:SpotifyRow[],totalCount?:number};
type SpotifyLibrary={items?:{item?:{_uri?:string,data?:{__typename?:string,uri?:string,name?:string,count?:number,image?:SpotifyImage,images?:{items?:SpotifyImage[]}}|null}}[],totalCount?:number};

// The sizes come in any order; the smallest that still looks sharp in a list is enough.
const spotifyImage=(image?:SpotifyImage|null)=>{
 const sizes=[...image?.sources??[]].sort((a,b)=>(a.width??0)-(b.width??0));
 return (sizes.find(s=>(s.width??0)>=300)??sizes.at(-1))?.url||'';
};
function spotifySong(track?:SpotifyTrack|null):Song|undefined{
 // Podcast episodes sit in playlists too, and removed songs leave an empty place.
 if(track?.__typename!=='Track'||!track.name)return undefined;
 return {title:track.name,artist:(track.artists?.items??[]).map(a=>a.profile?.name).filter((s):s is string=>!!s).join(', ')||'Spotify',duration:Math.round(((track.duration??track.trackDuration)?.totalMilliseconds??0)/1000),album:track.albumOfTrack?.name||'',cover:spotifyImage(track.albumOfTrack?.coverArt)};
}
export async function spotifyEntries():Promise<Entry[]>{
 const out=new Map<string,Entry>(),folders:(string|null)[]=[null];
 // Folders hold playlists of their own. The list grows while it is read.
 for(let i=0;i<folders.length&&i<100;i++)for(let offset=0;;){
  const {me}=await spotifyQuery<{me?:{libraryV3?:SpotifyLibrary}}>('libraryV3',{filters:null,order:null,textFilter:null,features:['LIKED_SONGS','YOUR_EPISODES_V2','PRERELEASES','PRERELEASES_V2','EVENTS'],limit:100,offset,flatten:false,expandedFolders:null,folderUri:folders[i],includeFoldersWhenFlattening:true});
  const rows=me?.libraryV3?.items??[];
  for(const {item} of rows){
   const data=item?.data,uri=item?._uri||data?.uri||'';
   if(data?.__typename==='PseudoPlaylist'&&!uri.includes('episode'))out.set('liked',{key:'liked',title:'Liked Songs',subtitle:'Spotify',image:spotifyImage(data.image),count:data.count});
   else if(data?.__typename==='Playlist'){const key='playlist:'+uri.split(':').pop();out.set(key,{key,title:data.name||'Playlist',subtitle:'Spotify playlist',image:spotifyImage(data.images?.items?.[0])})}
   else if(data?.__typename==='Folder'&&uri&&!folders.includes(uri))folders.push(uri);
  }
  offset+=rows.length;
  if(!rows.length||offset>=(me?.libraryV3?.totalCount??0))break;
 }
 return [...out.values()];
}
export async function spotifySongs(entry:Entry):Promise<Loaded>{
 const liked=entry.key==='liked',uri='spotify:playlist:'+entry.key.slice(entry.key.indexOf(':')+1);
 const songs:Song[]=[];
 for(let offset=0;offset<10000;){
  const page=liked
   ?(await spotifyQuery<{me?:{library?:{tracks?:SpotifySongs}}}>('fetchLibraryTracks',{offset,limit:500})).me?.library?.tracks
   :(await spotifyQuery<{playlistV2?:{content?:SpotifySongs}}>('fetchPlaylist',{uri,offset,limit:500,enableWatchFeedEntrypoint:true,includeEpisodeContentRatingsV2:false})).playlistV2?.content;
  const rows=page?.items??[];
  for(const row of rows){const song=spotifySong(row?.itemV2?.data??row?.track?.data);if(song)songs.push(song)}
  offset+=rows.length;
  if(!rows.length||offset>=(page?.totalCount??0))break;
 }
 if(!songs.length)throw Error(`Spotify has no songs in "${entry.title}".`);
 return {title:entry.title,cover:entry.image||songs.find(s=>s.cover)?.cover||'',songs};
}
export async function spotifySearch(q:string):Promise<Sighting[]>{
 const {searchV2}=await spotifyQuery<{searchV2?:{tracksV2?:{items?:{item?:{data?:SpotifyTrack&{uri?:string}|null}}[]}}}>('searchTracks',{searchTerm:q,offset:0,limit:25,numberOfTopResults:5,includeAudiobooks:true,includeArtistHasConcertsField:false,includePreReleases:true,includeAlbumPreReleases:false,includeAuthors:true,includeEpisodeContentRatingsV2:false});
 return (searchV2?.tracksV2?.items??[]).flatMap(({item})=>{const song=spotifySong(item?.data),id=item?.data?.uri?.split(':').pop();return song&&id?[{...song,url:'https://open.spotify.com/track/'+id}]:[]});
}

// ---- SoundCloud ---------------------------------------------------------------------

let scKey='';
async function soundcloudKey():Promise<string>{
 if(scKey||=await getSetting('soundcloud-key')||'')return scKey;
 const home=await request('https://soundcloud.com/',{headers:{'User-Agent':UA}});
 if(home.status!==200)throw Error('SoundCloud could not be reached.');
 const scripts=[...new Set(home.body.match(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"\s]+\.js/g)??[])];
 scKey=await Promise.any(scripts.slice(0,24).map(async url=>{
  const found=/client_id\s*[=:]\s*["']([A-Za-z0-9]{20,40})["']/.exec((await request(url,{headers:{'User-Agent':UA}})).body);
  if(!found)throw Error('not in this one');return found[1];
 })).catch(()=>{throw Error('SoundCloud did not hand out its public key. Try again in a moment.')});
 await setting('soundcloud-key',scKey);return scKey;
}
/** Finding the key takes a few seconds, so that is done before the first song needs it. */
export const soundcloudReady=()=>soundcloudKey().then(()=>{},()=>{});
function withClient(url:string,key:string){
 return url.includes('client_id=')?url:url+(url.includes('?')?'&':'?')+'client_id='+key;
}
async function soundcloudGet<T>(url:string):Promise<T>{
 const key=await soundcloudKey(),answer=await request(withClient(url,key),{headers:{Accept:'application/json','User-Agent':UA}});
 // The kept key is replaced now and then.
 if(answer.status===401&&key===scKey){scKey='';await setting('soundcloud-key','');return getJson<T>(withClient(url,await soundcloudKey()),'SoundCloud')}
 if(answer.status<200||answer.status>=300)throw failure('SoundCloud',answer);
 return JSON.parse(answer.body) as T;
}
type ScUser={id?:number,username?:string,avatar_url?:string,track_count?:number,kind?:string};
type ScCoding={url:string,snipped?:boolean,format?:{protocol?:string,mime_type?:string}};
type ScTrack={id?:number,policy?:string,track_authorization?:string,media?:{transcodings?:ScCoding[]},permalink_url?:string,title?:string,duration?:number,artwork_url?:string|null,user?:ScUser};
type ScPlaylist={id?:number,title?:string,artwork_url?:string|null,track_count?:number,tracks?:ScTrack[],user?:ScUser,kind?:string};
type ScLike={track?:ScTrack,playlist?:ScPlaylist};
const scImage=(url?:string|null)=>(url||'').replace('-large.','-t500x500.');
function scSong(track:ScTrack|undefined,owner:string,cover:string):Song|undefined{
 if(!track?.title)return undefined;
 return {title:track.title,artist:track.user?.username||owner||'SoundCloud',duration:Math.round((track.duration??0)/1000),cover:scImage(track.artwork_url)||cover};
}
type ScPage={collection?:any[],next_href?:string|null};
async function soundcloudPages<T>(first:string,pick:(item:any)=>T[]):Promise<T[]>{
 const out:T[]=[];
 let url:string|undefined=first;
 for(let page=0;url&&page<20&&out.length<2000;page++){
  const answer:ScPage=await soundcloudGet<ScPage>(url);
  for(const item of answer.collection??[])out.push(...pick(item));
  url=answer.next_href||undefined;
 }
 return out;
}
async function soundcloudEntries(user:ScUser):Promise<Entry[]>{
 const entries:Entry[]=[];
 const playlists=await soundcloudPages<ScPlaylist>(`https://api-v2.soundcloud.com/users/${user.id}/playlists?limit=50&linked_partitioning=1`,p=>p?[p]:[]);
 for(const p of playlists)if(p.id)entries.push({key:'sc:playlist:'+p.id,title:p.title||'Playlist',subtitle:'SoundCloud playlist',image:scImage(p.artwork_url)||scImage(user.avatar_url),count:p.track_count??p.tracks?.length??0});
 if(user.track_count)entries.push({key:'sc:tracks:'+user.id,title:'Tracks',subtitle:'SoundCloud uploads',count:user.track_count});
 const likes=await soundcloudPages<ScTrack>(`https://api-v2.soundcloud.com/users/${user.id}/likes?limit=50&linked_partitioning=1`,(like:ScLike)=>like?.track?[like.track]:like?.playlist?.tracks?.length?like.playlist.tracks:[]);
 if(likes.length)entries.push({key:'sc:likes:'+user.id,title:'Likes',subtitle:'SoundCloud likes',count:likes.length});
 return entries;
}
export async function soundcloudConnect(input:string):Promise<{account:Account,entries?:Entry[],loaded?:Loaded}>{
 const typed=input.trim();
 if(!typed)throw Error('Paste your SoundCloud profile or playlist link.');
 const url=/^https?:\/\//i.test(typed)?typed:'https://soundcloud.com/'+typed.replace(/^\/+/,'').replace(/^@/,'');
 let found:ScPlaylist&ScUser;
 try{found=await soundcloudGet('https://api-v2.soundcloud.com/resolve?url='+encodeURIComponent(url))}
 catch{throw Error('SoundCloud could not find that profile or playlist.')}
 if(found.kind==='playlist'){
  const owner=found.user?.username||'SoundCloud',cover=scImage(found.artwork_url);
  return {account:accounts.soundcloud??{name:owner,detail:'SoundCloud'},loaded:{title:found.title||'SoundCloud playlist',cover,songs:(found.tracks??[]).map(t=>scSong(t,owner,cover)).filter((s):s is Song=>!!s)}};
 }
 if(found.kind!=='user'||!found.id)throw Error('Paste a SoundCloud profile or playlist link.');
 const account:Account={name:found.username||'SoundCloud',detail:'SoundCloud',image:scImage(found.avatar_url),id:String(found.id)};
 await remember('soundcloud',account);
 return {account,entries:await soundcloudEntries(found)};
}
export async function soundcloudEntriesFor(account:Account):Promise<Entry[]>{
 const user=await soundcloudGet<ScUser>('https://api-v2.soundcloud.com/users/'+account.id);
 return soundcloudEntries(user);
}
export async function soundcloudSongs(entry:Entry):Promise<Loaded>{
 const [prefix,kind,...rest]=entry.key.split(':');
 const id=rest.join(':');
 const songs:Song[]=[];
 let title=entry.title,cover=entry.image||'';
 if(prefix==='sc'&&kind==='playlist'){
  const list=await soundcloudGet<ScPlaylist>('https://api-v2.soundcloud.com/playlists/'+id);
  title=list.title||title;cover=scImage(list.artwork_url)||cover;
  for(const t of list.tracks??[]){const song=scSong(t,list.user?.username||'',cover);if(song)songs.push(song)}
 }else if(prefix==='sc'){
  const name=accounts.soundcloud?.name||'SoundCloud';
  const tracks=await soundcloudPages<ScTrack>(`https://api-v2.soundcloud.com/users/${id}/${kind==='likes'?'likes':'tracks'}?limit=50&linked_partitioning=1`,(item:ScTrack&{track?:ScTrack;playlist?:ScPlaylist})=>item?.title?[item]:item?.track?[item.track]:item?.playlist?.tracks?.length?item.playlist.tracks:[]);
  for(const t of tracks){const song=scSong(t,name,'');if(song)songs.push(song)}
  title=kind==='likes'?`${name} — Likes`:`${name} — Tracks`;
 }else throw Error('SoundCloud could not read that list.');
 if(!songs.length)throw Error(`SoundCloud has no songs in "${entry.title}".`);
 return {title,cover:cover||songs.find(s=>s.cover)?.cover||'',songs};
}
export async function soundcloudSearch(q:string):Promise<Sighting[]>{
 const {collection=[]}=await soundcloudGet<{collection?:ScTrack[]}>('https://api-v2.soundcloud.com/search/tracks?limit=25&q='+encodeURIComponent(q));
 return collection.flatMap(t=>{const song=scSong(t,'','');return song&&t.permalink_url?[{...song,url:t.permalink_url}]:[]});
}
/** What can be downloaded as it is: one file, or a list of parts. Previews and protected songs are left alone. */
const scPlain=(t:ScTrack)=>{
 const all=t.policy==='SNIP'||t.policy==='BLOCK'?[]:(t.media?.transcodings??[]).filter(c=>!c.snipped);
 return all.find(c=>c.format?.protocol==='progressive')??all.find(c=>c.format?.protocol==='hls'&&/mp4|mpeg/.test(c.format.mime_type??''));
};
/** Songs on SoundCloud that play in full, and how to get the sound of one. */
export async function soundcloudSounds(q:string){
 const {collection=[]}=await soundcloudGet<{collection?:ScTrack[]}>('https://api-v2.soundcloud.com/search/tracks?limit=20&q='+encodeURIComponent(q));
 return collection.flatMap(t=>{
  const song=scSong(t,'',''),coding=scPlain(t);if(!song||!coding||!t.id||!t.permalink_url)return [];
  const parts=async()=>{
   const {url}=await soundcloudGet<{url:string}>(coding.url+(coding.url.includes('?')?'&':'?')+'track_authorization='+encodeURIComponent(t.track_authorization??''));
   if(coding.format?.protocol==='progressive')return [url];
   const list=await request(url,{headers:{'User-Agent':UA}});
   if(list.status!==200||/#EXT-X-KEY/.test(list.body))throw Error('SoundCloud does not give this song out.');
   return list.body.split(/\r?\n/).flatMap(l=>{const at=/^#EXT-X-MAP:.*URI="([^"]+)"/.exec(l)?.[1]??(l&&!l.startsWith('#')?l:'');return at?[new URL(at,url).href]:[]});
  };
  return [{...song,id:String(t.id),url:t.permalink_url,kind:/mp4/.test(coding.format?.mime_type??'')?'m4a':'mp3',parts}];
 });
}

// ---- Deezer -------------------------------------------------------------------------

type DzTrack={id?:number,title?:string,duration?:number,artist?:{name?:string},album?:{title?:string,cover_big?:string,cover_medium?:string}};
type DzPlaylist={id?:number,title?:string,nb_tracks?:number,picture_big?:string,picture_medium?:string,picture_xl?:string};
type DzUser={id?:number,name?:string,picture_big?:string,picture_medium?:string,error?:unknown};
async function deezerAll<T>(path:string,max=1000):Promise<T[]>{
 const out:T[]=[];
 let next:string|undefined='https://api.deezer.com'+path+(path.includes('?')?'&':'?')+'limit=100';
 for(let page=0;next&&page<15&&out.length<max;page++){
  const answer: {data?:T[],total?:number,next?:string}=await getJson(next,'Deezer');
  out.push(...(answer.data??[]));
  next=answer.next;
 }
 return out;
}
function deezerSong(track?:DzTrack):Song|undefined{
 if(!track?.title)return undefined;
 return {title:track.title,artist:track.artist?.name||'Deezer',duration:Math.round(Number(track.duration)||0),album:track.album?.title||'',cover:track.album?.cover_big||track.album?.cover_medium||''};
}
async function deezerEntries(userId:string):Promise<Entry[]>{
 const entries:Entry[]=[];
 const playlists=await deezerAll<DzPlaylist>(`/user/${userId}/playlists`);
 for(const p of playlists)if(p.id)entries.push({key:'playlist:'+p.id,title:p.title||'Playlist',subtitle:'Deezer playlist',image:p.picture_big||p.picture_medium||'',count:p.nb_tracks??0});
 const loved=await getJson<{total?:number}>(`https://api.deezer.com/user/${userId}/tracks?limit=1`,'Deezer');
 if(loved.total)entries.push({key:'loved:'+userId,title:'Loved tracks',subtitle:'Deezer',count:loved.total});
 return entries;
}
export async function deezerConnect(input:string):Promise<{account:Account,entries?:Entry[],loaded?:Loaded}>{
 const typed=input.trim();
 if(!typed)throw Error('Paste your Deezer profile or playlist link.');
 const link=/^\d+$/.test(typed)?`https://www.deezer.com/profile/${typed}`:/^https?:\/\//i.test(typed)?typed:'https://'+typed;
 const found=/deezer\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(playlist|album|profile)\/(\d{1,18})/i.exec(link);
 if(!found)throw Error('Paste a Deezer profile, playlist or album link.');
 const [,kind,id]=found;
 if(kind!=='profile'){
  const loaded=await deezerSongs({key:kind+':'+id,title:kind==='album'?'Deezer album':'Deezer playlist'});
  return {account:accounts.deezer??{name:'Deezer',detail:'Deezer'},loaded};
 }
 const user=await getJson<DzUser>(`https://api.deezer.com/user/${id}`,'Deezer');
 if(!user?.name)throw Error('Deezer could not find that profile.');
 const account:Account={name:user.name,detail:'Deezer',image:user.picture_big||user.picture_medium||'',id};
 await remember('deezer',account);
 return {account,entries:await deezerEntries(id)};
}
export async function deezerEntriesFor(account:Account):Promise<Entry[]>{
 return deezerEntries(account.id||'');
}
export async function deezerSongs(entry:Entry):Promise<Loaded>{
 const [kind,id]=entry.key.split(':');
 let title=entry.title,cover=entry.image||'';
 const songs:Song[]=[];
 if(kind==='loved'){
  for(const t of await deezerAll<DzTrack>(`/user/${id}/tracks`)){const song=deezerSong(t);if(song)songs.push(song)}
 }else if(kind==='playlist'||kind==='album'){
  const about=await getJson<DzPlaylist>(`https://api.deezer.com/${kind}/${id}`,'Deezer');
  if(!about?.title)throw Error('Deezer could not find that list.');
  title=about.title;cover=about.picture_xl||about.picture_big||about.picture_medium||'';
  for(const t of await deezerAll<DzTrack>(`/${kind}/${id}/tracks`)){const song=deezerSong(t);if(song)songs.push(song)}
 }else throw Error('Deezer could not read that list.');
 if(!songs.length)throw Error(`Deezer has no songs in "${title}".`);
 return {title,cover:cover||songs.find(s=>s.cover)?.cover||'',songs};
}
const deezerList=async(path:string)=>((await getJson<{data?:DzTrack[]}>('https://api.deezer.com'+path,'Deezer')).data??[]).flatMap(t=>deezerSong(t)??[]);
export const deezerChart=()=>deezerList('/chart/0/tracks?limit=30');
/** Songs by this artist and ones like it. Nothing when none of the names is that of an artist there. */
export async function deezerLike(...names:string[]){
 const same=(a:string,b:string)=>a.localeCompare(b,undefined,{sensitivity:'base'})===0;
 for(const name of new Set(names)){
  const {data=[]}=await getJson<{data?:{id:number,name:string}[]}>('https://api.deezer.com/search/artist?limit=5&q='+encodeURIComponent(name),'Deezer'),who=data.find(a=>same(a.name,name));
  if(who)return deezerList(`/artist/${who.id}/radio`);
 }
 return [];
}
export async function deezerSearch(q:string):Promise<Sighting[]>{
 const {data=[]}=await getJson<{data?:DzTrack[]}>('https://api.deezer.com/search?limit=25&q='+encodeURIComponent(q),'Deezer');
 return data.flatMap(t=>{const song=deezerSong(t);return song&&t.id?[{...song,url:'https://www.deezer.com/track/'+t.id}]:[]});
}

// ---- Apple Music and YouTube Music (links) ------------------------------------------

export async function appleLink(input:string):Promise<Loaded>{
 const typed=input.trim();
 if(!/music\.apple\.com\//i.test(typed))throw Error('Paste an Apple Music playlist or album link.');
 const link=/^https?:\/\//i.test(typed)?typed:'https://'+typed;
 try{
  const found=await invoke<{title?:string,songs?:Wanted[]}>('import_list',{link});
  const songs=(found.songs??[]).filter(s=>s.title).map(s=>({...s,artist:s.artist||'Apple Music'}));
  if(songs.length)return {title:found.title||'Apple Music playlist',songs};
 }catch{/* an engine without the command, or a page it could not read, is read here instead */}
 // The songs sit in the page's serialized-server-data, at a depth that changes with the design.
 const answer=await request(link,{headers:{'User-Agent':UA,'Accept-Language':'en',Accept:'text/html'}});
 if(answer.status!==200)throw Error('Apple Music could not show that list. It may be private or removed.');
 const html=answer.body,html5=html.indexOf('id="serialized-server-data"');
 const songs:Song[]=[];const seen=new Set<string>();
 if(html5>=0){
  const open=html.indexOf('>',html5),close=html.indexOf('</script>',open);
  type AppleSong={contentDescriptor?:{kind?:string,identifiers?:{storeAdamID?:string}},title?:string,artistName?:string,duration?:number};
  const look=(node:unknown):void=>{
   if(!node||typeof node!=='object')return;
   if(!Array.isArray(node)){
    const song=node as AppleSong;
    if(song.contentDescriptor?.kind==='song'&&typeof song.title==='string'&&song.title&&typeof song.duration==='number'){
     const id=String(song.contentDescriptor.identifiers?.storeAdamID??song.title);
     if(!seen.has(id)){seen.add(id);songs.push({title:song.title,artist:song.artistName||'',duration:Math.round(song.duration/1000)})}
     return;
    }
   }
   for(const value of Array.isArray(node)?node:Object.values(node))look(value);
  };
  try{look(JSON.parse(html.slice(open+1,close)))}catch{/* no songs found below */}
 }
 if(!songs.length)throw Error('No songs were found there. The list may be private or empty.');
 const decode=(s:string)=>s.replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;|&#x27;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>');
 let title='';
 const meta=/<meta property="og:title" content="([^"]*)"/.exec(html);
 if(meta){
  title=decode(meta[1]);
  const on=title.lastIndexOf(' on Apple Music');if(on>=0)title=title.slice(0,on);
  const by=title.lastIndexOf(' by ');
  if(by>=0){const artist=title.slice(by+4);for(const s of songs)if(!s.artist)s.artist=artist;title=title.slice(0,by)}
 }
 for(const s of songs)if(!s.artist)s.artist='Apple Music';
 return {title:title||'Apple Music playlist',songs};
}
export async function ytmusicLink(input:string):Promise<Loaded>{
 const parsed=parseLink(input.trim());
 if(!parsed?.list)throw Error('Paste a YouTube Music playlist or album link.');
 const found=await invoke<{title?:string|null,videos?:{id:string,title:string,artist:string,duration:number}[]}>('youtube',{query:parsed.list,playlist:true});
 const videos=found.videos??[];
 if(!videos.length)throw Error('No songs were found in that playlist.');
 return {title:found.title||'YouTube Music playlist',cover:`https://i.ytimg.com/vi/${videos[0].id}/hqdefault.jpg`,songs:videos.map(v=>({id:v.id,title:v.title,artist:v.artist||'YouTube',duration:v.duration||0}))};
}

async function sha1Hex(text:string){
 const digest=await crypto.subtle.digest('SHA-1',new TextEncoder().encode(text));
 return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
const YT_CLIENT={clientName:'WEB_REMIX',clientVersion:'1.20260101.01.00',hl:'en',gl:'US'};
const YT_KEY='AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';
const ytText=(node:any)=>typeof node?.simpleText==='string'?node.simpleText:(node?.runs??[]).map((r:any)=>r?.text??'').join('');
export async function ytmusicEntries():Promise<Entry[]>{
 if(!(await youtubeCookieStatus()))throw Error('Sign in to YouTube Music first.');
 const entries:Entry[]=[{key:'ytm:liked',title:'Liked Music',subtitle:'YouTube Music'}];
 const {cookie,sapisid}=await invoke<{cookie:string,sapisid:string}>('youtube_cookie_header');
 const time=Math.round(Date.now()/1000);
 const headers={'Content-Type':'application/json',Origin:'https://music.youtube.com',Cookie:cookie,Authorization:`SAPISIDHASH ${time}_${await sha1Hex(`${time} ${sapisid} https://music.youtube.com`)}`,'X-Goog-Api-Key':YT_KEY,'User-Agent':UA};
 const answer=await request('https://music.youtube.com/youtubei/v1/browse?prettyPrint=false',{method:'POST',headers,body:JSON.stringify({context:{client:YT_CLIENT},browseId:'FEmusic_liked_playlists'})});
 if(answer.status<200||answer.status>=300)throw failure('YouTube Music',answer);
 const seen=new Set<string>();
 const walk=(node:any)=>{
  if(!node||typeof node!=='object')return;
  if(!Array.isArray(node)){
   const id=node?.navigationEndpoint?.browseEndpoint?.browseId,title=ytText(node?.title);
   if(typeof id==='string'&&id.startsWith('VL')&&id.length>2&&title&&!seen.has(id)&&title.toLowerCase()!=='liked music'){
    const image=node?.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails?.at(-1)?.url||node?.thumbnail?.thumbnails?.at(-1)?.url||'';
    seen.add(id);entries.push({key:'ytm:playlist:'+id,title,subtitle:ytText(node?.subtitle)||'YouTube Music playlist',image});
   }
  }
  for(const value of Array.isArray(node)?node:Object.values(node))walk(value);
 };
 walk(JSON.parse(answer.body));
 return entries;
}
export async function ytmusicLibrarySongs(entry:Entry):Promise<Loaded>{
 const list=entry.key==='ytm:liked'?'LM':entry.key.slice('ytm:playlist:'.length).replace(/^VL/,'');
 const found=await invoke<{title?:string|null,videos?:{id:string,title:string,artist:string,duration:number}[]}>('youtube',{query:list,playlist:true});
 const videos=found.videos??[];
 if(!videos.length)throw Error(`YouTube Music has no songs in "${entry.title}".`);
 return {title:entry.title,cover:entry.image||`https://i.ytimg.com/vi/${videos[0].id}/hqdefault.jpg`,songs:videos.map(v=>({id:v.id,title:v.title,artist:v.artist||'YouTube',duration:v.duration||0}))};
}

// ---- lists ------------------------------------------------------------

export async function entriesFor(provider:ProviderId):Promise<Entry[]>{
 if(provider==='spotify')return spotifyEntries();
 if(provider==='ytmusic')return ytmusicEntries();
 const account=accounts[provider];
 if(!account?.id)throw Error(`Connect ${provider} first.`);
 if(provider==='soundcloud')return soundcloudEntriesFor(account);
 if(provider==='deezer')return deezerEntriesFor(account);
 return [];
}
export async function songsFor(provider:ProviderId,entry:Entry):Promise<Loaded>{
 if(provider==='spotify')return spotifySongs(entry);
 if(provider==='ytmusic')return ytmusicLibrarySongs(entry);
 if(provider==='soundcloud')return soundcloudSongs(entry);
 if(provider==='deezer')return deezerSongs(entry);
 throw Error('Nothing to read there.');
}
