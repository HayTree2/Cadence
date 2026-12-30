<script lang="ts">
 import {onMount} from 'svelte';
 import {invoke} from '@tauri-apps/api/core';
 import {check,type Update} from '@tauri-apps/plugin-updater';
 import {relaunch} from '@tauri-apps/plugin-process';
 import {android} from './library';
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
 <div class={['update',{phone:android}]} role="status">
  <span>{failed?`Update failed: ${failed}`:busy?'Downloading the update…':`Cadence ${version} is available.`}{#if android&&!failed}<small>Download it, then open the file to install.</small>{/if}</span>
  <button class="primary" disabled={busy} onclick={install}>{failed?'Try again':android?'Download':'Update and restart'}</button>
  <button disabled={busy} onclick={()=>{update=null;phone=''}}>Later</button>
 </div>
{/if}
<style>
 .update{position:fixed;z-index:30;right:16px;bottom:112px;display:flex;align-items:center;gap:10px;max-width:min(560px,calc(100vw - 32px));padding:10px 10px 10px 16px;background:var(--panel);border:1px solid rgb(var(--tint) / .12);border-top:3px solid var(--accent);border-radius:14px;box-shadow:0 12px 40px #0006;font-size:13px}
 .update button{padding:8px 12px;border-radius:999px;white-space:nowrap}
 .update .primary{background:var(--accent);color:#16090a}
 small{display:block;color:var(--muted);font-size:11px}
 .update.phone{left:16px;bottom:calc(var(--player) + 14px)}
 .phone span{flex:1}
</style>
