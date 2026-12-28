<script lang="ts">
 import {onMount} from 'svelte';
 import {check,type Update} from '@tauri-apps/plugin-updater';
 import {relaunch} from '@tauri-apps/plugin-process';
 let update=$state.raw<Update|null>(null),busy=$state(false),failed=$state('');
 // Offline, or nothing published yet: stay quiet and try again at the next launch.
 onMount(()=>{void check().then(found=>update=found).catch(e=>console.warn('Update check failed',e))});
 async function install(){
  busy=true;failed='';
  try{await update!.downloadAndInstall();await relaunch()}
  catch(e){failed=String(e);busy=false}
 }
</script>
{#if update}
 <div class="update" role="status">
  <span>{failed?`Update failed: ${failed}`:busy?'Downloading the update…':`Cadence ${update.version} is available.`}</span>
  <button class="primary" disabled={busy} onclick={install}>{failed?'Try again':'Update and restart'}</button>
  <button disabled={busy} onclick={()=>update=null}>Later</button>
 </div>
{/if}
<style>
 .update{position:fixed;z-index:30;right:16px;bottom:112px;display:flex;align-items:center;gap:10px;max-width:min(560px,calc(100vw - 32px));padding:10px 10px 10px 16px;background:var(--panel);border:1px solid rgb(var(--tint) / .12);border-top:3px solid var(--accent);border-radius:14px;box-shadow:0 12px 40px #0006;font-size:13px}
 .update button{padding:8px 12px;border-radius:999px;white-space:nowrap}
 .update .primary{background:var(--accent);color:#16090a}
</style>
