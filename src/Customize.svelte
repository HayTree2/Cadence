<script lang="ts">
 // Your own photo, name and background for one song.
 import {onMount} from 'svelte';
 import {convertFileSrc} from '@tauri-apps/api/core';
 import {Clapperboard,ImagePlus,ImageOff,Music2,X} from '@lucide/svelte';
 import {hold} from './motion';
 import {art,largeArt,type Track} from './library';
 import {banner,choose,drop,dropCover,setBanner} from './media.svelte';
 import {edited,resetEdits,saveEdits} from './edits';
 import Cropper from './Cropper.svelte';
 import Moving from './Moving.svelte';
 let {track,keep,done,fail}:{track:Track,/** Puts a search result in the library. */keep:(t:Track)=>Promise<Track>,done:(changed:boolean)=>void,fail:(e:unknown)=>void}=$props();
 // svelte-ignore state_referenced_locally
 const first=banner(track);
 // svelte-ignore state_referenced_locally
 let title=$state(track.title),artist=$state(track.artist),photo=$state(''),back=$state(first),cropping=$state.raw<File>(),busy=$state(false),before=$state.raw<Track[]>([]);
 let box:HTMLDialogElement,changed=false,saved=false;
 // Files that were chosen here. What is not used in the end goes again.
 const fresh=new Set<string>();
 onMount(()=>{edited([track]).then(list=>before=list).catch(fail);box.showModal()});
 async function pick(job:()=>Promise<void>){if(busy)return;busy=true;try{await job()}catch(e){fail(e)}finally{busy=false}}
 const pickPhoto=()=>pick(async()=>{
  const file=await choose(`Photo for ${track.title}`,true,false);if(!file)return;
  fresh.add(file);const url=convertFileSrc(file),blob=await (await fetch(url)).blob();
  // A picture that moves is kept whole, and so is a drawing. Anything else is framed to a square first.
  if(await moves(blob)||!await createImageBitmap(blob).then(b=>(b.close(),true),()=>false))photo=url;
  else cropping=new File([blob],'photo',{type:blob.type});
 });
 async function moves(blob:Blob){
  const Decoder=(window as unknown as {ImageDecoder?:new(o:{data:ArrayBuffer,type:string})=>{tracks:{ready:Promise<void>,selectedTrack:{animated:boolean}|null},close():void}}).ImageDecoder;
  if(!Decoder||!blob.type)return blob.type==='image/gif';
  try{const d=new Decoder({data:await blob.arrayBuffer(),type:blob.type});await d.tracks.ready;const moving=!!d.tracks.selectedTrack?.animated;d.close();return moving}catch{return false}
 }
 const pickBack=()=>pick(async()=>{const file=await choose(`Background for ${track.title}`,true);if(file){fresh.add(file);back=file}});
 const save=()=>pick(async()=>{
  const old=track.art,name=title.trim(),by=artist.trim();
  const patch={title:name&&name!==track.title?name:undefined,artist:by&&by!==track.artist?by:undefined,art:photo||undefined};
  if(back!==first||Object.values(patch).some(Boolean)){
   const kept=await keep(track);changed=true;
   if(Object.values(patch).some(Boolean))await saveEdits([kept],patch);
   if(back!==first)await setBanner(kept,back);
  }
  saved=true;if(photo)await dropCover(old);box.close();
 });
 const undo=()=>pick(async()=>{const old=track.art;await resetEdits([track]);if(first)await setBanner(track,'');changed=true;await dropCover(old);box.close()});
 function closed(){
  for(const file of fresh)if(!saved||file!==back&&convertFileSrc(file)!==photo)void drop(file);
  done(changed);
 }
</script>
<dialog class="customize" bind:this={box} aria-label="Customize" onclose={closed} out:hold>
 <form onsubmit={e=>{e.preventDefault();void save()}}>
  <h2>Customize<button class="icon" title="Close" type="button" onclick={()=>box.close()}><X size={20}/></button></h2>
  <div class="stage">
   {#if back}{#key back}<Moving file={back} still/>{/key}<i></i>{/if}
   <button type="button" class="cover" title="Choose photo" onclick={pickPhoto}>{#if photo||art(track)}<img src={photo||largeArt(track)} alt="" onerror={e=>{const i=e.currentTarget as HTMLImageElement;if(!photo&&i.src!==art(track))i.src=art(track)}}/>{:else}<Music2 size={32}/>{/if}</button>
   <span class={{over:!!back}}><strong class="cut">{title||track.title}</strong><small class="cut">{artist||track.artist}</small></span>
  </div>
  <div class="choices">
   <button type="button" class="chip" disabled={busy} onclick={pickPhoto}><ImagePlus size={16}/>Choose photo</button>
   <button type="button" class="chip" disabled={busy} onclick={pickBack}><Clapperboard size={16}/>{back?'Change background':'Choose background'}</button>
   {#if back}<button type="button" class="chip" disabled={busy} onclick={()=>back=''}><ImageOff size={16}/>Remove background</button>{/if}
  </div>
  <p>The background can be a picture or a video. It shows behind this song on its own screen.</p>
  <label>Name<input bind:value={title} maxlength="200" required/></label>
  <label>Artist<input bind:value={artist} maxlength="200" required/></label>
  <div class="dialogbuttons">
   {#if before.length||first}<button type="button" class="chip" disabled={busy} onclick={undo}>Back to original</button>{/if}
   <button type="button" class="chip" onclick={()=>box.close()}>Cancel</button>
   <button class="primary" disabled={busy}>Save</button>
  </div>
 </form>
</dialog>
{#if cropping}<Cropper file={cropping} {fail} done={cover=>{cropping=undefined;if(cover)photo=cover}}/>{/if}
<style>
 .customize{width:min(460px,calc(100vw - 32px))}
 .stage{position:relative;display:flex;align-items:flex-end;gap:16px;height:184px;padding:16px;border-radius:var(--r-l);overflow:hidden;background:var(--stage)}
 .stage>*{z-index:1}
 .stage i{position:absolute;inset:0;z-index:0;background:linear-gradient(transparent 20%,rgb(0 0 0 / .72))}
 .stage :global(:is(video,img)){z-index:0}
 .cover{flex:none;position:relative;width:112px;height:112px;padding:0;border-radius:var(--r-m);overflow:hidden;background:var(--high);color:var(--muted)}
 .cover img{width:100%;height:100%;object-fit:cover}
 .stage span{display:grid;min-width:0;padding-bottom:4px}
 .stage strong{font-size:18px}
 .stage small{color:var(--soft)}
 .stage .over,.stage .over small{color:#f8f6f7}
 .choices{display:flex;flex-wrap:wrap;gap:8px}
</style>
