<script module lang="ts">
 import {relief} from './relief';
 const styles=['Cava','Galaxy','Waves','Tunnel','Neon'] as const;
 const flashes=(name:string)=>name==='Neon';
 // Kept while the app runs, so the visuals are there at once when they are opened again.
 let kept:typeof styles[number]|undefined;
 const cover=new Image();cover.crossOrigin='anonymous';
 let depth:ReturnType<typeof relief>|undefined;
</script>
<script lang="ts">
 // Pictures drawn from the sound that is playing, asked from the engine for every frame.
 import {onMount} from 'svelte';
 import {ChevronDown} from '@lucide/svelte';
 import {invoke} from '@tauri-apps/api/core';
 import {smoother} from './cava';
 import {AROUND,LINGERS} from './relief';
 import {art,getSetting,largeArt,setting,type Track} from './library';
 import {calm} from './motion';
 import {party} from './party';
 let {track,playing,close}:{track:Track,playing:boolean,close:()=>void}=$props();
 let style=$state(kept);
 // Neon flashes, so the first switch to it asks. The answer is kept and it does not ask again.
 let warned=false,asking=$state<typeof styles[number]|null>(null);
 function choose(name:typeof styles[number]){
  if(flashes(name)&&!warned){asking=name;return}
  asking=null;style=kept=name;void setting('visual',name);
 }
 function accept(){const name=asking;warned=true;void setting('visual-warned','yes');if(name)choose(name)}
 let canvas:HTMLCanvasElement,section:HTMLElement;
 $effect(()=>{const src=art(track)?largeArt(track):'';if(cover.getAttribute('src')!==src)cover.src=src});
 onMount(()=>{
  void Promise.all([getSetting('visual'),getSetting('visual-warned')]).then(([v,seen])=>{
   warned=seen==='yes';
   // Neon took Chaos's place.
   const known=styles.find(s=>s===(v==='Chaos'?'Neon':v));style=kept??=known&&(!flashes(known)||warned)?known:'Cava';
  });
  const ctx=canvas.getContext('2d')!,still=calm();
  const level=new Float32Array(64),ring=new Float32Array(AROUND);
  let target:number[]=[],bands:number[]=[],asked=0,waiting=false,frame=0,last=0,phase=0,turn=0,w=0,h=0,drawn='',quiet=0;
  let count=0,smooth=smoother(0),bars:Float32Array=new Float32Array(0),paint={accent:'',light:'',colours:[[0,0,0],[0,0,0]]};
  const bar=document.querySelector<HTMLElement>('footer')!,player={left:0,top:0,tall:0};let roof=0;
  const size=()=>{
   const d=devicePixelRatio;w=canvas.clientWidth;h=canvas.clientHeight;canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);ctx.setTransform(d,0,0,d,0,0);drawn='';
   // Where the player will be: it is centred, and still sliding in when this is first asked.
   player.left=(w-bar.offsetWidth)/2;player.top=bar.offsetTop;player.tall=bar.offsetHeight;
   roof=(parseFloat(getComputedStyle(section).getPropertyValue('--title'))||0)+8;
  };
  const neon=party(canvas,ctx);let before:typeof style=style;
  const observer=new ResizeObserver(size);observer.observe(canvas);observer.observe(bar);size();
  // The style buttons above stay clear.
  const top=104;
  const mean=(from:number,to:number)=>{let sum=0;for(let i=from;i<to;i++)sum+=level[i];return sum/(to-from)};
  // As cava draws in stereo: lows in the middle, and the left speaker mirrored on the left.
  const at=(i:number)=>bars[i<count?count-1-i:i];
  function cava(){
   const n=count*2,step=24,x0=Math.round((w-n*step+8)/2),edge=10;
   // One graph standing on the window's bottom edge, with the player cut out of it.
   ctx.save();ctx.beginPath();ctx.rect(0,0,w,h);
   ctx.rect(player.left-edge,player.top-edge,w-2*(player.left-edge),player.tall+2*edge);ctx.clip('evenodd');
   ctx.beginPath();
   for(let i=0;i<n;i++){const tall=Math.max(2,at(i)*(h-roof));ctx.rect(x0+i*step,h-tall,16,tall)}
   ctx.fill();ctx.restore();
  }
  // The bars as one closed, rounded line.
  function round(){
   const n=count*2;
   for(let i=0;i<AROUND;i++){
    const p=(i+.5)/AROUND*n-.5,k=Math.floor(p),t=p-k,v=(j:number)=>at((k+j+n)%n);
    ring[i]=((1-t)**3*v(-1)+(3*t**3-6*t*t+4)*v(0)+(-3*t**3+3*t*t+3*t+1)*v(1)+t**3*v(2))/6;
   }
  }
  function disc(x:number,y:number,r:number){
   ctx.save();ctx.beginPath();ctx.arc(x,y,r,0,7);ctx.clip();
   if(cover.complete&&cover.naturalWidth){const s=Math.min(cover.naturalWidth,cover.naturalHeight);ctx.drawImage(cover,(cover.naturalWidth-s)/2,(cover.naturalHeight-s)/2,s,s,x-r,y-r,2*r,2*r)}
   else{ctx.globalAlpha=.22;ctx.fill()}
   ctx.restore();
  }
  // Any CSS colour as red, green and blue from 0 to 1.
  const rgb=(colour:string)=>{const c=new OffscreenCanvas(1,1).getContext('2d')!;c.fillStyle=colour;c.fillRect(0,0,1,1);return [...c.getImageData(0,0,1,1).data].slice(0,3).map(v=>v/255)};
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
   if(document.hidden||!style)return;
   // Nothing moves once the music has stopped and the picture has settled.
   const own=style!=='Waves'&&style!=='Neon',most=own?Math.max(0,...bars):Math.max(...level),state=`${style} ${cover.src} ${cover.complete}`;
   quiet=playing||most>=.004||(style==='Neon'&&neon.busy)?0:quiet+gap/1000;
   if(quiet>LINGERS&&drawn===state)return;
   drawn=quiet>LINGERS?state:'';
   if(before!==style){if(before==='Neon')neon.stop();before=style}
   const n=style==='Cava'?Math.max(1,Math.floor((w-8)/48)):32;
   if(own&&n!==count){count=n;smooth=smoother(n*2);bands=[]}
   if(!waiting&&now-asked>(own?5:15)){
    waiting=true;asked=now;
    (own?invoke<number[]>('cava',{bars:n}).then(b=>{if(n===count)bands=b}):invoke<number[]>('spectrum').then(b=>target=b)).catch(()=>{}).finally(()=>waiting=false);
   }
   if(!own){
    for(let i=0;i<64;i++){const to=(target[i]??0)/255;level[i]+=(to-level[i])*(1-Math.exp(-gap/(to>level[i]?28:still?320:150)))}
    if(!still)phase+=gap/1000*(.35+mean(0,32)*1.5);
    // It smears its own last picture, so the canvas is not cleared for it.
    // Waves stand in while Neon is being got ready, so the screen is never stuck.
    if(style==='Neon'&&!neon.preparing()){neon.draw(now,gap,level,w,h,playing,still,track.id);return}
   }
   const css=getComputedStyle(section),accent=css.getPropertyValue('--accent'),light=css.getPropertyValue('--on-art');
   ctx.clearRect(0,0,w,h);ctx.globalAlpha=1;ctx.fillStyle=accent;
   if(!own){
    waves(h-190);
    if(style==='Neon'){ctx.globalAlpha=.7;ctx.fillStyle=light;ctx.font='14px system-ui';ctx.textAlign='center';ctx.fillText('Getting Neon ready… only needed the first time',w/2,h*.3)}
    return;
   }
   bars=smooth(bands,gap);
   if(style==='Cava'){ctx.fillStyle=light;cava();return}
   if(paint.accent!==accent||paint.light!==light)paint={accent,light,colours:[rgb(accent),rgb(light)]};
   round();
   if(depth===undefined)depth=relief();
   if(!depth){cava();return}
   if(depth.canvas.parentNode!==section)section.prepend(depth.canvas);
   depth.hear(ring,gap/1000);
   const low=ring[AROUND/2],view={w,h,still,turn,accent:paint.colours[0],light:paint.colours[1],picture:cover};
   if(!still&&playing)turn+=gap/1000*(.05+low*.2);
   const x=w/2,y=(top+player.top)/2,tall=player.top-top;
   if(style==='Galaxy'){depth.draw(style,{...view,x,y,inner:0,room:Math.min(w*.48,tall*1.1)});return}
   const r=Math.max(40,tall*.17)*(1+low*.08);
   depth.draw('Tunnel',{...view,x,y,inner:r*1.14,room:0});disc(x,y,r);
  }
  frame=requestAnimationFrame(draw);
  return ()=>{cancelAnimationFrame(frame);observer.disconnect();neon.stop();depth?.canvas.remove()};
 });
</script>
<section class="visual" aria-label="Visualizer" bind:this={section} data-style={style}>
 <canvas bind:this={canvas} aria-hidden="true"></canvas>
 <button class="icon" title="Close visualizer" onclick={close}><ChevronDown size={24}/></button>
 <div class="styles" role="group" aria-label="Visualizer style">{#each styles as name (name)}<button aria-pressed={style===name} onclick={()=>choose(name)}>{name}</button>{/each}</div>
 {#if asking}
  <div class="warn" role="alertdialog" aria-modal="true" aria-labelledby="warn-title" aria-describedby="warn-text">
   <h2 id="warn-title">Flashing lights</h2>
   <p id="warn-text">Neon fills the screen with warping bright colours and pulses with the beat. It may trigger seizures in people with photosensitive epilepsy.</p>
   <div><button type="button" onclick={()=>asking=null}>Cancel</button><button type="button" class="go" onclick={accept}>Show it</button></div>
  </div>
 {/if}
</section>
<style>
 .visual{position:absolute;inset:0}
 .visual :global(canvas){position:absolute;inset:0;width:100%;height:100%}
 .visual:is([data-style=Cava],[data-style=Waves],[data-style=Neon])>:global(.relief){display:none}
 /* Light shows up against the dark. */
 .visual:is([data-style=Galaxy],[data-style=Tunnel]){background:rgb(13 12 13 / .55)}
 .icon{position:absolute;top:calc(var(--title) + 12px);left:16px;width:44px;height:44px;color:var(--on-art)}
 .styles{position:absolute;top:calc(var(--title) + 12px);left:50%;translate:-50% 0;display:flex;gap:4px;padding:4px;border-radius:22px;background:rgb(13 12 13 / .5)}
 /* Bars pass behind these, so they are darker. */
 [data-style=Cava] :is(.styles,.icon){background:rgb(13 12 13 / .82)}
 .styles button{height:36px;padding:0 16px;border-radius:18px;color:var(--art-soft);font-size:13px;font-weight:500;transition:background-color .2s,color .2s}
 .styles [aria-pressed=true]{background:rgb(248 246 247 / .2);color:var(--on-art)}
 .warn{position:absolute;top:50%;left:50%;translate:-50% -50%;width:min(360px,calc(100% - 32px));padding:24px;border-radius:var(--r-xl);background:rgb(13 12 13 / .94);text-align:center}
 .warn p{margin:8px 0 20px;color:var(--art-soft);font-size:14px;line-height:1.5}
 .warn div{display:flex;gap:8px}
 .warn button{flex:1;height:44px;border-radius:22px;color:var(--on-art);background:rgb(248 246 247 / .12);font-weight:500}
 .warn .go{color:var(--art-bg);background:var(--on-art)}
 @media(hover:hover){.icon:hover{background:rgb(248 246 247 / .14)}.styles button:hover{color:var(--on-art)}}
</style>
