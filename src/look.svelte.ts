import { getSetting, setting } from './library';

export const accents=['#e06c75','#c2f970','#7b9cff','#a98bfa','#55b6f5','#5fd3a0','#e9a864','#ee8fb6','#55c8c4','#c9c9c9'];
export const effects=['None','Blossoms','Fireflies','Stars'] as const;
const defaults={image:'',darken:35,blur:0,sideOpacity:100,sideBlur:0,barOpacity:100,headOpacity:55,scheme:'dark' as 'dark'|'light',accent:accents[0],effect:'None' as typeof effects[number],strength:60};
export const look=$state({...defaults});
// The background is a picture from this PC, kept in the library database. Nothing else is accepted.
export function imageURL(value:string){return /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(value)?value:''}
// Shrunk to screen size on the way in, so a large photo does not sit in memory.
export async function shrink(file:File,limit:number){
 const bitmap=await createImageBitmap(file).catch(()=>{throw Error('That file is not a picture Cadence can read.')});
 const scale=Math.min(1,limit/Math.max(bitmap.width,bitmap.height));
 const canvas=document.createElement('canvas');canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);
 canvas.getContext('2d')!.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
 return canvas.toDataURL('image/jpeg',.85);
}
export async function uploadImage(file:File){await saveImage(await shrink(file,1920))}
export async function saveImage(value:string){look.image=value;await setting('background',value)}
export function applyLook(){
 const root=document.documentElement;
 root.dataset.scheme=look.scheme;
 root.toggleAttribute('data-image',!!imageURL(look.image));
 root.style.setProperty('--accent',look.accent);
 root.style.setProperty('--side-alpha',`${look.sideOpacity}%`);
 root.style.setProperty('--side-blur',`${look.sideBlur}px`);
 root.style.setProperty('--bar-alpha',`${look.barOpacity}%`);
 root.style.setProperty('--head-alpha',`${Math.max(20,look.headOpacity)}%`);
}
export async function loadLook(){
 try{Object.assign(look,JSON.parse(await getSetting('appearance')||'{}'))}catch{}
 look.image=await getSetting('background')||'';
}
let timer=0;
export function saveLook(){clearTimeout(timer);const value=JSON.stringify({...look,image:undefined});timer=window.setTimeout(()=>void setting('appearance',value),250)}
export function resetLook(){Object.assign(look,defaults);void saveImage('');saveLook()}
