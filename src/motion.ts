// Movement that needs script. It shares its feel with --ease and --spring in style.css.
import {tick} from 'svelte';
import {quintOut} from 'svelte/easing';
import type {TransitionConfig} from 'svelte/transition';

/** True when the system asks for less motion. */
export const calm=()=>matchMedia('(prefers-reduced-motion:reduce)').matches;

/** Fades something in or out, with a small move or scale. */
export function pop(_:Element,{x=0,y=0,scale=1,ms=260}={}):TransitionConfig{
 return {duration:calm()?0:ms,easing:quintOut,css:(t,u)=>`opacity:${t};translate:${x*u}px ${y*u}px;scale:${1-(1-scale)*u}`};
}
/** Unrolls a menu downward. Its rows never move, so none slides under a mouse that is holding still. */
export function unroll(_:Element,{ms=240}={}):TransitionConfig{
 return {duration:calm()?0:ms,easing:quintOut,css:(t,u)=>`opacity:${t};clip-path:inset(-60px -300px ${u*70}% -300px)`};
}
/** Brings a sheet up from the bottom edge, and back down. */
export function rise(_:Element,{ms=360}={}):TransitionConfig{return {duration:calm()?0:ms,easing:quintOut,css:(_t,u)=>`translate:0 ${u*100}%`}}
/** Keeps an element in the page while CSS, or whatever covers it, finishes. */
export function hold(_:Element,{ms=180}={}):TransitionConfig{return {duration:calm()?0:ms}}

/** Grows a picture out of a smaller one elsewhere on the page, and back into it. */
export function grow(node:Element,{from,ms=420}:{from:string,ms?:number}){
 // Measured a moment later, once the rest of the page has settled.
 return ():TransitionConfig=>{
  const a=document.querySelector(from)?.getBoundingClientRect(),b=node.getBoundingClientRect();
  if(!a?.width||!b.width)return pop(node,{scale:.9,ms});
  const x=a.left+a.width/2-b.left-b.width/2,y=a.top+a.height/2-b.top-b.height/2,small=a.width/b.width;
  return {duration:calm()?0:ms,easing:quintOut,css:(t,u)=>`translate:${x*u}px ${y*u}px;scale:${small+(1-small)*t}`};
 };
}
/** Brings elements that are already on the page in again, one after another. */
export function enter(nodes:Iterable<Element>,{x=0,y=10,step=40}={}){
 if(calm())return;
 let delay=0;
 for(const node of nodes){node.animate([{opacity:0,translate:`${x}px ${y}px`},{}],{duration:320,delay,easing:'cubic-bezier(.22,1,.36,1)',fill:'backwards'});delay+=step}
}
/** Slides the highlight behind a chosen row over from the row chosen before it. */
export function slideFrom(before:Element|null|undefined,now:Element|null){
 const a=before?.getBoundingClientRect(),b=now?.getBoundingClientRect();
 if(!now||!a?.height||!b?.height||a.top===b.top||calm())return;
 now.animate([{translate:`0 ${a.top-b.top}px`,scale:`1 ${a.height/b.height}`},{}],{duration:360,easing:'cubic-bezier(.22,1,.36,1)',pseudoElement:'::before'});
}
/** Cross-fades the whole window around a change of theme or accent. */
export function crossfade(change:()=>void){
 if(calm()||!document.startViewTransition)change();
 else document.startViewTransition(()=>{change();return tick()});
}
