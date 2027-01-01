<script lang="ts">
 import {Disc3,ListMusic,UserRound} from '@lucide/svelte';
 import type {Card,Kind} from './browse';
 let {cards,kind,apple=false,open}:{cards:Card[],kind:Kind,apple?:boolean,open:(card:Card)=>void}=$props();
</script>
<div class={['cards',{people:kind==='artists',albums:kind==='albums'&&!apple}]}>
 {#each cards as card (card.id)}
  <button onclick={()=>open(card)}>
   <span class="art">{#if card.image}<img src={card.image} alt="" loading="lazy" referrerpolicy="no-referrer"/>{:else if kind==='artists'}<UserRound size={40}/>{:else if kind==='albums'}<Disc3 size={40}/>{:else}<ListMusic size={40}/>{/if}</span>
   <strong>{card.title}</strong>{#if card.subtitle}<small>{card.subtitle}</small>{/if}
  </button>
 {/each}
</div>
<style>
 .cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(148px,1fr));gap:8px;margin:12px -12px 24px}
 button{display:grid;align-content:start;justify-content:stretch;gap:0;padding:12px;border-radius:var(--r-xl)}
 .art{display:grid;place-items:center;aspect-ratio:1;margin-bottom:12px;border-radius:16px;overflow:hidden;background:var(--high);color:var(--muted)}
 button{animation:enter .4s var(--ease) backwards;animation-delay:calc(min(sibling-index() - 1,14)*30ms)}
 .people .art{border-radius:50%}
 .people button{text-align:center}
 img{width:100%;height:100%;object-fit:cover;transition:scale .5s var(--ease)}
 /* A release's picture is a video frame with the cover in the middle. */
 .albums img{transform:scale(1.34)}
 strong{display:-webkit-box;-webkit-line-clamp:2;line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-weight:500;line-height:1.35}
 small{margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted)}
 @media(hover:hover){button:hover{background:var(--well)}button:hover img{scale:1.05}}
</style>
