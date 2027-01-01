// Where else a song can be found: its page on every platform that has it, without anything that tracks.
import {SvelteMap} from 'svelte/reactivity';
import {db,query,type Track} from './library';
import type {ProviderId} from './streaming';

export type Platform='youtube'|ProviderId;
export type Links=Partial<Record<Platform,string>>;
/** `all`: every platform that was searched has the song. */
export type Places={links:Links,all?:boolean};
export const names:Record<Platform,string>={youtube:'YouTube',ytmusic:'YouTube Music',spotify:'Spotify',soundcloud:'SoundCloud',apple:'Apple Music',deezer:'Deezer'};
export const platforms=Object.keys(names) as Platform[];
export const marks:Record<Platform,string>={
 youtube:`<svg viewBox="0 0 24 24" aria-hidden="true"><rect y="3.4" width="24" height="17.2" rx="5" fill="#FF0033"/><path d="M9.7 8.4v7.2l6.2-3.6z" fill="#fff"/></svg>`,
 ytmusic:`<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#FF0033"/><circle cx="12" cy="12" r="7.3" fill="none" stroke="#fff" stroke-width="1.8"/><path d="M10 8.9v6.2l5.4-3.1z" fill="#fff"/></svg>`,
 spotify:`<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#1DB954"/><g fill="none" stroke="#fff" stroke-linecap="round"><path d="M6.1 9.3c3.8-1.15 8.1-.8 11.7 1.05" stroke-width="2.1"/><path d="M6.7 12.6c3.2-.9 6.8-.6 9.7.95" stroke-width="1.75"/><path d="M7.2 15.6c2.6-.65 5.2-.4 7.4.85" stroke-width="1.4"/></g></svg>`,
 soundcloud:`<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6" fill="#FF5500"/><path d="M13 16h3.9a2.5 2.5 0 0 0 .45-4.95 3.9 3.9 0 0 0-7.2-1.25" fill="none" stroke="#fff" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M5.2 13.1v2.9M7.3 11.6v4.4M9.4 10.6v5.4" stroke="#fff" stroke-width="1.65" stroke-linecap="round"/></svg>`,
 apple:`<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="cadence-apple" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FA57C1"/><stop offset="1" stop-color="#FF2D55"/></linearGradient></defs><rect width="24" height="24" rx="6" fill="url(#cadence-apple)"/><g transform="translate(4.6 4.4) scale(.6)" fill="#fff"><path d="M9 18V5l12-2v13" fill="none" stroke="#fff" stroke-width="2.6" stroke-linejoin="round"/><path d="M9 5l12-2v4L9 9z"/><circle cx="6.6" cy="18" r="3.4"/><circle cx="18.6" cy="16" r="3.4"/></g></svg>`,
 deezer:`<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="cadence-deezer" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF5FA2"/><stop offset="1" stop-color="#8B2BFF"/></linearGradient></defs><rect width="24" height="24" rx="6" fill="url(#cadence-deezer)"/><g fill="#fff"><rect x="4" y="10.5" width="2.2" height="7.5" rx="1.1"/><rect x="7.4" y="7.6" width="2.2" height="10.4" rx="1.1"/><rect x="10.8" y="5" width="2.2" height="13" rx="1.1"/><rect x="14.2" y="8.4" width="2.2" height="9.6" rx="1.1"/><rect x="17.6" y="11.2" width="2.2" height="6.8" rx="1.1"/></g></svg>`,
};

/** An address with only what leads to the song: v, list and Apple's i. The rest says who shared it. */
export function clean(address:string){
 const url=new URL(address),kept=new URLSearchParams();
 for(const name of ['v','list','i']){const value=url.searchParams.get(name);if(value)kept.set(name,value)}
 const q=String(kept);return url.origin+url.pathname+(q&&'?'+q);
}

type Song=Pick<Track,'source'|'locator'>;
const known=new SvelteMap<string,Places>(),key=(t:Song)=>`${t.source}:${t.locator}`;
export function places(t:Song):Places{
 const own=t.source==='youtube'&&/^[\w-]{11}$/.test(t.locator)?{youtube:'https://www.youtube.com/watch?v='+t.locator}:{},found=known.get(key(t));
 return {links:{...own,...found?.links},all:found?.all};
}
export async function prepareLinks(){
 await db.execute('CREATE TABLE IF NOT EXISTS links(source TEXT NOT NULL,locator TEXT NOT NULL,places TEXT NOT NULL,PRIMARY KEY(source,locator))');
 for(const r of await query<Song&{places:string}>('SELECT * FROM links'))known.set(key(r),JSON.parse(r.places));
}
/** Remembers where a song is. A search result is only written down once it is in the library. */
export function found(t:Song,more:Places){
 const before=known.get(key(t));
 known.set(key(t),{links:{...before?.links,...more.links},all:more.all??before?.all});
}
export async function keepLinks(t:Song){
 const now=known.get(key(t));
 if(now)await db.execute('INSERT OR REPLACE INTO links VALUES(?,?,?)',[t.source,t.locator,JSON.stringify(now)]);
}
/** The song got its video, and with it another name in the library. */
export async function moveLinks(from:Song,to:Song){
 const now=known.get(key(from));if(!now)return;
 found(to,now);
 if((await db.execute('DELETE FROM links WHERE source=? AND locator=?',[from.source,from.locator])).rowsAffected)await keepLinks(to);
}
