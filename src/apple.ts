import type {Track} from './library';
import type {Card} from './browse';
import {getJson,type Sighting} from './streaming';

export type AppleCard={
 collectionId?:number,collectionName?:string,artistId?:number,artistName?:string,
 primaryGenreName?:string,artworkUrl100?:string
};
export type AppleSong=AppleCard & {kind?:string,trackId?:number,trackName?:string,trackTimeMillis?:number,trackViewUrl?:string};

export const appleArtwork=(url='')=>url.replace('100x100bb','600x600bb');
export function appleTrack(song:AppleSong):Omit<Track,'id'|'liked'>|undefined{
 const title=song.trackName?.trim();
 if(song.kind!=='song'||!title)return;
 const artist=song.artistName?.trim()||'YouTube',duration=Math.round((song.trackTimeMillis||0)/1000);
 return {source:'youtube',locator:`find:${artist} - ${title} ${duration}`,title,artist,
  album:song.collectionName||'Apple Music',duration,art:appleArtwork(song.artworkUrl100)};
}

async function results(path:string,params:Record<string,string>){
 const url=`https://itunes.apple.com/${path}?${new URLSearchParams({...params,country:'US'})}`;
 const data=await getJson<{results:AppleSong[]}>(url,'Apple Music search failed');
 if(!Array.isArray(data?.results))throw Error('Apple Music returned an invalid response.');
 return data.results;
}
const search=(term:string,entity:string)=>results('search',{term,media:'music',entity,limit:'25'});
const songs=(rows:AppleSong[])=>rows.map(appleTrack).filter(t=>t!==undefined);
export const appleSearch=async(query:string):Promise<Sighting[]>=>(await search(query,'song')).flatMap(s=>s.trackName&&s.trackViewUrl
 ?[{title:s.trackName,artist:s.artistName||'Apple Music',duration:Math.round((s.trackTimeMillis||0)/1000),album:s.collectionName||'',cover:appleArtwork(s.artworkUrl100),url:s.trackViewUrl}]:[]);
export const appleAlbumSongs=async(id:string)=>songs(await results('lookup',{id,entity:'song',limit:'200'}));
export async function appleArtistSongs(id:string,term:string){
 const rows=await results('search',{term,media:'music',entity:'song',attribute:'artistTerm',limit:'50'});
 const exact=songs(rows.filter(row=>String(row.artistId)===id));
 return exact.length?exact:songs(rows);
}

export async function appleCards(query:string,kind:'albums'|'artists'){
 const album=kind==='albums',cards=new Map<string,Card>();
 for(const row of await search(query,album?'album':'musicArtist')){
  const key=album?row.collectionId:row.artistId,title=album?row.collectionName:row.artistName;
  if(!key||!title)continue;
  const id=String(key);
  cards.set(id,{id,title,subtitle:(album?row.artistName:row.primaryGenreName)||'',
   image:album?appleArtwork(row.artworkUrl100):''});
 }
 return [...cards.values()];
}
