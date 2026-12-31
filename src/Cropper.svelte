<script lang="ts">
 // Frames a picture inside a square: drag to move it, zoom with the slider or wheel.
 import {onMount} from 'svelte';
 import {hold as linger} from './motion';
 let {file,done,fail}:{file:File;done:(cover:string)=>void;fail:(e:unknown)=>void}=$props();
 const view=280,out=640;
 let box:HTMLDialogElement,canvas:HTMLCanvasElement;
 let picture=$state.raw<ImageBitmap>(),zoom=$state(1),x=$state(0),y=$state(0);
 let held:{x:number;y:number}|undefined,cover='';
 // Keeps the picture covering the whole square.
 function hold(){
  if(!picture)return;
  const s=view/Math.min(picture.width,picture.height)*zoom,mx=(picture.width*s-view)/2,my=(picture.height*s-view)/2;
  x=Math.max(-mx,Math.min(mx,x));y=Math.max(-my,Math.min(my,y));
 }
 function paint(target:HTMLCanvasElement,size:number){
  if(!picture)return;
  const k=size/view,s=view/Math.min(picture.width,picture.height)*zoom*k,w=picture.width*s,h=picture.height*s;
  target.width=target.height=size;
  const ctx=target.getContext('2d')!;ctx.fillStyle='#111';ctx.fillRect(0,0,size,size);ctx.imageSmoothingQuality='high';
  ctx.drawImage(picture,(size-w)/2+x*k,(size-h)/2+y*k,w,h);
 }
 function scale(to:number){const z=Math.max(1,Math.min(5,to));x*=z/zoom;y*=z/zoom;zoom=z;hold()}
 function move(dx:number,dy:number){x+=dx;y+=dy;hold()}
 function nudge(e:KeyboardEvent){
  const step={ArrowLeft:[-8,0],ArrowRight:[8,0],ArrowUp:[0,-8],ArrowDown:[0,8]}[e.key];
  if(step){e.preventDefault();move(step[0],step[1])}
 }
 function save(){const c=document.createElement('canvas');paint(c,out);cover=c.toDataURL('image/jpeg',.88);box.close()}
 $effect(()=>paint(canvas,view));
 onMount(()=>{
  let gone=false;box.showModal();
  createImageBitmap(file).then(p=>{if(gone)p.close();else picture=p}).catch(e=>{fail(e);box.close()});
  return ()=>{gone=true;picture?.close()};
 });
</script>
<dialog class="cropper" bind:this={box} aria-label="Crop picture" onclose={()=>done(cover)} out:linger>
 <h2>Crop picture</h2>
 <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
 <canvas bind:this={canvas} width={view} height={view} tabindex="0" aria-label="Drag or use the arrow keys to position the picture"
  onpointerdown={e=>{held={x:e.clientX,y:e.clientY};canvas.setPointerCapture(e.pointerId)}}
  onpointermove={e=>{if(!held)return;move(e.clientX-held.x,e.clientY-held.y);held={x:e.clientX,y:e.clientY}}}
  onpointerup={()=>held=undefined} onpointercancel={()=>held=undefined}
  onwheel={e=>{e.preventDefault();scale(zoom*(e.deltaY<0?1.08:1/1.08))}} onkeydown={nudge}></canvas>
 <label>Zoom<input type="range" min="1" max="5" step="0.01" value={zoom} style:--fill={`${(zoom-1)/4*100}%`} oninput={e=>scale(Number(e.currentTarget.value))}/></label>
 <div class="dialogbuttons"><button class="chip" onclick={()=>box.close()}>Cancel</button><button class="primary" disabled={!picture} onclick={save}>Save</button></div>
</dialog>
<style>
 .cropper{width:328px}
 .cropper[open]{display:grid;gap:16px}
 canvas{width:280px;height:280px;border-radius:var(--r-l);cursor:grab;touch-action:none}
 canvas:active{cursor:grabbing}
 label{display:flex;align-items:center;gap:12px}
 label input{flex:1}
</style>
