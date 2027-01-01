<script lang="ts">
 // Pictures drawn from the sound that is playing: 64 bands, asked from the engine for every frame.
 import {onMount} from 'svelte';
 import {ChevronDown} from '@lucide/svelte';
 import {invoke} from '@tauri-apps/api/core';
 import {art,getSetting,largeArt,setting,type Track} from './library';
 import {calm,pop} from './motion';
 import Scene from './Scene.svelte';
 import {party} from './party';
 
 let {track,wall,playing,close}:{track:Track,wall:string,playing:boolean,close:()=>void}=$props();
 const styles=['Bars','Bloom','Waves','Chaos'] as const;
 const flashes=(name:string)=>name==='Chaos';
 let style=$state<typeof styles[number]>('Bars');
 // Chaos flashes, so the first switch to it asks. The answer is kept and it does not ask again.
 let warned=false,asking=$state<typeof styles[number]|null>(null);
 function choose(name:typeof styles[number]){
  if(flashes(name)&&!warned){asking=name;return}
  asking=null;style=name;void setting('visual',name);
 }
 function accept(){const name=asking;warned=true;void setting('visual-warned','yes');if(name)choose(name)}
 let canvas:HTMLCanvasElement;
 const cover=new Image();cover.crossOrigin='anonymous';
 $effect(()=>{cover.src=art(track)?largeArt(track):''});
 onMount(()=>{
  void Promise.all([getSetting('visual'),getSetting('visual-warned')]).then(([v,seen])=>{
   warned=seen==='yes';
   const known=styles.find(s=>s===v);if(known&&(!flashes(known)||warned))style=known;
  });
  const ctx=canvas.getContext('2d')!,still=calm();
  const level=new Float32Array(64);let target:number[]=[],asked=0,waiting=false,frame=0,last=0,phase=0,turn=0,w=0,h=0,drawn='';
  const size=()=>{const d=devicePixelRatio;w=canvas.clientWidth;h=canvas.clientHeight;canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);ctx.setTransform(d,0,0,d,0,0);drawn=''};
  const chaos=party(canvas,ctx);let before:typeof style=style;
  const observer=new ResizeObserver(size);observer.observe(canvas);size();
  // The style buttons above stay clear.
  const top=104;
  const mean=(from:number,to:number)=>{let sum=0;for(let i=from;i<to;i++)sum+=level[i];return sum/(to-from)};
  function bars(floor:number){
   const n=64,wide=Math.min(w-96,1240),step=wide/n,thick=Math.max(3,step*.62),mid=Math.max(top+40,floor*.62),x0=(w-wide)/2+(step-thick)/2;
   ctx.beginPath();for(let i=0;i<n;i++){const tall=Math.max(thick,level[i]*(mid-top));ctx.roundRect(x0+i*step,mid-tall,thick,tall,thick/2)}ctx.fill();
   ctx.globalAlpha=.28;ctx.beginPath();for(let i=0;i<n;i++){const tall=Math.max(thick,level[i]*(floor-mid)*.8);ctx.roundRect(x0+i*step,mid+6,thick,tall,thick/2)}ctx.fill();
  }
  function bloom(floor:number){
   const x=w/2,y=(top+floor)/2,room=Math.max(80,Math.min(w,floor-top)/2),r=room*.44*(1+mean(0,6)*.07),n=96;
   ctx.lineCap='round';ctx.lineWidth=Math.max(3,r*.034);ctx.beginPath();
   for(let i=0;i<n;i++){
    // Low sounds at the bottom, high ones at the top, the same on both sides.
    const side=i<n/2?i:n-1-i,v=level[Math.min(63,Math.round(side/(n/2)*58))],a=Math.PI/2+(i+.5)/n*Math.PI*2+turn,from=r+12,to=from+4+v*(room-from-8);
    ctx.moveTo(x+Math.cos(a)*from,y+Math.sin(a)*from);ctx.lineTo(x+Math.cos(a)*to,y+Math.sin(a)*to);
   }
   ctx.stroke();ctx.save();ctx.beginPath();ctx.arc(x,y,r,0,7);ctx.clip();
   if(cover.complete&&cover.naturalWidth){const s=Math.min(cover.naturalWidth,cover.naturalHeight);ctx.drawImage(cover,(cover.naturalWidth-s)/2,(cover.naturalHeight-s)/2,s,s,x-r,y-r,2*r,2*r)}
   else{ctx.globalAlpha=.22;ctx.fill()}
   ctx.restore();
  }
  function waves(floor:number){
   for(let k=0;k<4;k++){
    const power=mean(k*14,k*14+14),tall=floor*(.02+power*.3),mid=floor*(.5+k*.035),speed=phase*(1+k*.35);
    ctx.globalAlpha=.2+.13*k;ctx.beginPath();ctx.moveTo(0,floor+200);
    for(let x=0;x<=w+8;x+=8){
     const u=x/w,edge=Math.sin(Math.PI*u)**.6;
     ctx.lineTo(x,mid-edge*tall*(Math.sin(u*(5+k*2.2)+speed)+.5*Math.sin(u*(11+k*3)-speed*1.4)));
    }
    ctx.lineTo(w,floor+200);ctx.closePath();ctx.fill();
   }
  }
  function draw(now:number){
   frame=requestAnimationFrame(draw);
   const gap=Math.min(100,now-last);last=now;
   if(document.hidden)return;
   // Nothing moves once the music has stopped and the picture has settled.
   const most=Math.max(...level),state=`${style} ${cover.src} ${cover.complete}`;
   const quiet=!playing&&most<.004&&!(style==='Chaos'&&chaos.busy);
   if(quiet&&drawn===state)return;
   drawn=quiet?state:'';
   if(!waiting&&now-asked>15){waiting=true;asked=now;invoke<number[]>('spectrum').then(b=>target=b,()=>{}).finally(()=>waiting=false)}
   for(let i=0;i<64;i++){const to=(target[i]??0)/255;level[i]+=(to-level[i])*(1-Math.exp(-gap/(to>level[i]?28:still?320:150)))}
   if(!still){phase+=gap/1000*(.35+mean(0,32)*1.5);turn+=gap/1000*mean(0,64)*.12}
   if(before!==style){if(before==='Chaos')chaos.stop();before=style}
   if(style==='Chaos'){chaos.draw(now,gap,level,w,h,playing,still);return}
   
   ctx.clearRect(0,0,w,h);ctx.globalAlpha=1;
   ctx.fillStyle=ctx.strokeStyle=getComputedStyle(document.documentElement).getPropertyValue('--accent');
   const floor=h-190;if(style==='Bars')bars(floor);else if(style==='Bloom')bloom(floor);else waves(floor);
  }
  frame=requestAnimationFrame(draw);
  return ()=>{cancelAnimationFrame(frame);observer.disconnect();chaos.stop()};
 });
</script>
<section class="visual" aria-label="Visualizer" in:pop={{ms:320}} out:pop={{ms:200}}>
 <Scene movie="" {wall}/>
 <canvas bind:this={canvas} aria-hidden="true"></canvas>
 <button class="icon" title="Close visualizer" onclick={close}><ChevronDown size={24}/></button>
 <div class="styles" role="group" aria-label="Visualizer style">{#each styles as name (name)}<button aria-pressed={style===name} onclick={()=>choose(name)}>{name}</button>{/each}</div>
 {#if asking}
  <div class="warn" role="alertdialog" aria-modal="true" aria-labelledby="warn-title" aria-describedby="warn-text">
   <h2 id="warn-title">Flashing lights</h2>
   <p id="warn-text">Chaos fills the screen with warping bright colours and flips to negative with the beat. It may trigger seizures in people with photosensitive epilepsy.</p>
   <div><button type="button" onclick={()=>asking=null}>Cancel</button><button type="button" class="go" onclick={accept}>Show it</button></div>
  </div>
 {/if}
</section>
<style>
 .visual{position:fixed;inset:0;z-index:8;overflow:hidden;color:var(--on-art);background:var(--art-bg)}
 canvas{position:absolute;inset:0;width:100%;height:100%}
 .icon{position:absolute;top:calc(var(--title) + 12px);left:16px;width:44px;height:44px;color:var(--on-art)}
 .styles{position:absolute;top:calc(var(--title) + 12px);left:50%;translate:-50% 0;display:flex;gap:4px;padding:4px;border-radius:22px;background:rgb(13 12 13 / .5)}
 .styles button{height:36px;padding:0 16px;border-radius:18px;color:var(--art-soft);font-size:13px;font-weight:500;transition:background-color .2s,color .2s}
 .styles [aria-pressed=true]{background:rgb(248 246 247 / .2);color:var(--on-art)}
 .warn{position:absolute;top:50%;left:50%;translate:-50% -50%;width:min(360px,calc(100% - 32px));padding:24px;border-radius:var(--r-xl);background:rgb(13 12 13 / .94);text-align:center}
 .warn p{margin:8px 0 20px;color:var(--art-soft);font-size:14px;line-height:1.5}
 .warn div{display:flex;gap:8px}
 .warn button{flex:1;height:44px;border-radius:22px;color:var(--on-art);background:rgb(248 246 247 / .12);font-weight:500}
 .warn .go{color:var(--art-bg);background:var(--on-art)}
 @media(hover:hover){.icon:hover{background:rgb(248 246 247 / .14)}.styles button:hover{color:var(--on-art)}}
</style>
