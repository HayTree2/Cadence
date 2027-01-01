import {invoke,isTauri} from '@tauri-apps/api/core';
import {engine,getSetting,setting} from './library';
import {setWebAudioGains} from './webaudio';

export const bands=['60','230','910','3.6k','14k'];
export const presets:[string,number[]][]=[
 ['Flat',[0,0,0,0,0]],['Bass boost',[7,2,0,0,0]],['Treble boost',[0,0,0,4,7]],['Vocal',[-3,0,4,3,-1]],
 ['Rock',[5,2,-2,2,4]],['Pop',[-1,2,4,2,-1]],['Soft',[2,1,0,-2,-4]],
];
export const equalizer=$state({gains:[0,0,0,0,0]});
// The last setting made by hand. Picking a preset does not touch it, so it can be had back.
export const custom=$state<{gains:number[]|null}>({gains:null});
// Speed keeps the pitch; tape moves both, as a tape or record would. Pitch is in semitones, bass in dB.
export type Effects={speed:number,tape:number,pitch:number,reverb:number,bass:number};
const plain:Effects={speed:1,tape:1,pitch:0,reverb:0,bass:0};
export const effectPresets:[string,Effects][]=[
 ['Default',plain],['Speed up (original pitch)',{...plain,speed:1.25}],['Speed up (tape pitch)',{...plain,tape:1.25}],
 ['Slowed + reverb',{...plain,tape:.85,reverb:45}],['Nightcore',{...plain,tape:1.25,pitch:1,bass:3}],['Bass boost',{...plain,bass:9}],
];
export const effects=$state<Effects>({...plain});
// An audiobook has its own speed, on top of the effects, and only while it is the one playing.
export const reading=$state({rate:1});
const pitched=()=>Math.min(2,effects.speed*reading.rate);
/** Seconds of the song that pass in one second. */
export const tempo=()=>pitched()*effects.tape;
export const altered=()=>(Object.keys(plain) as (keyof Effects)[]).some(k=>effects[k]!==plain[k]);
// Windows uses a live Opus target; other platforms use a stream ceiling (kbps).
export const quality=$state({limit:364});
// Seconds the end of a song goes on under the next one, and whether all songs play equally loud.
export const mixing=$state({fade:0,even:false});
const apply=async()=>{
 setWebAudioGains(equalizer.gains.map((g,i)=>i?g:g+effects.bass));
 if(!isTauri())return;
 await invoke('equalizer',{gains:equalizer.gains});await invoke('effects',{...effects,speed:pitched(),reverb:effects.reverb/100});
};
export async function loadEqualizer(){
 try{const saved=JSON.parse(await getSetting('equalizer')||'[]');if(saved.length===5)equalizer.gains=saved.map(Number)}catch{}
 try{const saved=JSON.parse(await getSetting('equalizer-custom')||'null');if(saved?.length===5)custom.gains=saved.map(Number)}catch{}
 // A setting made before Custom existed matches no preset; keep it as the custom one.
 if(!custom.gains&&!presets.some(([,g])=>g.join()===equalizer.gains.join()))custom.gains=[...equalizer.gains];
 try{const saved=JSON.parse(await getSetting('effects')||'{}');for(const k in plain)if(Number.isFinite(saved[k]))effects[k as keyof Effects]=saved[k]}catch{}
 quality.limit=Number(await getSetting('quality'))||364;if(isTauri())await invoke('audio_quality',{limit:quality.limit});
 mixing.fade=Math.min(12,Number(await getSetting('fade'))||0);mixing.even=await getSetting('even')==='on';if(engine)await invoke('even_loudness',{on:mixing.even});
 await apply();
}
export async function setGains(gains:number[]){
 equalizer.gains=[...gains];await apply();await setting('equalizer',JSON.stringify(equalizer.gains));
}
export async function setCustom(gains:number[]){
 custom.gains=[...gains];await setGains(gains);await setting('equalizer-custom',JSON.stringify(custom.gains));
}
export async function setEffects(next:Partial<Effects>){
 Object.assign(effects,next);await apply();await setting('effects',JSON.stringify(effects));
}
export async function setReading(rate:number){if(reading.rate!==rate){reading.rate=rate;await apply()}}
export async function setFade(seconds:number){mixing.fade=seconds;await setting('fade',String(seconds))}
export async function setEven(on:boolean){mixing.even=on;await invoke('even_loudness',{on});await setting('even',on?'on':'off')}
// A slider sends many values a second; the newest one is used twice a second.
let later:Promise<void>|undefined;
export function setQuality(limit:number){
 quality.limit=limit;
 return later??=new Promise(done=>setTimeout(done,500)).then(async()=>{
  later=undefined;const newest=quality.limit;
  if(isTauri())await invoke('audio_quality',{limit:newest});await setting('quality',String(newest));
 });
}
