<script lang="ts">
 import {onMount} from 'svelte';
 import {invoke} from '@tauri-apps/api/core';
 import {check,type Update} from '@tauri-apps/plugin-updater';
 import {relaunch} from '@tauri-apps/plugin-process';
 import {android} from './library';
 import {pop} from './motion';
 let update=$state.raw<Update|null>(null),busy=$state(false),failed=$state(''),phone=$state('');
 let version=$derived(update?.version??phone);
 // Offline, or nothing published yet: stay quiet and try again at the next launch.
 onMount(()=>{
  const look=android?invoke<string|null>('newer_version').then(v=>{phone=v??''}):check().then(found=>{update=found});
  void look.catch(e=>console.warn('Update check failed',e));
 });
 async function install(){
  busy=true;failed='';
  try{
   // A phone downloads the new APK in its browser; the person installs it.
   if(android){await invoke('download_update',{version:phone});busy=false;return}
   await update!.downloadAndInstall();await relaunch();
  }catch(e){failed=String(e);busy=false}
 }
</script>
{#if version}
 <div class={['update',{phone:android}]} role="status" in:pop={{y:24,ms:400}} out:pop={{y:12,ms:180}}>
  <span>{failed?`Update failed: ${failed}`:busy?'Downloading the update…':`Cadence ${version} is available.`}{#if android&&!failed}<small>Download it, then open the file to install.</small>{/if}</span>
  <button class="primary" disabled={busy} onclick={install}>{failed?'Try again':android?'Download':'Update and restart'}</button>
  <button class="textbutton" disabled={busy} onclick={()=>{update=null;phone=''}}>Later</button>
 </div>
{/if}
<style>
 .update{position:fixed;z-index:30;right:16px;bottom:calc(var(--player) + var(--tabs) + 12px);display:flex;align-items:center;gap:8px;max-width:min(560px,calc(100vw - 32px));padding:8px 8px 8px 20px;border-radius:var(--r-xl);background:var(--high);box-shadow:var(--float);font-size:13px;font-weight:500}
 .textbutton{margin:0}
 small{display:block;color:var(--soft);font-weight:400}
 .update.phone{left:16px}
 .phone span{flex:1}
</style>
