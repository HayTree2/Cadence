// Works out who a song is by from its title, for Wrapped.
const clean=(s:string)=>s.replace(/\s*[([][^)\]]*(official|video|audio|lyric|visuali[sz]er|remaster|\bhd\b|\b4k\b|\bmv\b)[^)\]]*[)\]]/gi,'').replace(/\s+/g,' ').trim();
const channel=(s:string)=>s.replace(/\s*-\s*topic$/i,'').replace(/\s*vevo$/i,'').replace(/\s+official$/i,'').trim();
// A name made only of symbols, such as "$$$", is kept as it is so it does not vanish.
export const plain=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')||s.toLowerCase().trim();
const lead=(s:string)=>s.replace(/\s+(ft\.?|feat\.?)\s.*$/i,'').trim();
const escape=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
export type Names=Map<string,string>; // plain form -> the name as written

// Artists Cadence can be sure of: the tags on your files, and YouTube's "- Topic" channels.
export function artists(local:string[],uploaders:string[],titles:string[]=[]){
 const names:Names=new Map();
 const add=(name:string)=>{const key=plain(name);if(key.length>1&&!/^(unknown|variousartists)/.test(key))names.set(key,name.trim())};
 for(const a of local){add(a);for(const one of a.split(/\s*(?:[;,&/]|\bfeat\.?|\bft\.?)\s*/i))add(one)}
 for(const u of uploaders)if(/-\s*topic$|vevo$/i.test(u))add(channel(u));
 // "Whisper - Evanescence" and "Hello - Evanescence": the side they share is the artist.
 const sides=new Map<string,{name:string,others:Set<string>}>();
 for(const title of titles){
  const parts=clean(title).split(/\s+[-–—|]\s+/);if(parts.length!==2)continue;
  parts.forEach((side,i)=>{const name=lead(side),key=plain(name),entry=sides.get(key)??{name,others:new Set<string>()};entry.others.add(plain(parts[1-i]));sides.set(key,entry)});
 }
 for(const {name,others} of sides.values())if(others.size>1)add(name);
 return names;
}
// Files often list everyone in one tag, as "Artist One/Artist Two". Each is an artist of their own.
// Commas and "&" are left alone, since they belong to names such as "Earth, Wind & Fire".
export function each(artist:string){
 const parts=artist.split(/\s*[/;\u0000]\s*/).map(p=>p.trim()).filter(Boolean);
 // Only very short pieces means the slash is part of the name, as in "AC/DC".
 return parts.length>1&&!parts.every(p=>p.length<=2)?parts:[artist.trim()];
}
// Who a song belongs to, and who is featured. A file lists the main artist first. Edit details writes
// "Main / Main feat. Others", where every name before "feat." and split by a spaced slash is a main artist.
export function billing(artist:string){
 const [head,...tail]=artist.split(/\s+(?:feat\.?|ft\.?|featuring)\s+/i),collab=/\s\/\s/.test(head),names=each(head);
 const main=collab?names:names.slice(0,1);
 return {main,features:[...(collab?[]:names.slice(1)),...tail].join(', ')};
}
export function billed(main:string,features:string){
 const names=each(main).filter(Boolean),mine=new Set(names.map(plain));
 const others=features.split(/\s*[,;]\s*/).filter(f=>f&&!mine.has(plain(f)));
 // A name such as "Tyler, The Creator" survives: it is split at its comma and joined with one again.
 return names.join(' / ')+(others.length?` feat. ${others.join(', ')}`:'');
}
// The artist named in the title wins, on either side of the dash. With none named it is the uploader.
export function credit(title:string,uploader:string,known:Names=new Map()){
 const by=channel(uploader),parts=clean(title).split(/\s+[-–—|]\s+/);
 const find=(side:string)=>known.get(plain(lead(side)))??side.split(/\s*(?:[,&]|\bx\b|\bfeat\.?|\bft\.?)\s*/i).map(n=>known.get(plain(n))).find(Boolean);
 if(parts.length<2){
  // No dash: look for a name Cadence knows anywhere in the title, longest first.
  const text=parts[0]||title;
  for(const name of [...known.values()].filter(n=>n.length>3).sort((a,b)=>b.length-a.length)){
   const at=new RegExp(`(^|[^\\p{L}\\p{N}])(?:by\\s+)?${escape(name)}(?![\\p{L}\\p{N}])`,'iu');
   if(!at.test(text))continue;
   const song=text.replace(at,'$1').replace(/\s+/g,' ').replace(/^[\s:,]+|[\s:,]+$/g,'');
   if(song)return {song,artist:name};
  }
  return {song:text,artist:by};
 }
 const first=parts[0],rest=parts.slice(1).join(' - '),last=parts[parts.length-1];
 if(find(first))return {song:rest,artist:find(first)!};
 if(find(last))return {song:parts.slice(0,-1).join(' - '),artist:find(last)!};
 // Neither is known: "Artist - Song", unless the channel shares the second name.
 if(parts.length===2&&plain(rest)===plain(by))return {song:first,artist:by};
 return {song:rest,artist:lead(first)};
}
