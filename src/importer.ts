// Playlists from Spotify, Apple Music and Deezer. Only the names come from there; every song is then
// looked for on YouTube.
import {invoke} from '@tauri-apps/api/core';
import {engine} from './library';
import {video} from './youtube';

export type Wanted={title:string,artist:string,duration:number};
export type Offer={id:string,title:string,artist:string,duration:number};
type List={title:string,songs:Wanted[],cut:boolean};
type Song=ReturnType<typeof video>;
export const outside=(q:string)=>engine&&/^\s*(https?:\/\/)?(open\.spotify\.com|(www\.)?deezer\.com|music\.apple\.com)\//i.test(q);

export const words=(s:string)=>s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().match(/[\p{L}\p{N}]+/gu)??[];
// Said more often than in the wanted title, these mean another version.
const other=/\b(live|cover|remix|karaoke|slowed|sped|nightcore|8d|instrumental|reaction|tutorial|loop|hour|hours|mashup)\b/gi,versions=(s:string)=>s.match(other)?.length??0;
/** The offer that is most likely the wanted song, if any is. */
export function best<T extends Offer>(want:Wanted,offers:T[]){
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
 return most>=2.5?pick:undefined;
}

/** Hands over the songs in their order, a few at a time, so what is found is kept if the rest is not. */
export async function importList(link:string,{step,stopped}:{step:(title:string,songs:Song[],done:number,all:number)=>Promise<void>,stopped:()=>boolean}){
 const {title,songs,cut}=await invoke<List>('import_list',{link});
 let found=0,done=0;
 await step(title,[],0,songs.length);
 for(let from=0;from<songs.length&&!stopped();from+=4){
  const part=songs.slice(from,from+4);
  const got=await Promise.allSettled(part.map(async want=>{
   const {videos}=await invoke<{videos:Offer[]}>('youtube',{query:`${want.artist} ${want.title}`.trim(),playlist:false});
   const o=best(want,videos);return o&&video(o.id,want.title,want.artist||o.artist,o.duration||want.duration);
  }));
  // When nothing at all can be looked up there is no point in trying the rest.
  const failed=got.find(g=>g.status==='rejected');if(!from&&failed&&got.every(g=>g.status==='rejected'))throw failed.reason;
  const kept=got.flatMap(g=>g.status==='fulfilled'&&g.value?[g.value]:[]);
  found+=kept.length;done+=part.length;await step(title,kept,done,songs.length);
 }
 return {title,found,missed:done-found,cut};
}
