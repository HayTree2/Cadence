import {invoke,isTauri} from '@tauri-apps/api/core';
import {getSetting,setting} from './library';
import {setWebAudioGains} from './webaudio';

export const bands=['60','230','910','3.6k','14k'];
export const presets:[string,number[]][]=[
 ['Flat',[0,0,0,0,0]],['Bass boost',[7,2,0,0,0]],['Treble boost',[0,0,0,4,7]],['Vocal',[-3,0,4,3,-1]],
 ['Rock',[5,2,-2,2,4]],['Pop',[-1,2,4,2,-1]],['Soft',[2,1,0,-2,-4]],
];
export const equalizer=$state({gains:[0,0,0,0,0]});
const apply=()=>{
 setWebAudioGains(equalizer.gains);
 return isTauri()?invoke('equalizer',{gains:equalizer.gains}):Promise.resolve();
};
export async function loadEqualizer(){
 try{const saved=JSON.parse(await getSetting('equalizer')||'[]');if(saved.length===5)equalizer.gains=saved.map(Number)}catch{}
 await apply();
}
export async function setGains(gains:number[]){
 equalizer.gains=[...gains];await apply();await setting('equalizer',JSON.stringify(equalizer.gains));
}
