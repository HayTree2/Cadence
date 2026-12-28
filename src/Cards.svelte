<script lang="ts">
 import {Disc3,ListMusic,UserRound} from '@lucide/svelte';
 import type {Card,Kind} from './browse';
 let {cards,kind,open}:{cards:Card[],kind:Kind,open:(card:Card)=>void}=$props();
</script>
<div class={['cards',{people:kind==='artists',albums:kind==='albums'}]}>
 {#each cards as card (card.id)}
  <button onclick={()=>open(card)}>
   <span class="art">{#if card.image}<img src={card.image} alt="" loading="lazy" referrerpolicy="no-referrer"/>{:else if kind==='artists'}<UserRound size={34}/>{:else if kind==='albums'}<Disc3 size={34}/>{:else}<ListMusic size={34}/>{/if}</span>
   <strong>{card.title}</strong>{#if card.subtitle}<small>{card.subtitle}</small>{/if}
  </button>
 {/each}
</div>
<style>
 .cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:14px;margin:12px 0 22px}
 button{display:flex;flex-direction:column;gap:6px;align-items:stretch;text-align:left;padding:10px;border-radius:12px;background:color-mix(in srgb,var(--raised) 65%,transparent);min-width:0}
 button:hover{background:var(--raised)}
 .art{display:grid;place-items:center;aspect-ratio:1;border-radius:9px;overflow:hidden;background:var(--bg)}
 .people .art{border-radius:50%}.people button{text-align:center}
 img{width:100%;height:100%;object-fit:cover}
 /* A release's picture is a video frame with the cover in the middle. */
 .albums img{transform:scale(1.34)}
 strong,small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}small{opacity:.7}
</style>
