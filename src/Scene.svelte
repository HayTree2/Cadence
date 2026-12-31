<script lang="ts">
 // What is behind the song screen: the song's banner or the moving background, or else a blurred picture.
 import {look} from './look.svelte';
 import {hold,pop} from './motion';
 import Moving from './Moving.svelte';
 let {movie,wall}:{movie:string,wall:string}=$props();
</script>
{#if movie}{#key movie}<div class="scene" aria-hidden="true" in:pop={{ms:600}} out:hold={{ms:600}}><Moving file={movie} fit={look.bannerFit}/><i style:opacity={look.bannerFade/100}></i></div>{/key}
{:else if wall}{#key wall}<div class="dockblur" aria-hidden="true" style:background-image={`url("${wall}")`} in:pop={{ms:600}} out:hold={{ms:600}}></div>{/key}{/if}
<style>
 .scene{position:absolute;inset:0;z-index:-1;background:var(--art-bg)}
 i{position:absolute;inset:0;background:linear-gradient(color-mix(in srgb,var(--art-bg) 90%,transparent),var(--art-bg))}
</style>
