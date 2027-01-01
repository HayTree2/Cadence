// Playlists from other services. Only the names come from there; the songs play from YouTube.
import {invoke} from '@tauri-apps/api/core';
import {addTo,create,db,engine,one,put,type Track} from './library';
import {search,video} from './youtube';
import {ownFiles,songKey} from './owned';
import {moveLinks} from './links.svelte';

export type Wanted={title:string,artist:string,duration:number};
export type Offer={id:string,title:string,artist:string,duration:number};
export const outside=(q:string)=>engine&&/^\s*(https?:\/\/)?(open\.spotify\.com|(www\.)?deezer\.com|music\.apple\.com)\//i.test(q);

export const words=(s:string)=>s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().match(/[\p{L}\p{N}]+/gu)??[];
// Said more often than in the wanted title, these mean another version.
const other=/\b(live|cover|remix|karaoke|slowed|sped|nightcore|8d|instrumental|reaction|tutorial|loop|hour|hours|mashup)\b/gi;
export const versions=(s:string)=>s.match(other)?.length??0;
/** The offer that is most likely the wanted song, if any is. */
export function best<T extends Offer>(want:Wanted,offers:T[],least=2.5){
 // "Song (feat. Someone) - 2011 Remaster" is known on YouTube as "Song".
 const name=words(want.title.replace(/\s*[([].*?[)\]]/g,'').replace(/\s+-\s.*$/,'')||want.title),by=words(want.artist.split(/,|&/)[0]);
 let pick:T|undefined,most=0;
 offers.forEach((o,i)=>{
  const said=new Set([...words(o.title),...words(o.artist)]),share=(list:string[])=>list.length?list.filter(w=>said.has(w)).length/list.length:0;
  const off=want.duration&&o.duration?Math.abs(want.duration-o.duration):15;
  if(share(name)<.6||off>90)return;
  const score=3*share(name)+3*share(by)+(off<=3?3:off<=8?2:off<=20?1:0)-(versions(o.title)>versions(want.title)?4:0)-i*.12;
  if(score>most){most=score;pick=o}
 });
 return most>=least?pick:undefined;
}

// A song from another service comes with only its name. It is saved like that, at once, and its video is
// looked for when it is about to play: YouTube refuses a connection that asks for hundreds in a row.
const waiting='find:';
export const unfound=(t:Track)=>t.locator.startsWith(waiting);
async function find(want:Wanted){
 const query=`${want.artist} ${want.title}`.trim();let o:Offer|undefined;
 try{
  // YouTube Music has the song itself, so there its name, artist and length have to fit. Many are only videos.
  const songs=await search(query,true);o=best(want,songs,6.5);
  if(!o){const all=await search(query,false);if(!all.length)throw Error('YouTube found nothing');o=best(want,[...all,...songs])}
 }catch{o=best(want,(await invoke<{videos:Offer[]}>('youtube',{query,playlist:false})).videos)}
 return o;
}
/** What a song is really called. A video is often "Artist - Song", uploaded by someone else. */
export function wanted({title,artist,album,duration}:Pick<Track,'title'|'artist'|'album'|'duration'>):Wanted{
 const parts=album==='YouTube'&&/^(.+?)\s+[-\u2013]\s+(.+)$/.exec(title);
 return parts?{title:parts[2],artist:parts[1],duration}:{title,artist:artist.replace(/ - Topic$/,''),duration};
}
/** Other uploads of this song, the likeliest first. */
export async function others(t:Track){
 const want=wanted(t),query=`${want.artist} ${want.title}`.trim();
 const got=await Promise.allSettled([search(query,true),search(query,false)]);
 if(got.every(g=>g.status==='rejected'))throw Error('YouTube could not be reached.');
 let left=got.flatMap(g=>g.status==='fulfilled'?g.value:[]).filter((o,i,all)=>o.id!==t.locator&&all.findIndex(x=>x.id===o.id)===i);
 const out:Offer[]=[];
 for(let o=best(want,left,5);o&&out.length<4;o=best(want,left,5)){const {id}=o;out.push(o);left=left.filter(x=>x.id!==id)}
 return out;
}
const looking=new Map<number,Promise<Offer|undefined>>();
/** Gives a song its video and keeps it. False when YouTube does not have the song. */
export async function locate(t:Track){
 if(!unfound(t))return true;
 let job=looking.get(t.id);
 if(!job){
  const {id,locator,title,artist,duration}=t;
  job=find({title,artist,duration}).then(async o=>{
   // Another row may have this video already; then the search is repeated next time.
   if(o){
    await db.execute("UPDATE OR IGNORE tracks SET locator=?,duration=?,art=CASE art WHEN '' THEN ? ELSE art END WHERE id=?",[o.id,o.duration||duration,video(o.id).art,id]);
    for(const table of ['edits','banners'])await db.execute(`UPDATE OR IGNORE ${table} SET locator=? WHERE source='youtube' AND locator=?`,[o.id,locator]);
    await moveLinks({source:'youtube',locator},{source:'youtube',locator:o.id});
   }
   return o;
  }).finally(()=>looking.delete(id));
  looking.set(id,job);
 }
 const o=await job;if(!o)return false;
 t.locator=o.id;t.duration=o.duration||t.duration;t.art||=video(o.id).art;return true;
}

export type Loaded={title:string,cover?:string,songs:(Wanted&{id?:string,album?:string,cover?:string})[]};
/** Saves a list as a playlist, in its order. Songs that were matched before are used again. */
export async function saveList(list:Loaded,step:(done:number,all:number)=>Promise<void>=async()=>{},stopped=()=>false){
 const songs=list.songs.filter(s=>s.title.trim()),all=songs.length;let playlist=0,done=0;
 // A song you already have as a file is used instead of being looked for.
 const files=await ownFiles();
 while(done<all&&!stopped()){
  playlist||=await create(list.title||'Imported playlist',list.cover||'');
  for(const s of songs.slice(done,done+50)){
   const own=files.get(songKey(s.title,s.artist));if(own){await addTo(playlist,own.id);continue}
   const artist=s.artist||'YouTube',known=s.id?undefined:await one<{id:number}>("SELECT id FROM tracks WHERE source='youtube' AND title=? AND artist=? AND abs(duration-?)<=4",[s.title,artist,s.duration]);
   if(known&&s.cover)await db.execute("UPDATE tracks SET art=? WHERE id=? AND art=''",[s.cover,known.id]);
   const track=video(s.id||`${waiting}${artist} - ${s.title} ${s.duration}`,s.title,artist,s.duration||0);
   await addTo(playlist,known?.id??(await put(s.id?track:{...track,art:s.cover||'',album:s.album||track.album})).id);
  }
  done=Math.min(done+50,all);await step(done,all);
 }
 return {playlist,done};
}
export const importList=(link:string)=>invoke<Loaded&{cut:boolean}>('import_list',{link});
/** The videos for a list's songs, in its order, without saving anything. */
export async function findSongs(songs:Wanted[]){
 const found:ReturnType<typeof video>[]=[];
 for(let from=0;from<songs.length;from+=4){
  const got=await Promise.allSettled(songs.slice(from,from+4).map(async want=>{const o=await find(want);return o&&video(o.id,want.title,want.artist||o.artist,o.duration||want.duration)}));
  found.push(...got.flatMap(g=>g.status==='fulfilled'&&g.value?[g.value]:[]));
 }
 return found;
}
