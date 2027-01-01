<script lang="ts">
 // Where a search looks: everywhere, or on one platform.
 import {Globe} from '@lucide/svelte';
 import {marks,names,platforms} from './links.svelte';
 import type {Where} from './everywhere';
 let {at,pick,small=false}:{at:Where|'',pick:(where:Where)=>void,small?:boolean}=$props();
</script>
<div class={['group','kinds',{small}]} role="group" aria-label="Search on">
 <button aria-pressed={at==='all'} title="Search every platform" aria-label="All platforms" onclick={()=>pick('all')}><Globe size={small?16:18}/><span>All</span></button>
 {#each platforms as p (p)}
  <button aria-pressed={at===p} title={`Search ${names[p]}`} aria-label={names[p]} onclick={()=>pick(p)}><span class="mark">{@html marks[p]}</span>{#if !small}{names[p]}{/if}</button>
 {/each}
</div>
<style>
 .mark{flex:none;width:18px;height:18px}
 .mark :global(svg){display:block;width:100%;height:100%}
 .small{flex:none}
 .small button{padding:0 9px}
 .small button:first-child{padding:0 12px 0 14px}
 .small button:last-child{padding-right:13px}
 /* A narrow window leaves the room to the search box. */
 @media(max-width:880px){.small button{padding:0 6px}.small button:first-child,.small button:last-child{padding:0 9px}.small button>span:not(.mark){display:none}}
 .group:not(.small){flex-wrap:wrap}
 @media(max-width:759px){.group:not(.small){flex-wrap:nowrap}.group:not(.small) button{flex:none}}
</style>
