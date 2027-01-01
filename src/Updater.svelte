<script lang="ts">
 import {onMount} from 'svelte';
 import {invoke} from '@tauri-apps/api/core';
 import {check,type Update} from '@tauri-apps/plugin-updater';
 import {relaunch} from '@tauri-apps/plugin-process';
 import {android,getSetting,setting} from './library';
 import {updates} from './updates.svelte';
 import {pop} from './motion';
 let {playing}:{playing:boolean}=$props();
 let update=$state.raw<Update|null>(null),busy=$state(false),failed=$state(''),phone=$state(''),soon=$state(false);
 let version=$derived(update?.version??phone);
 // Offline, or nothing published yet: stay quiet and try again at the next launch.
 function look(){
  const asked=android?invoke<string|null>('newer_version').then(v=>{phone=v??''}):check().then(found=>{update=found});
  void asked.catch(e=>console.warn('Update check failed',e));
 }
 onMount(()=>{
  look();
  const timer=setInterval(()=>{if(updates.auto&&!update)look()},6*36e5);return ()=>clearInterval(timer);
 });
 // By itself only while no music plays, with a moment to say no, and once for each version:
 // one that did not take would otherwise be installed again at every launch.
 $effect(()=>{
  const next=update?.version;soon=false;
  if(!next||!updates.auto||playing||busy||failed)return;
  let timer=0,stale=false;
  void getSetting('update-tried').then(tried=>{
   if(stale||tried===next)return;
   soon=true;timer=window.setTimeout(()=>void setting('update-tried',next).then(install),10000);
  }).catch(e=>console.warn('Automatic update failed',e));
  return ()=>{stale=true;clearTimeout(timer)};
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
  <span>{failed?`Update failed: ${failed}`:busy?'Downloading the update…':soon?`Cadence ${version} installs in a few seconds.`:`Cadence ${version} is available.`}{#if android&&!failed}<small>Download it, then open the file to install.</small>{/if}</span>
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
