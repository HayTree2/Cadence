<script module lang="ts">
 // Only the one in front plays, and a new one carries on from the same moment.
 let front=$state.raw<symbol[]>([]),reached={file:'',at:0};
</script>
<script lang="ts">
 import {untrack} from 'svelte';
 import {convertFileSrc} from '@tauri-apps/api/core';
 import {calm} from './motion';
 import {isVideo} from './media.svelte';
 let {file,fit='cover',still=false}:{file:string,fit?:string,/** A small preview, which leaves the playing to the real one. */still?:boolean}=$props();
 const me=Symbol();
 let video=$state<HTMLVideoElement>(),hidden=$state(document.hidden);
 $effect(()=>{if(still)return;untrack(()=>front=[...front,me]);return ()=>{front=front.filter(x=>x!==me)}});
 $effect(()=>{
  const v=video;if(!v)return;
  if(!hidden&&!calm()&&front.at(-1)===me)void v.play().catch(()=>{});else v.pause();
 });
</script>
<svelte:document onvisibilitychange={()=>hidden=document.hidden}/>
{#if isVideo(file)}
 <video bind:this={video} src={convertFileSrc(file)} style:object-fit={fit} muted loop playsinline preload="auto" aria-hidden="true" tabindex="-1"
  onloadedmetadata={e=>{if(reached.file===file)e.currentTarget.currentTime=reached.at}} ontimeupdate={e=>reached={file,at:e.currentTarget.currentTime}}></video>
{:else}<img src={convertFileSrc(file)} style:object-fit={fit} alt=""/>{/if}
<style>
 video,img{position:absolute;inset:0;width:100%;height:100%;border-radius:0;pointer-events:none}
</style>
