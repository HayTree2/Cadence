<script lang="ts">
 import {onMount} from 'svelte';
 import {X,Sparkles,Pencil,SquarePlay,SlidersHorizontal,ArrowUpDown,Palette,Radio} from '@lucide/svelte';
 let {close}:{close:()=>void}=$props();
 let box:HTMLDialogElement;
 const items=[
  [Sparkles,'Wrapped','Records from January 1. Opens December 6.'],
  [Pencil,'Edit details',"Change a song's name, artists, year or picture."],
  [SquarePlay,'Albums and artists','Search them on YouTube and open artist pages.'],
  [SlidersHorizontal,'Equalizer','Open it from the player bar.'],
  [ArrowUpDown,'Playlists','Drag to re-arrange, see total time, sort by year.'],
  [Radio,'Last.fm','Connect it in Settings to scrobble what you play.'],
  [Palette,'New look','Better light mode, new icons and headers.'],
 ] as const;
 onMount(()=>box.showModal());
</script>
<dialog class="whatsnew" bind:this={box} aria-label="What's new" onclose={close}>
 <form method="dialog">
  <h2>What's new<button class="icon" title="Close"><X size={21}/></button></h2>
  <small>Cadence 1.1</small>
  <ul>{#each items as [Icon,title,text] (title)}<li><Icon size={20}/><div><strong>{title}</strong><span>{text}</span></div></li>{/each}</ul>
  <button class="done">Got it</button>
 </form>
</dialog>
<style>
 .whatsnew{width:min(380px,calc(100vw - 28px));max-height:calc(100dvh - 40px);overflow-y:auto}
 small,span{color:var(--muted)}
 ul{list-style:none;margin:16px 0;padding:0;display:flex;flex-direction:column;gap:13px}
 li{display:flex;gap:12px;font-size:13px;line-height:1.4}
 li :global(svg){flex:none;color:var(--accent)}
 li div{display:flex;flex-direction:column}
 .done{width:100%;border:0;border-radius:999px;padding:10px;background:var(--accent);color:#111214;font-weight:700}
</style>
