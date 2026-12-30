<script lang="ts">
 import { X,Upload,Check,Palette,Image as Picture,Sparkles,RotateCcw,Ban,Flower2,Bug,Star } from '@lucide/svelte';
 import { look,accents,effects,imageURL,saveLook,resetLook,uploadImage,saveImage } from './look.svelte';
 let {close}:{close:()=>void}=$props();
 let picker:HTMLInputElement,problem=$state('');
 async function pick(){const file=picker.files?.[0];picker.value='';if(!file)return;problem='';try{await uploadImage(file)}catch(e){problem=e instanceof Error?e.message:String(e)}}
 type Key='darken'|'blur'|'sideOpacity'|'sideBlur'|'headOpacity'|'strength';
 const tabs=[{name:'Theme',icon:Palette},{name:'Background',icon:Picture},{name:'Effects',icon:Sparkles}];
 let tab=$state('Theme');
 let picture=$derived(imageURL(look.image));
</script>
{#snippet slider(key:Key,title:string,help:string,min:number,max:number,unit:string,off=false)}
 <label class={['dial',{off}]} title={help}><span><strong>{title}</strong><output>{look[key]}{unit}</output></span>
  <input type="range" aria-label={title} {min} {max} disabled={off} value={look[key]} style:--fill={`${(look[key]-min)/(max-min)*100}%`} oninput={e=>{look[key]=e.currentTarget.valueAsNumber;saveLook()}}/>
  <small>{help}</small>
 </label>
{/snippet}
<section class="studio" aria-label="Appearance">
 <div class="top"><h2>Appearance</h2><button class="icon" title="Close appearance" onclick={close}><X size={20}/></button></div>
 <!-- A small copy of the app that changes as the settings do. -->
 <div class="mini" aria-hidden="true">
  {#if picture}<i class="wall" style:background-image={`url("${look.image}")`} style:filter={`blur(${look.blur/4}px) brightness(${look.scheme==='light'?100:100-look.darken}%)`}></i>{/if}
  <i class="side" style:--a={`${look.sideOpacity}%`} style:backdrop-filter={`blur(${look.sideBlur/3}px)`}><b></b><b></b><b></b></i>
  <i class="head" style:--a={`${look.headOpacity}%`}><b></b></i>
  <i class="rows"><b></b><b class="lit"></b><b></b></i>
  <i class="bar" style:--a={`${look.sideOpacity}%`} style:backdrop-filter={`blur(${look.sideBlur/3}px)`}><em></em><b></b></i>
 </div>
 <nav>{#each tabs as t (t.name)}<button class={{here:tab===t.name}} aria-pressed={tab===t.name} onclick={()=>tab=t.name}><t.icon size={15}/>{t.name}</button>{/each}</nav>
 <div class="body">
  {#if tab==='Theme'}
   <div class="themes">{#each ['dark','light'] as const as s (s)}<button class={[s,{here:look.scheme===s}]} aria-pressed={look.scheme===s} onclick={()=>{look.scheme=s;saveLook()}}><span class="sheet"><i></i><i></i><i></i></span>{s==='dark'?'Dark':'Light'}</button>{/each}</div>
   <h3>Accent colour</h3>
   <div class="dots">{#each accents as color (color)}<button aria-label={`Accent ${color}`} aria-pressed={look.accent===color} style:background={color} onclick={()=>{look.accent=color;saveLook()}}>{#if look.accent===color}<Check size={18} strokeWidth={3}/>{/if}</button>{/each}</div>
  {:else if tab==='Background'}
   <div class="upload">
    <button class="choose" onclick={()=>picker.click()}><Upload size={17}/>{picture?'Change picture':'Upload a picture'}</button>
    {#if look.image}<button class="clear" onclick={()=>{problem='';void saveImage('')}}>Remove</button>{/if}
   </div>
   {#if problem}<small class="warn">{problem}</small>{/if}
   {@render slider('darken','Shade','Darkens the picture in dark mode.',0,90,'%',!picture||look.scheme==='light')}
   {@render slider('blur','Picture blur','Softens the picture without blurring text.',0,30,'px',!picture)}
   <h3>Bars</h3>
   {@render slider('sideOpacity','Side and bottom opacity','Lets the background through both.',20,100,'%')}
   {@render slider('sideBlur','Side and bottom blur','Softens what is behind both.',0,30,'px')}
   {@render slider('headOpacity','Playlist bar opacity','The bar on top of playlists and YouTube search.',20,100,'%')}
  {:else}
   <div class="tiles">{#each effects as name (name)}<button class={{here:look.effect===name}} aria-pressed={look.effect===name} onclick={()=>{look.effect=name;saveLook()}}>{#if name==='None'}<Ban size={22}/>{:else if name==='Blossoms'}<Flower2 size={22}/>{:else if name==='Fireflies'}<Bug size={22}/>{:else}<Star size={22}/>{/if}{name}</button>{/each}</div>
   {@render slider('strength','Strength','How many particles move and how visible they are.',0,100,'%',look.effect==='None')}
   <small class="hint">Moving backgrounds pause while the window is minimized.</small>
  {/if}
 </div>
 <input type="file" accept="image/*" hidden aria-label="Background image" bind:this={picker} onchange={pick}/>
 <button class="reset" onclick={resetLook}><RotateCcw size={14}/>Reset to default</button>
</section>
<style>
 .studio{position:fixed;top:calc(var(--title) + 8px);right:8px;bottom:calc(var(--player) + 8px);width:min(400px,calc(100vw - 16px));z-index:15;display:flex;flex-direction:column;gap:14px;padding:16px;border-radius:22px;background:var(--bg);border:1px solid color-mix(in srgb,var(--accent) 35%,var(--line));box-shadow:0 18px 50px #0008;overflow-y:auto}
 .studio>*{flex:none}
 .top{display:flex;justify-content:space-between;align-items:center}
 h2{font-size:20px;margin:0}
 h3{margin:6px 0 0;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--dim)}
 i{font-style:normal;display:block;position:absolute}
 b,em{display:block;border-radius:9px}
 .mini{position:relative;height:150px;border-radius:14px;overflow:hidden;background:var(--panel);border:1px solid var(--line)}
 .wall{inset:-6px;background-size:cover;background-position:center}
 .side,.bar,.head{background:color-mix(in srgb,var(--panel) var(--a),transparent)}
 .side{left:0;top:0;bottom:34px;width:64px;padding:14px 10px;display:flex;flex-direction:column;gap:9px}
 .side b,.head b,.rows b{height:6px;background:color-mix(in srgb,var(--text) 55%,transparent)}
 .side b:first-child{background:var(--accent)}
 .head{left:76px;right:12px;top:12px;height:28px;border-radius:9px;padding:11px 10px}
 .head b{width:40%;background:var(--accent)}
 .rows{left:76px;right:12px;top:48px;display:flex;flex-direction:column;gap:5px}
 .rows b{height:17px;background:color-mix(in srgb,var(--panel) 70%,transparent)}
 .rows b.lit{background:color-mix(in srgb,var(--accent) 45%,var(--panel))}
 .bar{left:0;right:0;bottom:0;height:34px;display:flex;align-items:center;justify-content:center;gap:12px}
 .bar em{width:14px;height:14px;border-radius:50%;background:var(--accent)}
 .bar b{width:40%;height:4px;background:var(--accent)}
 nav{display:grid;grid-template-columns:repeat(3,1fr);gap:4px;padding:4px;border-radius:999px;background:var(--panel)}
 nav button,.themes button,.tiles button,.choose,.clear,.reset{justify-content:center;gap:7px}
 nav button{padding:8px 0;border-radius:999px;font-size:13px;font-weight:600}
 nav button.here{background:var(--accent);color:#111;text-shadow:none}
 .body{display:flex;flex-direction:column;gap:12px}
 .themes{display:grid;grid-template-columns:1fr 1fr;gap:10px}
 .themes button{flex-direction:column;padding:10px;border-radius:14px;border:2px solid var(--line);font-size:13px;font-weight:600}
 .themes button.here,.tiles button.here{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 14%,transparent)}
 .sheet{display:grid;gap:5px;width:100%;padding:10px;border-radius:9px}
 .sheet i{position:static;height:7px;border-radius:4px}
 .dark .sheet{background:#17181b}.dark .sheet i{background:#4a4d53}
 .light .sheet{background:#f4f4f5}.light .sheet i{background:#c4c6cc}
 .sheet i:first-child{width:55%;background:var(--accent)!important}
 .dots{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;justify-items:center}
 .dots button{width:44px;height:44px;border-radius:14px;justify-content:center;color:#111}
 .dots button[aria-pressed=true]{outline:2px solid var(--text);outline-offset:3px}
 .upload{display:flex;gap:8px}
 .choose{flex:1;padding:14px;border-radius:14px;border:2px dashed color-mix(in srgb,var(--accent) 60%,transparent);font-weight:600}
 .clear{padding:0 14px;border-radius:14px;border:1px solid var(--line)}
 .dial{display:grid;gap:6px;padding:11px 14px;border-radius:14px;background:var(--panel)}
 .dial>span{display:flex;justify-content:space-between;gap:10px}
 .dial strong{font-size:13px}
 .dial output{font-size:12px;font-weight:700;color:var(--accent)}
 .dial input{width:100%}
 .dial small,.hint,.warn{font-size:11.5px;color:var(--dim);line-height:1.4}
 .dial.off{opacity:.45}
 .tiles{display:grid;grid-template-columns:1fr 1fr;gap:10px}
 .tiles button{flex-direction:column;padding:18px 0;border-radius:14px;border:2px solid var(--line);font-size:13px;font-weight:600}
 .reset{margin-top:auto;align-self:center;font-size:12px;color:var(--dim)}
</style>
