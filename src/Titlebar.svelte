<script lang="ts">
 // Replaces the white Windows title bar with a clear one, so the wallpaper runs to the top of the window.
 import {getCurrentWindow} from '@tauri-apps/api/window';
 import {Minus,Square,X} from '@lucide/svelte';
 import {onMount} from 'svelte';
 const win=getCurrentWindow();
 onMount(()=>{document.documentElement.style.setProperty('--title','34px')});
</script>
<div class="titlebar" data-tauri-drag-region>
  <span data-tauri-drag-region></span>
 <button title="Minimize" onclick={()=>win.minimize()}><Minus size={16}/></button>
 <button title="Maximize" onclick={()=>win.toggleMaximize()}><Square size={12}/></button>
 <button class="close" title="Close window" onclick={()=>win.close()}><X size={17}/></button>
</div>
