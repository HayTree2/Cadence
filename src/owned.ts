// Recognising a song you already have as a file, however its featured artists are written.
import {query,type Track} from './library';
import {plain} from './credit';

export function songKey(title:string,artist:string){
 const name=title.replace(/[([](feat|ft|with)\b[^)\]]*[)\]]/i,'').replace(/\s(feat|ft)\.?\s.*$/i,'').trim();
 const lead=artist.split(/,|;|\s&\s|\sfeat\.?\s|\sft\.?\s/i)[0].trim();
 return name&&lead?plain(name)+'|'+plain(lead):'';
}
export async function ownFiles(){
 const files=new Map<string,Track>();
 for(const t of await query<Track>("SELECT * FROM tracks WHERE source='local'")){const key=songKey(t.title,t.artist);if(key&&!files.has(key))files.set(key,t)}
 return files;
}
