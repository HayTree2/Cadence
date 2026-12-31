<script lang="ts">
 import { Clapperboard,X,Upload,Check,Palette,Image as Picture,Wind,RotateCcw,Ban,Flower2,Bug,Star,Brush,Type,Plus } from '@lucide/svelte';
 import { look,accents,effects,imageURL,saveLook,resetLook,uploadImage,saveImage,saveVideo } from './look.svelte';
 import {crossfade,pop} from './motion';
 import {choose,movable} from './media.svelte';
 import Moving from './Moving.svelte';
 import Slider from './Slider.svelte';
 import {engine} from './library';
 import {own,opened,openFont,useFont,canList,installedFonts,themes,addTheme,openTheme,useTheme,stopTheme,saveThemes,dropTheme} from './custom.svelte';
 let {close}:{close:()=>void}=$props();
 let picker:HTMLInputElement,problem=$state('');
 async function pick(){const file=picker.files?.[0];picker.value='';if(!file)return;problem='';try{await uploadImage(file)}catch(e){problem=e instanceof Error?e.message:String(e)}}
  // Runs something that may fail, and says why in the panel.
 async function attempt(job:()=>Promise<unknown>){problem='';try{await job()}catch(e){problem=e instanceof Error?e.message:String(e)}}
 const taken=(use:(file:File)=>Promise<void>)=>(e:Event&{currentTarget:HTMLInputElement})=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)void attempt(()=>use(file))};
 let fontFile:HTMLInputElement,cssFile:HTMLInputElement,installed=$state.raw<string[]>([]),wanted=$state(''),sure=$state(false);
 let fonts=$derived(installed.length?installed.filter(f=>f.toLowerCase().includes(wanted.trim().toLowerCase())):look.font&&look.font!==opened?[look.font]:[]);
 let theme=$derived(themes.list[themes.on]);
 async function film(){problem='';try{const file=await choose('Moving background',false);if(file)await saveVideo(file)}catch(e){problem=e instanceof Error?e.message:String(e)}}
 const fits=[['cover','Fill'],['contain','Whole'],['fill','Stretch']] as const;
 type Key='pageOpacity'|'bannerFade'|'darken'|'blur'|'sideOpacity'|'sideBlur'|'headOpacity'|'strength';
 const tabs=[{name:'Theme',icon:Palette},{name:'Background',icon:Picture},{name:'Effects',icon:Wind},{name:'Custom',icon:Brush}];
 let tab=$state('Theme');
 let picture=$derived(imageURL(look.image)),behind=$derived(!!(look.video||picture));
</script>
{#snippet slider(key:Key,title:string,help:string,min:number,max:number,unit:string,off=false)}
 <label class={['dial',{off}]} title={help}><span><strong>{title}</strong><output>{look[key]}{unit}</output></span>
  <input type="range" aria-label={title} {min} {max} disabled={off} value={look[key]} style:--fill={`${(look[key]-min)/(max-min)*100}%`} oninput={e=>{look[key]=e.currentTarget.valueAsNumber;saveLook()}}/>
  <small>{help}</small>
 </label>
{/snippet}
<section class="studio" aria-label="Appearance" in:pop={{x:32,ms:320}} out:pop={{x:24,ms:180}}>
 <div class="top"><h2>Appearance</h2><button class="icon" title="Close appearance" onclick={close}><X size={20}/></button></div>
 <!-- A small copy of the app that changes as the settings do. -->
 <div class="mini" aria-hidden="true">
  {#if look.video}<i class="wall" style:filter={`blur(${look.blur/4}px) brightness(${look.scheme==='light'?100:100-look.darken}%)`}><Moving file={look.video} still/></i>
  {:else if picture}<i class="wall" style:background-image={`url("${look.image}")`} style:filter={`blur(${look.blur/4}px) brightness(${look.scheme==='light'?100:100-look.darken}%)`}></i>{/if}
  <i class="side" style:--a={`${look.sideOpacity}%`} style:backdrop-filter={`blur(${look.sideBlur/3}px)`}><b class="on"></b><b></b><b></b></i>
  <i class={["page",{clear:behind}]} style:--a={`${look.sideOpacity}%`}><b class="head" style:--h={`${look.headOpacity}%`}></b><b></b><b class="on"></b><b></b></i>
  <i class="bar" style:--a={`${look.sideOpacity}%`} style:backdrop-filter={`blur(${look.sideBlur/3}px)`}><em></em><b></b></i>
 </div>
 <div class="group" role="group" aria-label="Appearance sections">{#each tabs as t (t.name)}<button aria-pressed={tab===t.name} onclick={()=>{tab=t.name;problem=''}}><t.icon size={16}/>{t.name}</button>{/each}</div>
 <div class="body">
  {#if tab==='Theme'}
   <div class="tiles">{#each ['dark','light'] as const as s (s)}<button class={s} aria-pressed={look.scheme===s} onclick={()=>crossfade(()=>{look.scheme=s;saveLook()})}><span class="sheet"><i></i><i></i><i></i></span>{s==='dark'?'Dark':'Light'}</button>{/each}</div>
   <h3>Accent colour</h3>
   <div class="dots">{#each accents as color (color)}<button aria-label={`Accent ${color}`} aria-pressed={!look.follow&&look.accent===color} style:background={color} onclick={()=>crossfade(()=>{look.accent=color;look.follow=false;saveLook()})}>{#if !look.follow&&look.accent===color}<Check size={20}/>{/if}</button>{/each}</div>
   <label class="switch"><span><strong>Follow the cover</strong><small>Takes the accent from the playing song's artwork.</small></span><input type="checkbox" role="switch" checked={look.follow} onchange={e=>{const on=e.currentTarget.checked;crossfade(()=>{look.follow=on;saveLook()})}}/></label>
  {:else if tab==='Background'}
   {#if engine}<label class="dial"><span><strong>Transparency</strong><output>{look.clear}%</output></span>
    <Slider value={look.clear} max={100} step={1} label="Transparency" move={v=>{look.clear=Math.round(v);saveLook()}}/>
    <small>Shows your desktop behind Cadence. At 100% only words, covers and controls are left.</small>
   </label>{/if}
   <div class="upload">
    <button class="chip" onclick={()=>picker.click()}><Upload size={16}/>{picture?'Change picture':'Upload a picture'}</button>
    {#if movable}<button class="chip" onclick={film}><Clapperboard size={16}/>{look.video?'Change video':'Choose a video'}</button>{/if}
    {#if behind}<button class="chip" onclick={()=>{problem='';void (look.video?saveVideo(''):saveImage('')).catch(e=>problem=String(e))}}>Remove</button>{/if}
   </div>
   {#if problem}<small class="warn" role="alert">{problem}</small>{/if}
   {@render slider('darken','Shade','Darkens the background in dark mode.',0,90,'%',!behind||look.scheme==='light')}
   {@render slider('blur','Background blur','Softens the background without blurring text.',0,30,'px',!behind)}
   {@render slider('pageOpacity','Page opacity','Lets the background through the song list.',20,100,'%',!behind)}
   {#if movable}
    <h3>Song screen</h3>
    <small>Right-click any song and choose Add banner to give it its own video or picture there.</small>
    {@render slider('bannerFade','Banner shade','Darkens a banner or video so words stay readable.',0,90,'%')}
    <div class="group" role="group" aria-label="Banner fit">{#each fits as [fit,name] (fit)}<button aria-pressed={look.bannerFit===fit} onclick={()=>{look.bannerFit=fit;saveLook()}}>{name}</button>{/each}</div>
   {/if}
   <h3>Bars</h3>
   {@render slider('sideOpacity','Side and bottom opacity','Lets the background through both.',20,100,'%')}
   {@render slider('sideBlur','Side and bottom blur','Softens what is behind both.',0,30,'px')}
   {@render slider('headOpacity','Playlist bar opacity','The bar over a list once you scroll.',20,100,'%')}
  {:else if tab==='Custom'}
   <h3>Font</h3>
   <div class="upload">
    <button class="chip" onclick={()=>fontFile.click()}><Upload size={16}/>Open a font file</button>
    {#if canList&&!installed.length}<button class="chip" onclick={()=>attempt(async()=>{installed=await installedFonts();if(!installed.length)throw Error('Cadence may not see the fonts on this device.')})}><Type size={16}/>Fonts on this PC</button>{/if}
   </div>
   {#if installed.length}<input class="field" type="search" aria-label="Search fonts" placeholder={`Search ${installed.length} fonts`} bind:value={wanted}/>{/if}
   <div class="fonts">
    {#snippet option(name:string,shown:string)}<button aria-pressed={look.font===name} onclick={()=>attempt(()=>useFont(name))}><span class="cut">{shown}</span><i style:font-family={name?JSON.stringify(name):"'Google Sans Flex Variable'"}>Aa 12</i></button>{/snippet}
    {@render option('','Google Sans Flex')}
    {#if own.name}{@render option(opened,own.name)}{/if}
    {#each fonts as name (name)}{@render option(name,name)}{/each}
   </div>
   <h3>CSS theme</h3>
   <div class="upload">
    <button class="chip" onclick={()=>addTheme()}><Plus size={16}/>New theme</button>
    <button class="chip" onclick={()=>cssFile.click()}><Upload size={16}/>Open a .css file</button>
   </div>
   {#if themes.list.length}<div class="names" role="group" aria-label="CSS themes">{#each [{name:'None'},...themes.list] as t,i (t.name)}<button class="chip" aria-pressed={themes.on===i-1} onclick={()=>{sure=false;useTheme(i-1)}}><span class="cut">{t.name}</span></button>{/each}</div>{/if}
   {#if theme}
    <textarea class="field" aria-label="Theme CSS" spellcheck="false" wrap="off" bind:value={theme.css} oninput={saveThemes}></textarea>
    <label class="switch"><span><strong>Use this theme</strong><small>If it ever hides this panel, press Ctrl + Shift + X to turn it off.</small></span><input type="checkbox" role="switch" checked={!themes.off} onchange={e=>stopTheme(!e.currentTarget.checked)}/></label>
    <button class="textbutton" onclick={()=>{if(sure)dropTheme();sure=!sure}}>{sure?`Really delete ${theme.name}?`:'Delete this theme'}</button>
   {/if}
   {#if problem}<small class="warn" role="alert">{problem}</small>{/if}
  {:else}
   <div class="tiles">{#each effects as name (name)}<button aria-pressed={look.effect===name} onclick={()=>{look.effect=name;saveLook()}}>{#if name==='None'}<Ban size={20}/>{:else if name==='Blossoms'}<Flower2 size={20}/>{:else if name==='Fireflies'}<Bug size={20}/>{:else}<Star size={20}/>{/if}{name}</button>{/each}</div>
   {@render slider('strength','Strength','How many particles move and how visible they are.',0,100,'%',look.effect==='None')}
   <small>Moving backgrounds pause while the window is minimized.</small>
  {/if}
 </div>
 <input type="file" accept="image/*" hidden aria-label="Background image" bind:this={picker} onchange={pick}/>
 <input type="file" accept=".ttf,.otf,.woff,.woff2" hidden aria-label="Font file" bind:this={fontFile} onchange={taken(openFont)}/>
 <input type="file" accept=".css" hidden aria-label="CSS file" bind:this={cssFile} onchange={taken(openTheme)}/>
 <button class="textbutton reset" onclick={()=>crossfade(()=>{resetLook();useTheme(-1)})}><RotateCcw size={16}/>Reset to default</button>
</section>
<style>
 .studio{position:fixed;top:max(var(--title),env(safe-area-inset-top,0px) + 8px);right:8px;bottom:calc(var(--player) + var(--tabs) + 8px);z-index:15;width:min(408px,calc(100vw - 16px));display:flex;flex-direction:column;gap:16px;padding:20px;border-radius:var(--r-xl);background:var(--well);box-shadow:var(--float);overflow-y:auto;transition:opacity .2s var(--ease),transform .25s var(--ease)}
 .studio>*{flex:none}
 .top{display:flex;justify-content:space-between;align-items:center;margin:-4px -8px -4px 0}
 h3{margin-top:8px}
 small{color:var(--soft);line-height:1.45}
 .warn{color:var(--error)}
 i{display:block}
 b,em{display:block;border-radius:4px}
 .mini{position:relative;display:grid;grid-template:minmax(0,1fr) 28px/64px minmax(0,1fr);height:148px;border-radius:var(--r-l);overflow:hidden;isolation:isolate;background:var(--frame)}
 .wall{position:absolute;inset:-6px;z-index:-1;background-size:cover;background-position:center}
 .side,.bar{background:color-mix(in srgb,var(--frame) var(--a),transparent)}
 .side{display:grid;align-content:start;gap:8px;padding:16px 10px}
 .side b,.page b{height:8px;background:var(--rail)}
 .mini .on{background:var(--accent)}
 .page{display:grid;align-content:start;gap:8px;margin:8px 8px 0 0;padding:0 12px;border-radius:var(--r-m);overflow:hidden;background:var(--stage);box-shadow:0 0 0 12px color-mix(in srgb,var(--frame) var(--a),transparent)}
 .page.clear{background:color-mix(in srgb,var(--stage) 64%,transparent)}
 .page .head{height:28px;margin:0 -12px 4px;border-radius:0;background:color-mix(in srgb,var(--high) var(--h),transparent)}
 .bar{grid-column:1/-1;display:flex;align-items:center;justify-content:center;gap:12px}
 .bar em{width:14px;height:14px;background:var(--accent);clip-path:var(--scallop)}
 .bar b{width:40%;height:4px;background:var(--rail)}
 .group button{flex:auto;background:var(--high);padding:0 6px}
 .field{width:100%;padding:12px 14px;border:1px solid var(--edge);border-radius:var(--r-m);background:var(--stage);color:var(--text)}
 textarea{height:280px;resize:vertical;font:12px/1.55 Consolas,ui-monospace,monospace;white-space:pre;tab-size:2}
 textarea:focus-visible{outline:2px solid var(--lead);outline-offset:-1px}
 .fonts{display:grid;gap:2px;max-height:264px;overflow-y:auto;border-radius:var(--r-m)}
 .fonts button{justify-content:space-between;gap:12px;height:44px;padding:0 14px;border-radius:var(--r-s);background:var(--high);content-visibility:auto;contain-intrinsic-height:44px}
 .fonts i{flex:none;max-width:45%;overflow:hidden;font-style:normal;font-size:18px;white-space:nowrap}
 .names{display:flex;flex-wrap:wrap;gap:8px}
 .names .chip{max-width:100%;background:var(--high)}
 :is(.fonts,.names) button[aria-pressed=true]{background:var(--tonal);color:var(--on-tonal)}
 .body{display:grid;gap:16px}
 .body>*{animation:enter .35s var(--ease) backwards;animation-delay:calc((sibling-index() - 1)*30ms)}
 .tiles{display:grid;grid-template-columns:1fr 1fr;gap:8px}
 .tiles button{flex-direction:column;padding:16px 12px 12px;border-radius:var(--r-l);background:var(--high);font-size:13px;font-weight:500}
 .tiles button[aria-pressed=true]{background:var(--tonal);color:var(--on-tonal);outline:2px solid var(--lead);outline-offset:-2px}
 .sheet{display:grid;gap:6px;width:100%;padding:12px;border-radius:var(--r-s)}
 .sheet i{height:6px;border-radius:3px}
 .sheet i:first-child{width:55%;background:var(--accent)!important}
 .dark .sheet{background:#17171a}
 .dark .sheet i{background:#4b4a50}
 .light .sheet{background:#f7f6f8}
 .light .sheet i{background:#c5c3c9}
 .dots{display:grid;grid-template-columns:repeat(5,1fr);gap:8px}
 .dots button{height:44px;border-radius:22px;color:var(--on-accent);transition:border-radius .25s var(--ease),transform .35s var(--spring)}
 .dots :global(svg){animation:bump .35s var(--spring)}
 .dots button[aria-pressed=true]{border-radius:var(--r-m)}
 .upload{display:flex;flex-wrap:wrap;gap:8px}
 .upload .chip{height:44px;background:var(--high)}
 .upload .chip:first-child{flex:1 0 auto}
 .reset{margin-top:auto}
 @media(max-width:480px){.group :global(svg){display:none}.upload .chip{flex:1 0 auto}}
 @media(hover:hover){.tiles button:hover{background:var(--tonal)}}
</style>
