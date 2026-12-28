<script lang="ts">
 // One canvas of drifting particles, capped at 30 fps. It holds still while another window is in use.
 let {kind,amount,area}:{kind:'Blossoms'|'Fireflies'|'Stars'|'Snow';amount:number;area:'page'|'bar'}=$props();
 let canvas:HTMLCanvasElement;
 $effect(()=>{
  const type=kind,count=Math.round(amount/100*(area==='bar'?28:type==='Stars'?120:70)),alpha=.35+amount/100*.55;
  const ctx=canvas.getContext('2d')!;let w=0,h=0,frame=0,last=0;
  const size=()=>{w=canvas.width=canvas.clientWidth;h=canvas.height=canvas.clientHeight};
  const observer=new ResizeObserver(size);observer.observe(canvas);size();
  const dots=Array.from({length:count},()=>({x:Math.random(),y:Math.random(),r:1+Math.random()*2.4,v:.4+Math.random(),p:Math.random()*6.28}));
  function draw(now:number){
   frame=requestAnimationFrame(draw);
   if(document.hidden||now-last<33)return;
   const step=Math.min(100,now-last)/1000;last=now;ctx.clearRect(0,0,w,h);
   for(const d of dots){
    d.p+=step*d.v;
    if(type==='Snow'||type==='Blossoms'){d.y+=step*d.v*(area==='bar'?.22:.045);d.x+=Math.sin(d.p)*step*.02;if(d.y>1.02){d.y=-.02;d.x=Math.random()}}
    else if(type==='Fireflies'){d.x=(d.x+Math.cos(d.p*.7)*step*.02+1)%1;d.y=(d.y+Math.sin(d.p)*step*.02+1)%1}
    const x=d.x*w,y=d.y*h;
    ctx.globalAlpha=type==='Stars'||type==='Fireflies'?alpha*(.35+.65*Math.abs(Math.sin(d.p))):alpha;
    ctx.fillStyle=type==='Blossoms'?'#f4a6c0':type==='Fireflies'?'#ffe58a':'#e8f1ff';
    ctx.beginPath();
    if(type==='Blossoms')ctx.ellipse(x,y,d.r*2.3,d.r*1.2,d.p,0,6.3);else ctx.arc(x,y,type==='Stars'?d.r*.6:d.r,0,6.3);
    ctx.fill();
   }
  }
  // The loop stops entirely in the background. Focus is read a moment later, as it moving
  // into an embedded video also fires blur.
  let wait=0;
  function run(){cancelAnimationFrame(frame);if(document.hasFocus())frame=requestAnimationFrame(draw)}
  const changed=()=>{clearTimeout(wait);wait=window.setTimeout(run,50)};
  addEventListener('focus',changed);addEventListener('blur',changed);
  frame=requestAnimationFrame(draw);changed();
  return ()=>{cancelAnimationFrame(frame);clearTimeout(wait);removeEventListener('focus',changed);removeEventListener('blur',changed);observer.disconnect()};
 });
</script>
<canvas bind:this={canvas} class={['particles',area]} aria-hidden="true"></canvas>
