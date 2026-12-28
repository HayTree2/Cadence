<script lang="ts">
 import { X,Moon,Sun,Upload } from '@lucide/svelte';
 import { look,accents,effects,imageURL,saveLook,resetLook,uploadImage,saveImage } from './look.svelte';
 let {close}:{close:()=>void}=$props();
 let picker:HTMLInputElement,problem=$state('');
 async function pick(){const file=picker.files?.[0];picker.value='';if(!file)return;problem='';try{await uploadImage(file)}catch(e){problem=e instanceof Error?e.message:String(e)}}
 type Key='darken'|'blur'|'sideOpacity'|'sideBlur'|'barOpacity'|'strength'|'snowAmount';
</script>
{#snippet slider(key:Key,title:string,help:string,min:number,max:number,unit:string,off=false)}
 <label class={['setrow',{off}]}><span><strong>{title}</strong><small>{help}</small></span>
  <span class="control"><input type="range" aria-label={title} {min} {max} disabled={off} value={look[key]} style:--fill={`${(look[key]-min)/(max-min)*100}%`} oninput={e=>{look[key]=e.currentTarget.valueAsNumber;saveLook()}}/><output>{look[key]}{unit}</output></span>
 </label>
{/snippet}
{#snippet toggle(key:'snow'|'barSnow',title:string,help:string)}
 <label class="setrow"><span><strong>{title}</strong><small>{help}</small></span>
  <input type="checkbox" class="switch" aria-label={title} checked={look[key]} onchange={e=>{look[key]=e.currentTarget.checked;saveLook()}}/>
 </label>
{/snippet}
<section class="appearance" aria-label="Appearance">
 <h2>Appearance<button class="icon" title="Close appearance" onclick={close}><X size={21}/></button></h2>
 <div class="card">
  <div class="setrow stack"><span><strong>Background image</strong><small>Upload a picture from your PC.</small></span>
   <span class="control">{#if imageURL(look.image)}<img class="preview" src={look.image} alt="Current background"/>{/if}<button class="pill" onclick={()=>picker.click()}><Upload size={15}/>{imageURL(look.image)?'Change':'Upload'}</button><button class="pill" disabled={!look.image} onclick={()=>{problem='';void saveImage('')}}>None</button></span>
   <input type="file" accept="image/*" hidden aria-label="Background image" bind:this={picker} onchange={pick}/>
   {#if problem}<small class="warn">{problem}</small>{/if}
  </div>
  {@render slider('darken','Shade background','Darkens the picture in dark mode and washes it out in light mode.',0,90,'%',!imageURL(look.image))}
  {@render slider('blur','Blur background','Softens the picture without blurring text.',0,30,'px',!imageURL(look.image))}
  {@render slider('sideOpacity','Side panel opacity','Lets the background through the sidebar.',20,100,'%')}
  {@render slider('sideBlur','Side panel blur','Softens what is behind the sidebar.',0,30,'px')}
  {@render slider('barOpacity','Player bar opacity','Controls the playback bar surface.',20,100,'%')}
 </div>
 <h3>Colors</h3>
 <div class="card">
  <div class="setrow"><span><strong>Color scheme</strong><small>Dark or light surfaces.</small></span>
   <span class="segment">{#each ['dark','light'] as const as s}<button class={{here:look.scheme===s}} aria-pressed={look.scheme===s} onclick={()=>{look.scheme=s;saveLook()}}>{#if s==='dark'}<Moon size={15}/>Dark{:else}<Sun size={15}/>Light{/if}</button>{/each}</span>
  </div>
  <div class="setrow stack"><span><strong>Accent color</strong><small>Used for selection, focus and playback.</small></span>
   <span class="swatches">{#each accents as color}<button aria-label={`Accent ${color}`} aria-pressed={look.accent===color} class={{here:look.accent===color}} style:background={color} onclick={()=>{look.accent=color;saveLook()}}></button>{/each}</span>
  </div>
 </div>
 <h3>Effects</h3>
 <div class="card">
  <label class="setrow"><span><strong>Moving background</strong><small>Pauses while the window is minimized.</small></span>
   <select aria-label="Moving background" value={look.effect} onchange={e=>{look.effect=e.currentTarget.value as typeof look.effect;saveLook()}}>{#each effects as name}<option>{name}</option>{/each}</select>
  </label>
  {@render slider('strength','Strength','How many particles move and how visible they are.',0,100,'%',look.effect==='None')}
  {@render toggle('snow','Snow','A separate layer of slow snowfall.')}
  {@render slider('snowAmount','Amount','Snowfall density.',0,100,'%',!look.snow&&!look.barSnow)}
  {@render toggle('barSnow','Snow on player bar','A few flakes drift inside the playback bar.')}
 </div>
 <button class="pill reset" onclick={resetLook}>Reset to default</button>
</section>
