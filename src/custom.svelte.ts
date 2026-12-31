// The listener's own fonts and CSS themes.
import {getSetting,setting} from './library';
import {look,saveLook} from './look.svelte';

// ---- fonts ----
/** What a font file that was opened is called in CSS. The file is kept in the library database. */
export const opened='Cadence opened font';
export const own=$state({name:''});
let face:FontFace|undefined;
async function load(file:string){
 const bytes=Uint8Array.from(atob(file),c=>c.charCodeAt(0));
 // A variable font has every weight in one file, and the browser has to be told.
 // shortcut: not seen inside .woff2, which packs its names; bold is then drawn by the browser.
 const varies=new TextDecoder('latin1').decode(bytes.subarray(0,1024)).includes('fvar');
 const next=new FontFace(opened,bytes,varies?{weight:'1 1000',stretch:'25% 151%'}:{});
 await next.load().catch(()=>{throw Error('That file is not a font Cadence can read.')});
 if(face)document.fonts.delete(face);
 document.fonts.add(face=next);
}
export async function openFont(file:File){
 if(file.size>2e7)throw Error('That font is larger than 20 MB.');
 const data=await new Promise<string>((done,fail)=>{const r=new FileReader();r.onload=()=>done(String(r.result).split(',')[1]??'');r.onerror=()=>fail(r.error);r.readAsDataURL(file)});
 await load(data);
 own.name=file.name.replace(/\.\w+$/,'');
 await setting('font-file',data);await setting('font-name',own.name);
 look.font=opened;saveLook();
}
export async function useFont(name:string){
 if(name===opened&&!face)await load(await getSetting('font-file')||'');
 look.font=name;saveLook();
}
type Installed={queryLocalFonts?:()=>Promise<{family:string}[]>};
export const canList='queryLocalFonts' in window;
export async function installedFonts(){
 const all=await (window as Installed).queryLocalFonts!();
 return [...new Set(all.map(f=>f.family))].sort((a,b)=>a.localeCompare(b));
}

// ---- themes ----
/** `on` is the chosen theme. `off` stops it without letting go of it, so that a broken one can be repaired. */
export const themes=$state<{list:{name:string,css:string}[],on:number,off:boolean}>({list:[],on:-1,off:false});
const starter=`/* It shows while you type, and wins over Cadence's own styles. */

/* Colours, used everywhere. */
:root {
  --accent: #7b9cff !important; /* Play, sliders, the playing song */
  --frame: #0b0e17; /* sidebar and bottom bar */
  --stage: #111624; /* the page */
  --well: #1a2133;  /* buttons and fields */
  --high: #252e47;  /* menus and pressed buttons */
  --text: #f3f5ff;
  --soft: #b8c1dc;  /* quieter text */
}

/* Every button. */
button {
  border-radius: 6px;
}

/* The Play buttons. */
.primary, .controls .play {
  background: linear-gradient(120deg, #7b9cff, #c08bff);
}

/* More to change: aside (sidebar), header (top bar), main (page), footer (bottom bar),
   .song (a row), .cover, .icon, .chip, .tonal, dialog, input[type=range] */
`;
const sheet=document.createElement('style');
export const paint=()=>{sheet.textContent=themes.off?'':themes.list[themes.on]?.css??''};
let timer=0;
export function saveThemes(){clearTimeout(timer);timer=window.setTimeout(()=>void setting('themes',JSON.stringify(themes)),300)}
export function useTheme(at:number){themes.on=at;themes.off=false;saveThemes()}
export function stopTheme(off:boolean){themes.off=off;saveThemes()}
export function addTheme(name='My theme',css=starter){
 let free=name;for(let i=2;themes.list.some(t=>t.name===free);i++)free=`${name} ${i}`;
 themes.list.push({name:free,css});useTheme(themes.list.length-1);
}
export async function openTheme(file:File){
 if(file.size>2e6)throw Error('That file is larger than 2 MB.');
 addTheme(file.name.replace(/\.css$/i,''),await file.text());
}
export function dropTheme(){themes.list.splice(themes.on,1);useTheme(-1)}

export async function loadCustom(){
 document.head.append(sheet);
 // Works whatever a theme has hidden, also the switch that does the same.
 addEventListener('keydown',e=>{if(e.ctrlKey&&e.shiftKey&&e.code==='KeyX'){e.preventDefault();stopTheme(!themes.off)}},true);
 try{Object.assign(themes,JSON.parse(await getSetting('themes')||'{}'))}catch{}
 own.name=await getSetting('font-name')||'';
 if(look.font===opened)await useFont(opened).catch(()=>{look.font=''});
}
