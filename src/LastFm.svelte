<script lang="ts">
 import {lastfm,connect,finish,disconnect} from './scrobbler.svelte';
 let note=$state(''),busy=$state(false);
 async function run(job:()=>Promise<void>,failed:string){
  busy=true;note='';
  try{await job()}catch{note=failed}finally{busy=false}
 }
</script>
{#if lastfm.ready}
 <strong>Last.fm</strong>
 {#if lastfm.account}
  <p>Scrobbling as {lastfm.account.name}.</p>
  <button class="chip" type="button" onclick={()=>run(disconnect,'Could not disconnect.')}>Disconnect</button>
 {:else if lastfm.token}
  <p>Allow Cadence on the page that opened in your browser, then press Finish.</p>
  <div class="pair"><button class="chip" type="button" disabled={busy} onclick={()=>run(finish,'Not approved yet. Allow it in your browser, then try again.')}>Finish</button>
  <button class="chip" type="button" onclick={()=>{lastfm.token='';note=''}}>Cancel</button></div>
 {:else}
  <p>Send what you play to your Last.fm profile.</p>
  <button class="chip" type="button" disabled={busy} onclick={()=>run(connect,'Could not reach Last.fm. Check your connection.')}>Connect Last.fm</button>
 {/if}
 {#if note}<p role="alert">{note}</p>{/if}
{/if}
<style>
 .chip{justify-self:start}
</style>
