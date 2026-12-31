<script lang="ts">
 import {onMount} from 'svelte';
 import {hold} from './motion';
 import {Music2,Upload,X,ListChecks} from '@lucide/svelte';
 import {art,query,albumOrder,type Track} from './library';
 import {billing,billed,plain} from './credit';
 import {saveEdits,resetEdits,edited,type Patch} from './edits';
 import Cropper from './Cropper.svelte';
 let {tracks,done,fail}:{tracks:Track[],done:(changed:boolean)=>void,fail:(e:unknown)=>void}=$props();
 const one=$derived(tracks.length===1?tracks[0]:undefined);
 let box:HTMLDialogElement,picker:HTMLInputElement;
 let title=$state(''),artist=$state(''),features=$state(''),album=$state(''),year=$state(''),picture=$state(''),cropping=$state.raw<File>(),busy=$state(false),changed=false;
 // Other songs that take this one's artist, album, year and picture. Each keeps its own title.
 let picking=$state(false),find=$state(''),shown=$state.raw<Track[]>([]),others=$state.raw(new Map<number,Track>());
 $effect(()=>{
  if(!picking||!one)return;
  const text=find.trim(),id=one.id;let canceled=false;
  query<Track>("SELECT * FROM tracks WHERE id!=?"+(text?" AND instr(lower(title||' '||artist||' '||album),lower(?))>0":'')+' ORDER BY '+albumOrder+' LIMIT 200',text?[id,text]:[id]).then(list=>{if(!canceled)shown=list}).catch(fail);
  return ()=>{canceled=true};
 });
 function toggle(t:Track){const next=new Map(others);if(!next.delete(t.id))next.set(t.id,t);others=next}
 function all(){const next=new Map(others);for(const t of shown)next.set(t.id,t);others=next}
 let before=$state.raw<Track[]>([]),was={artist:'',features:''};
 onMount(()=>{
  if(one){title=one.title;const by=billing(one.artist);artist=by.main.join(' / ');features=by.features;was={artist,features};album=one.album;year=one.year?String(one.year):''}
  edited(tracks).then(list=>before=list).catch(fail);box.showModal();
 });
 async function finish(job:()=>Promise<void>){
  if(busy)return;busy=true;
  try{await job();changed=true}catch(e){fail(e)}
  box.close();
 }
 function save(){
  // Only what you actually changed is remembered, so the rest still follows the file or video.
  const patch:Patch={},value=(typed:string,now?:string)=>typed.trim()&&typed.trim()!==now?typed.trim():undefined;
  patch.title=one?value(title,one.title):undefined;patch.album=value(album,one?.album);patch.art=picture||undefined;
  const released=Number(year.trim());patch.year=/^\d{4}$/.test(year.trim())&&released!==one?.year?released:undefined;
  // Each song gets its own line: a box left alone keeps what that song already had.
  const main=artist.trim(),feats=features.trim();
  const renamed=one?!!main&&(main!==was.artist||feats!==was.features):!!(main||feats);
  if(!renamed&&!others.size&&!Object.values(patch).some(Boolean)){box.close();return}
  void finish(async()=>{
   for(const t of tracks){
    const by=billing(t.artist),line=renamed?billed(main||by.main.join(' / '),one?feats:feats||by.features):undefined;
    await saveEdits([t],{...patch,artist:line&&plain(line)&&line!==t.artist?line:undefined});
   }
   if(!one)return;
   // The others get what the boxes show, changed or not. Their features stay theirs.
   const known=(v:string)=>v&&!/^unknown (artist|album)$/i.test(v)?v:undefined;
   for(const t of others.values()){
    const line=known(main)?billed(main,billing(t.artist).features):undefined;
    await saveEdits([t],{artist:line!==t.artist?line:undefined,album:known(album.trim()),year:/^\d{4}$/.test(year.trim())?Number(year.trim()):undefined,art:(picture||one.art)||undefined});
   }
  });
 }
 function choose(){const file=picker.files?.[0];picker.value='';if(file)cropping=file}
</script>
<dialog class="details" bind:this={box} aria-label="Edit details" onclose={()=>done(changed)} out:hold>
 <form onsubmit={e=>{e.preventDefault();save()}}>
  <h2>{one?'Edit details':`Edit ${tracks.length} songs`}<button class="icon" title="Close" type="button" onclick={()=>box.close()}><X size={20}/></button></h2>
  <div class="picture">
   <span class="cover">{#if picture||(one&&one.art)}<img src={picture||art(one!)} alt=""/>{:else}<Music2 size={28}/>{/if}</span>
   <button type="button" class="chip" onclick={()=>picker.click()}><Upload size={16}/>Change picture</button>
  </div>
  <input type="file" accept="image/*" hidden bind:this={picker} onchange={choose}/>
  {#if one}<label>Title<input bind:value={title} maxlength="200"/></label>{/if}
  <label>Main artist<input bind:value={artist} maxlength="200" placeholder={one?'':'Leave empty to keep each one'}/></label>
  <label>Features<input bind:value={features} maxlength="200" placeholder={one?'None':'Leave empty to keep each one'}/></label>
  <p>For a collab, put both under Main artist with a slash, as in Artist One / Artist Two.</p>
  <label>Album<input bind:value={album} maxlength="200" placeholder={one?'':'Leave empty to keep each one'}/></label>
  <label>Year<input bind:value={year} inputmode="numeric" maxlength="4" pattern={'\\d{4}'} title="Four digits, such as 2007" placeholder={one?'':'Leave empty to keep each one'}/></label>
  {#if one}
   <button type="button" class="chip" onclick={()=>picking=!picking} aria-expanded={picking}><ListChecks size={16}/>Apply to other songs{others.size?` (${others.size})`:''}</button>
   {#if picking}
    <p>Ticked songs get this artist, album, year and picture. Titles and features stay as they are.</p>
    <div class="pickbar"><input aria-label="Find songs" placeholder="Find songs" bind:value={find}/><button type="button" class="chip" onclick={all}>Tick all shown</button>{#if others.size}<button type="button" class="chip" onclick={()=>others=new Map()}>Clear</button>{/if}</div>
    <div class="picks">
     {#each shown as t (t.id)}
      <label class="pick"><input type="checkbox" checked={others.has(t.id)} onchange={()=>toggle(t)}/><span class="cut">{t.title}<small><span>{t.artist}</span><span>{t.album}</span></small></span></label>
     {/each}
    </div>
   {/if}
  {/if}
  <p>Only Cadence changes. Your files and YouTube stay as they are.</p>
  <div class="dialogbuttons">
   {#if before.length}<button type="button" class="chip" disabled={busy} onclick={()=>finish(()=>resetEdits(before))}>Undo my edits</button>{/if}
   <button type="button" class="chip" onclick={()=>box.close()}>Cancel</button>
   <button class="primary" disabled={busy}>Save</button>
  </div>
 </form>
</dialog>
{#if cropping}<Cropper file={cropping} {fail} done={cover=>{cropping=undefined;if(cover)picture=cover}}/>{/if}
<style>
 .details{width:min(480px,calc(100vw - 32px))}
 .picture{display:flex;align-items:center;gap:16px}
 .picture .cover{width:88px;border-radius:var(--r-l)}
 form>.chip{justify-self:start}
 .pickbar{display:flex;gap:8px;align-items:center}
 .pickbar input{flex:1;min-width:0}
 .picks{max-height:220px;overflow:auto;display:grid}
 .pick{display:flex;align-items:center;gap:12px;min-height:48px;font-weight:500}
 .pick input{width:18px;height:18px;flex:none;margin:2px}
 small{display:block;color:var(--soft);font-weight:400}
 small span+span{margin-left:10px}
</style>
