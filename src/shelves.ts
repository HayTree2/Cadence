// What the Home page offers: songs played lately, Deezer's chart, and songs like the ones you like.
// For the last one, the names of a few of your artists are sent to Deezer. Nothing else is.
import {getSetting,query,setting,type Track} from './library';
import {wanted,words} from './importer';
import {deezerChart,deezerLike,type Song} from './streaming';
import {video} from './youtube';

export type Shelf=Omit<Track,'id'|'liked'>;
type Row=Pick<Track,'source'|'locator'|'title'|'artist'|'album'|'art'>;
const first=(artist:string)=>artist.split(/,|;|\s&\s|\sfeat\.?\s|\sft\.?\s/i)[0].trim();
const key=(s:{title:string,artist:string})=>(words(s.title.replace(/[([].*?[)\]]/g,'')).join('')||words(s.title).join(''))+'/'+words(first(s.artist)).join('');
const shelf=(s:Song):Shelf=>({...video(`find:${s.artist} - ${s.title} ${s.duration}`,s.title,s.artist,s.duration),album:s.album||'Deezer',art:s.cover||''});

/** The last songs that were played, each once. A file that has left the library is left out. */
export async function recent(most=6):Promise<Shelf[]>{
 // With max(), SQLite takes the other columns from the row of the latest play.
 const rows=await query<Row&{duration:number|null}>("SELECT p.source,p.locator,coalesce(t.title,p.title) title,coalesce(t.artist,p.artist) artist,coalesce(t.album,p.album) album,coalesce(t.art,p.art) art,t.duration FROM (SELECT source,locator,title,artist,album,art,max(at) at FROM plays GROUP BY source,locator) p LEFT JOIN tracks t ON t.source=p.source AND t.locator=p.locator WHERE t.id IS NOT NULL OR p.source='youtube' ORDER BY p.at DESC LIMIT 40");
 const seen=new Set<string>();
 return rows.filter(r=>{const k=key(wanted({...r,duration:0}));return !seen.has(k)&&!!seen.add(k)}).slice(0,most).map(r=>({...r,duration:r.duration??0}));
}

type Kept={made:string,songs:Shelf[],from?:string[]};
/** Asks again once `made` is another one. Without a connection the last answer stays. */
async function kept(name:string,made:string,ask:()=>Promise<Omit<Kept,'made'>>):Promise<Kept>{
 let old:Kept|undefined;
 try{old=JSON.parse(await getSetting(name)||'null')??undefined}catch{}
 if(old?.made===made&&old.songs.length)return old;
 try{
  const now={made,...await ask()};
  if(now.songs.length||!old)await setting(name,JSON.stringify(now));
  return now.songs.length?now:old??now;
 }catch(e){if(old)return old;throw e}
}
const day=()=>new Date().toDateString();
export const chart=()=>kept('home-chart',day(),async()=>({songs:(await deezerChart()).map(shelf)}));

/** Your artists, most loved first. A like counts as much as three plays. */
async function favourites(){
 const rows=await query<Row&{weight:number}>("SELECT source,locator,title,artist,album,art,3 weight FROM tracks WHERE liked=1 UNION ALL SELECT source,locator,title,artist,album,art,1 FROM plays WHERE seconds>=30 AND at>?",[Date.now()-90*864e5]);
 const all=new Map<string,{name:string,weight:number}>();
 for(const row of rows){
  const name=wanted({...row,duration:0}).artist,id=words(name).join('');
  if(!id||/^(unknown ?artist|youtube|various ?artists)$/i.test(name))continue;
  const one=all.get(id)??{name,weight:0};one.weight+=row.weight;all.set(id,one);
 }
 return [...all.values()].sort((a,b)=>b.weight-a.weight).map(a=>a.name);
}
/** Your two favourite artists and two others, which change daily and with every `turn`, lead to songs you do not have yet. */
export const picks=(turn=0)=>kept('home-picks',`${day()} ${turn}`,async()=>{
 const names=await favourites(),rest=names.slice(2,14),at=(Math.floor(Date.now()/864e5)+turn)*2;
 const seeds=[...new Set([...names.slice(0,2),...[0,1].flatMap(i=>rest.length?[rest[(at+i)%rest.length]]:[])])];
 if(!seeds.length)return {songs:[]};
 const asked=await Promise.allSettled(seeds.map(async name=>({name,songs:await deezerLike(name,first(name))})));
 const answers=asked.flatMap(a=>a.status==='fulfilled'&&a.value.songs.length?[a.value]:[]);
 if(!answers.length&&asked.some(a=>a.status==='rejected'))throw Error('Deezer did not answer');
 const have=new Set((await query<{title:string,artist:string,album:string}>('SELECT title,artist,album FROM tracks UNION SELECT title,artist,album FROM plays')).map(r=>key(wanted({...r,duration:0})))),by=new Map<string,number>(),songs:Shelf[]=[];
 // In turns, so that every artist you like has a say.
 for(let i=0;i<25;i++)for(const {songs:list} of answers){
  const s=list[i];if(!s||songs.length>=18)continue;
  const k=key(s),who=words(first(s.artist)).join(''),times=by.get(who)??0;
  if(have.has(k)||times>1)continue;
  have.add(k);by.set(who,times+1);songs.push(shelf(s));
 }
 return {songs,from:answers.map(a=>a.name)};
});
