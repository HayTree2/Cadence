// Listening history for Wrapped and the Home page's weekly favourites. It stays in this device's library database. Only the names of a few artists leave it, for the Home page's picks (shelves.ts).
import {db,query,art,type Track} from './library';
import {credit,billing,artists as knownArtists,plain} from './credit';
import type {Playback} from './playback.svelte';
import {tempo} from './sound.svelte';

// A test build (VITE_WRAPPED_TEST=1) counts every day and shows Wrapped straight away.
export const testing=!!import.meta.env.VITE_WRAPPED_TEST;
// Counted: January 1 to December 5. Shown: December 6 to 31. The first year is 2027.
export function range(now=new Date()){
 const year=now.getFullYear();
 return testing?{year,from:0,to:8.64e15}:{year,from:new Date(year,0,1).getTime(),to:new Date(year,11,6).getTime()};
}
export function available(now=new Date()){return testing||(now.getFullYear()>=2027&&now.getMonth()===11&&now.getDate()>=6)}

export async function prepare(){
 // Created here, not as a numbered migration, so an older Cadence can still open the same library.
 await db.execute('CREATE TABLE IF NOT EXISTS plays(id INTEGER PRIMARY KEY,at INTEGER NOT NULL,source TEXT NOT NULL,locator TEXT NOT NULL,title TEXT NOT NULL,artist TEXT NOT NULL,album TEXT NOT NULL,art TEXT NOT NULL,seconds REAL NOT NULL)');
}

// Watches the player once a second. Only time the song actually moved is counted, so
// pausing, loading, ads and skipping ahead add nothing.
export function record(player:Playback){
 let key='',track:Track|undefined,row=0,seconds=0,saved=0,position=0,clock=Date.now(),started=0;
 let work=Promise.resolve();
 function save(){
  if(!track||seconds===saved)return;
  saved=seconds;
  const t={...track},total=seconds,at=started,play=row;
  work=work.then(async()=>{
   if(play)await db.execute('UPDATE plays SET seconds=?,title=?,artist=? WHERE id=?',[total,t.title,t.artist,play]);
   else{
    const id=(await db.execute('INSERT INTO plays(at,source,locator,title,artist,album,art,seconds) VALUES(?,?,?,?,?,?,?,?)',[at,t.source,t.locator,t.title,t.artist,t.album,t.art.startsWith('data:')?'':art(t),total])).lastInsertId!;
    if(started===at)row=id;
   }
  }).catch(e=>console.warn('[wrapped] could not save listening time',e));
 }
 function tick(){
  const now=Date.now(),passed=(now-clock)/1000;clock=now;
  const t=player.current,next=t?`${t.source}:${t.locator}`:'',at=player.position,moved=at-position;position=at;
  // A new song, or the same one starting over, is a new play.
  if(next!==key||(at<3&&moved<-10)){save();key=next;track=t;row=0;seconds=saved=0;started=now;return}
  track=t;
  // Time spent listening, whatever the speed.
  const heard=moved/tempo();
  // Every day is kept for the weekly favourites; Wrapped picks out its own dates when it is made.
  if(!player.playing||heard<=0||heard>passed+1.5)return;
  if(!seconds)started=now;
  seconds+=Math.min(heard,passed+.5);
  if(seconds-saved>=10)save();
 }
 const timer=window.setInterval(tick,1000);
 addEventListener('pagehide',save);
 return {flush:()=>{save();return work},stop(){clearInterval(timer);removeEventListener('pagehide',save);save()}};
}

type Row={source:string,locator:string,title:string,artist:string,album:string,art:string,seconds:number,length:number|null,myTitle:string|null,myArtist:string|null,myAlbum:string|null,myArt:string|null};
export type Entry={name:string,detail:string,art:string,plays:number,seconds:number};
export type Summary={year:number,minutes:number,songs:Entry[],artists:Entry[],albums:Entry[]};

export async function summary(window?:{from:number,to:number}):Promise<Summary>{
 const {year,...wrapped}=range(),{from,to}=window??wrapped;
 const rows=await query<Row>('SELECT p.source,p.locator,p.title,p.artist,p.album,p.art,p.seconds,t.duration length,e.title myTitle,e.artist myArtist,e.album myAlbum,e.art myArt FROM plays p LEFT JOIN tracks t ON t.source=p.source AND t.locator=p.locator LEFT JOIN edits e ON e.source=p.source AND e.locator=p.locator WHERE p.at>=? AND p.at<? ORDER BY p.at',[from,to]);
 const untagged=await query<{title:string}>("SELECT title FROM tracks WHERE source!='youtube' AND artist='Unknown artist'");
 const files=await query<{artist:string}>("SELECT DISTINCT artist FROM tracks WHERE source!='youtube'");
 const known=knownArtists([...files.map(f=>f.artist),...rows.filter(r=>r.source!=='youtube').map(r=>r.artist)],rows.filter(r=>r.source==='youtube').map(r=>r.artist),
  // Untagged songs and video titles: a name shared by several of them is an artist.
  [...untagged.map(f=>f.title),...rows.filter(r=>r.source==='youtube').map(r=>r.title)]);
 const songs=new Map<string,Entry>(),artists=new Map<string,Entry>(),albums=new Map<string,Entry>();
 let total=0;
 function add(map:Map<string,Entry>,id:string,name:string,detail:string,picture:string,played:number,seconds:number){
  const e=map.get(id)??{name,detail,art:picture,plays:0,seconds:0};
  e.plays+=played;e.seconds+=seconds;e.art||=picture;map.set(id,e);
 }
 for(const r of rows){
  total+=r.seconds;
  // A file with no artist tag but named "Artist - Song" is read the same way as a video title.
  const named=r.source==='youtube'||(/^unknown artist$/i.test(r.artist)&&/^\D.*\s[-–—]\s/.test(r.title));
  const read=named?credit(r.title,r.source==='youtube'?r.artist:'',known):{song:r.title,artist:r.artist};
  // Your own edits come first.
  const song=r.myTitle??read.song,artist=r.myArtist??read.artist,album=r.myAlbum??(r.source==='youtube'?'':r.album),picture=r.myArt??r.art;
  // A play is 30 seconds, or half of a song shorter than a minute.
  const played=r.seconds>=Math.min(30,(r.length||60)/2)?1:0;
  const credited=artist&&!/^unknown artist$/i.test(artist),people=credited?billing(artist).main:[],shown=credited?artist:'';
  add(songs,plain(artist)+'/'+plain(song),song,shown,picture,played,r.seconds);
  // Only main artists are counted: the first name in a file, or everyone you set as main for a collab. Features are not.
  for(const one of new Map(people.map(p=>[plain(p),p])).values())add(artists,plain(one),one,'',picture,played,r.seconds);
  if(album&&!/^unknown album$/i.test(album))add(albums,plain(album)+'/'+plain(people.join('')||artist),album,people.join(', '),picture,played,r.seconds);
 }
 const top=(map:Map<string,Entry>,by:'plays'|'seconds')=>[...map.values()].sort((a,b)=>b[by]-a[by]||b.seconds-a.seconds).slice(0,5);
 return {year,minutes:Math.floor(total/60),songs:top(songs,'plays').filter(e=>e.plays),artists:top(artists,'seconds'),albums:top(albums,'seconds')};
}
