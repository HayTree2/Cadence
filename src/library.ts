import Database from '@tauri-apps/plugin-sql';
import {convertFileSrc,isTauri} from '@tauri-apps/api/core';
import {SvelteSet} from 'svelte/reactivity';
export const desktop=isTauri();
// The Windows engine (native/) can do more than the one the other systems use; see native/src/bridge.js.
export const engine='cadenceEngine' in window;
// Android picks folders and files through the system Storage Access Framework and
// mirrors them into app storage; see src-tauri/android/YtdlPlugin.kt.
export const android=desktop&&/Android/i.test(navigator.userAgent);
export type Source='local'|'youtube'|'sample';
export type Track={id:number,source:Source,locator:string,title:string,artist:string,album:string,duration:number,art:string,liked:number,year?:number};
export type Playlist={id:number,name:string,cover:string};
export type Filter={page:string,text:string,source:string,sort:string,found?:number[]};
// Covers that would not load, offline or blocked, show the note instead until the connection is back.
export const broken=new SvelteSet<string>();
addEventListener('online',()=>broken.clear());
// A picture of your own: inside the library, or a file Cadence keeps. Its address is of no use to anyone else.
export const mine=(picture:string)=>/^(data:|https?:\/\/asset\.localhost\/)/.test(picture);
export function art(t:Track){return broken.has(t.art)?'':t.art && t.source==='local' && desktop && !mine(t.art) ? convertFileSrc(t.art): t.art}
// The scanner saves a large copy of each local cover next to the small one.
export function largeArt(t:Track){return t.art && t.source==='local' && desktop && !mine(t.art) ? convertFileSrc(t.art.replace(/\.jpg$/,'-full.jpg')): t.art}
// Like YouTube: 4:05, and from an hour up 3:00:05.
export function time(s:number){s=Math.max(0,Math.floor(s||0));const two=(n:number)=>String(n).padStart(2,'0'),h=Math.floor(s/3600),m=Math.floor(s%3600/60);return h?`${h}:${two(m)}:${two(s%60)}`:`${m}:${two(s%60)}`}
export let db:Pick<Database,'select'|'execute'>;
export async function query<T>(sql:string,args:unknown[]=[]){return db.select<T[]>(sql,args)}
export async function one<T>(sql:string,args:unknown[]=[]){return (await query<T>(sql,args))[0]}
export async function setting(key:string,value:string){return db.execute('INSERT OR REPLACE INTO settings VALUES(?,?)',[key,value])}
export async function getSetting(key:string){return (await one<{value:string}>('SELECT value FROM settings WHERE key=?',[key]))?.value}
// Search results stay in memory, under negative ids, until they are added to a playlist or liked.
const drafts=new Map<number,Track>();
let draft=0;
export const drafted=(id:number)=>drafts.get(id);
export async function preview(videos:Omit<Track,'id'|'liked'>[]){
 const out:number[]=[];
 for(const v of videos){
  const saved=await one<Track>('SELECT * FROM tracks WHERE locator=? AND source=?',[v.locator,v.source]);
  if(saved){out.push(saved.id);continue}
  const id=[...drafts.values()].find(d=>d.locator===v.locator&&d.source===v.source)?.id??--draft;drafts.set(id,{...v,id,liked:0});out.push(id);
 }
 return out;
}
// Library rows plus unsaved results, joined to a list of ids in that list's order.
export function listed(order:number[]){
 return {from:" FROM json_each(?) q JOIN (SELECT id,source,locator,title,artist,album,duration,art,liked FROM tracks UNION ALL SELECT value->>'id',value->>'source',value->>'locator',value->>'title',value->>'artist',value->>'album',value->>'duration',value->>'art',0 FROM json_each(?)) t ON t.id=q.value",args:[JSON.stringify(order),JSON.stringify([...drafts.values()])] as unknown[]};
}
export async function byId(id:number){const d=drafts.get(id);if(d)return {...d};return one<Track>('SELECT * FROM tracks WHERE id=?',[id])}
export async function create(name:string,cover=''){return (await db.execute('INSERT INTO playlists(name,cover) VALUES(?,?)',[name,cover])).lastInsertId!}
export function addTo(list:number,id:number){return db.execute('INSERT OR IGNORE INTO entries(playlist,track) VALUES(?,?)',[list,id])}
// Songs that are not local files, taken out of a playlist leave the library too, unless something else still holds them:
// a like, another playlist, or a download. `spare` are ids to leave alone, such as the song playing.
export async function forgetUnkept(ids:number[],spare:number[],downloaded:Iterable<string>){
 const rows=await query<{id:number}>("SELECT id FROM tracks WHERE source!='local' AND liked=0 AND id IN (SELECT value FROM json_each(?)) AND id NOT IN (SELECT value FROM json_each(?)) AND source||':'||locator NOT IN (SELECT value FROM json_each(?)) AND id NOT IN (SELECT track FROM entries)",[JSON.stringify(ids),JSON.stringify(spare),JSON.stringify([...downloaded])]);
 const gone=rows.map(r=>r.id);
 if(gone.length)await db.execute('DELETE FROM tracks WHERE id IN (SELECT value FROM json_each(?))',[JSON.stringify(gone)]);
 return gone;
}
export async function put(t:Omit<Track,'id'|'liked'>){
 const {source,locator,title,artist,album,duration,art}=t;
 await db.execute('INSERT INTO tracks(source,locator,title,artist,album,duration,art) VALUES(?,?,?,?,?,?,?) ON CONFLICT(source,locator) DO UPDATE SET title=excluded.title, artist=excluded.artist, album=excluded.album,duration=excluded.duration,art=excluded.art',[source,locator,title,artist,album,duration,art]);
 return one<Track>('SELECT * FROM tracks WHERE locator=? AND source=?',[locator,source]);
}
// Album by album in order of release, each in its numbered order. Albums with no year come after the rest,
// and songs without a number come last in their album, by title.
const byYear=(way:'ASC'|'DESC')=>`min(nullif(year,0)) OVER (PARTITION BY album COLLATE NOCASE) ${way} NULLS LAST,album COLLATE NOCASE,number=0,number,title COLLATE NOCASE`;
export const albumOrder=byYear('ASC');
// Each word has to appear somewhere in the title, artist or album, in any order.
const words=(text:string)=>text.trim().split(/\s+/).filter(Boolean);
const match="instr(lower(title||' '||artist||' '||album),lower(?))>0";
export function selection(f:Filter){
 if(f.page==='youtube'){
  const {from,args}=listed(f.found??[]);const each=words(f.text);
  return {from:from+(each.length?' WHERE '+each.map(()=>match).join(' AND '):''),args:[...args,...each],order:' ORDER BY q.key'};
 }
 const args:unknown[]=[]; const terms=['1'];let from=' FROM tracks t';
 if(Number(f.page)){from+=' JOIN entries e ON e.track=t.id';terms.push('e.playlist=?');args.push(Number(f.page))}
 if(f.page==='liked')terms.push('liked=1');
 if(f.page==='local'||f.source==='local')terms.push("source!='youtube'");
 if(f.source==='youtube')terms.push("source='youtube'");
 for(const word of words(f.text)){terms.push(match);args.push(word)}
 from+=' WHERE '+terms.join(' AND ');
 const order=' ORDER BY '+({Title:'title COLLATE NOCASE',Artist:'artist COLLATE NOCASE','Oldest albums first':albumOrder,'Newest albums first':byYear('DESC'),Duration:'duration', 'Recently added':'t.id DESC'}[f.sort]??(Number(f.page)?'e.position':f.page==='local'?albumOrder:'t.id DESC'));
 return {from,args,order};
}
export async function ids(filter:Filter){const {from,args,order}=selection(filter);const row=await one<{ids:string}>('SELECT json_group_array(id) AS ids FROM (SELECT t.id'+from+order+')',args);return JSON.parse(row.ids) as number[]}
export async function removeSamples(){await db.execute("DELETE FROM tracks WHERE source='sample'");await db.execute("DELETE FROM playlists WHERE cover LIKE './covers/%' AND NOT EXISTS (SELECT 1 FROM entries WHERE playlist=playlists.id)");await setting('samples','removed')}
export async function init(){
 db=desktop?Database.get('sqlite:cadence.db'):await (await import('./web')).browserStore();
 // The demo tracks exist only in the test build (npm run build:demo). The app itself starts empty.
 if(import.meta.env.MODE!=='demo'||await getSetting('samples'))return;
 const demos:[string,string,string,number][]=[['Afterglow','Eden Vale','Parallel Lines',222],['Midnight City Lights','Atlas North','Nightfall',267],['Soft Landing','Luma','Slow Motion',198],['Coastal Drift','Sora Lane','Tidal',245],['Weightless','Arden Echo','Weightless',216],['In Bloom','The Paper Skies','Polaroids',184],['Another Horizon','Atlas North','Nightfall',290],['Velvet Sun','Mira Sol','Heat Waves',251],['Daybreak','Luma','Slow Motion',220],['On the Other Side','Westward','In Transit',208],['Violet Hour','Eden Vale','Parallel Lines',243],['Quiet Streets','Sora Lane','Tidal',186]];
 const tracks:number[]=[];
 for(let i=demos.length-1;i>=0;i--){const [title,artist,album,duration]=demos[i];const t=await put({title,artist,album,duration,source:'sample',art:`./covers/${[0,1,2,3,4,5,1,7,2,9,0,3][i]}.jpg`,locator:`./sessions/${i}.mp3`});tracks.unshift(t.id);if([0,2,5,9].includes(i))await db.execute('UPDATE tracks SET liked=1 WHERE id=?',[t.id])}
 const groups=['Deep Focus','Night Drive','Golden Hour','Sunday Slowdown'];
 for(let i=0;i<groups.length;i++){const list=await create(groups[i],`./covers/mix${i}.jpg`);for(const j of [[0,1,2,3,4,5,6,7,8,9,10,11],[1,6,9,11,4,0],[7,8,3,2,5,0,10],[2,5,11,3,8]][i])await addTo(list,tracks[j]);}
 await setting('samples','present');
}
