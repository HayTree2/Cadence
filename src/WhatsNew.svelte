<script lang="ts">
 import {onMount} from 'svelte';
 import {X,MicVocal,CalendarDays,ArrowLeftRight,Music2,BellRing,Palette} from '@lucide/svelte';
 import {hold} from './motion';
 let {close}:{close:()=>void}=$props();
 let box:HTMLDialogElement;
 const items=[
  [MicVocal,'Lyrics','Open them with the mic button.'],
  [CalendarDays,'Your Week','Your top artist, song and album on Home.'],
  [ArrowLeftRight,'Switching apps','On Android, YouTube music no longer cuts out.'],
  [Music2,'Music controls','On Android, play, pause and skip from your notifications.'],
  [BellRing,'Update notice','Android tells you when a new version is out.'],
  [Palette,'UI updates','A new look around the app.'],
 ] as const;
 onMount(()=>box.showModal());
</script>
<dialog class="whatsnew" bind:this={box} aria-label="What's new" onclose={close} out:hold>
 <form method="dialog">
  <h2>What's new<button class="icon" title="Close"><X size={20}/></button></h2>
  <small>Cadence 1.2</small>
  <ul>{#each items as [Icon,title,text] (title)}<li><Icon size={20}/><div><strong>{title}</strong><span>{text}</span></div></li>{/each}</ul>
  <div class="dialogbuttons"><button class="primary">Got it</button></div>
 </form>
</dialog>
<style>
 small,span{color:var(--soft)}
 small{margin-top:-12px;font-size:13px}
 ul{display:grid;gap:14px;margin:4px 0 0;padding:0;list-style:none}
 li{animation:enter .4s var(--ease) backwards;animation-delay:calc(sibling-index()*40ms + 60ms);display:flex;gap:14px;font-size:13px;line-height:1.45}
 li :global(svg){color:var(--muted)}
 li div{display:grid}
</style>
