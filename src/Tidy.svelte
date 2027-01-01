<script lang="ts">
 import {X,Sparkle} from '@lucide/svelte';
 import {db,query,time,type Track} from './library';
 import {ownFiles,songKey} from './owned';
 let {downloaded,removed}:{downloaded:Set<string>,removed:(ids:number[])=>void}=$props();
 type Row={track:Track,own?:Track};
 let box:HTMLDialogElement;
 let unused=$state<Row[]>([]),doubles=$state<Row[]>([]),chosen=$state<number[]>([]),busy=$state(false),note=$state('');
 async function read(){
  const files=await ownFiles();
  const rest=await query<Track&{held:number}>("SELECT *,(SELECT count(*) FROM entries WHERE track=tracks.id) held FROM tracks WHERE source!='local' ORDER BY title COLLATE NOCASE");
  doubles=rest.flatMap(track=>{const own=files.get(songKey(track.title,track.artist));return own?[{track,own}]:[]});
  const twice=new Set(doubles.map(r=>r.track.id));
  unused=rest.filter(t=>!twice.has(t.id)&&!t.liked&&!t.held&&!downloaded.has(`${t.source}:${t.locator}`)).map(track=>({track}));
  chosen=[];
 }
 async function open(){note='';await read();box.showModal()}
 function all(rows:Row[]){const ids=rows.map(r=>r.track.id),on=ids.every(id=>chosen.includes(id));chosen=on?chosen.filter(id=>!ids.includes(id)):[...new Set([...chosen,...ids])]}
 async function remove(){
  busy=true;
  try{
   const gone=[...chosen];
   // A second copy hands its playlist places and its like to your own file.
   for(const {track,own} of doubles)if(own&&gone.includes(track.id)){
    await db.execute('UPDATE OR IGNORE entries SET track=? WHERE track=?',[own.id,track.id]);
    if(track.liked)await db.execute('UPDATE tracks SET liked=1 WHERE id=?',[own.id]);
   }
   await db.execute('DELETE FROM tracks WHERE id IN (SELECT value FROM json_each(?))',[JSON.stringify(gone)]);
   removed(gone);await read();note=`${gone.length} removed.`;
  }catch{note='Could not remove those songs.'}finally{busy=false}
 }
</script>
<button type="button" class="chip" onclick={()=>void open()}><Sparkle size={16}/>Tidy up library</button>
<dialog bind:this={box} aria-label="Tidy up library">
 <h2>Tidy up<button type="button" class="icon" title="Close" onclick={()=>box.close()}><X size={20}/></button></h2>
 {#each [{name:'Songs you also have as files',help:'Your file takes its place in playlists and Liked Songs.',rows:doubles},{name:'Not liked, in no playlist',help:'Online songs that nothing else holds on to.',rows:unused}] as group (group.name)}
  <section>
   <header><strong>{group.name} ({group.rows.length})</strong>{#if group.rows.length}<button type="button" class="chip" onclick={()=>all(group.rows)}>{group.rows.every(r=>chosen.includes(r.track.id))?'Clear':'Select all'}</button>{/if}</header>
   <p>{group.help}</p>
   <ul>{#each group.rows as {track} (track.id)}<li><label><input type="checkbox" value={track.id} bind:group={chosen}/><span>{track.title}<small>{track.artist}</small></span><small>{time(track.duration)}</small></label></li>{/each}</ul>
  </section>
 {/each}
 <div class="foot">{#if note}<small role="status">{note}</small>{/if}<button type="button" class="primary" disabled={!chosen.length||busy} onclick={()=>void remove()}>Remove {chosen.length||''}</button></div>
</dialog>
<style>
 section{margin-top:16px}
 header,.foot{display:flex;align-items:center;justify-content:space-between;gap:12px}
 header .chip{flex:none;white-space:nowrap}
 ul{list-style:none;margin:8px 0 0;padding:0;max-height:26dvh;overflow-y:auto}
 label{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:10px;padding:5px 0;font-weight:400}
 label span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
 label small{color:var(--soft)}
 label span small{display:block;overflow:hidden;text-overflow:ellipsis}
 input{accent-color:var(--accent)}
 .foot{margin-top:16px;justify-content:flex-end}
</style>
