<script lang="ts">
 // Replaces the white Windows title bar with caption buttons that sit in the app's own top row.
 import {getCurrentWindow} from '@tauri-apps/api/window';
 import {Minus,Square,X} from '@lucide/svelte';
 import {onMount} from 'svelte';
 const win=getCurrentWindow();
 let full=$state(false);
 onMount(()=>{document.documentElement.style.setProperty('--title','40px')});
</script>
<svelte:window onresize={async()=>full=await win.isMaximized()}/>
<div class={['titlebar',{full}]} data-tauri-drag-region>
 <span data-tauri-drag-region></span>
 <button title="Minimize" onclick={()=>win.minimize()}><Minus size={16}/></button>
 <button title="Maximize" onclick={()=>win.toggleMaximize()}><Square size={12}/></button>
 <button class="close" title="Close window" onclick={()=>win.close()}><X size={17}/></button>
</div>
