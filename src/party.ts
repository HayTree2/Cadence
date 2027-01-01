// The "Chaos" visualizer: made to prod rather than to please. Loose circles, stabs, wires
// and static blink on and off all over, each on its own clock, and the hard hits jolt the picture in
// a different way every time. Nothing is centred or evenly spaced. When the song suddenly drops
// away it turns slow and soft, then slams back.
type Bit={kind:number,x:number,y:number,size:number,age:number,life:number,turn:number,spin:number,squash:number,lean:number,
 hue:number,band:number,every:number,on:number,phase:number,move:number,n:number,deep:number,odd:number[]};
const MOST=40;
/** The whole picture is never flipped more often than this, to stay under three flashes a second. */
const FLIP_GAP=340;
// Hues that fight each other, worn a few at a time.
const SETS=[[278,132,190],[315,88,222],[12,196,58],[255,325,160]];

export function party(canvas:HTMLCanvasElement,ctx:CanvasRenderingContext2D){
 let bits:Bit[]=[];
 let usual=0,beatAt=0,flippedAt=0,flipped=false,beat=.5,owed=0,warp=0,set=0;
 // `drive` is how fast and loud the song is (0 to 1); `wild` builds up while it stays that way.
 let now4=0,peak=0,drive=.3,wild=0,calm=0,dropped=false;
 // The jolt in progress, and when it ends.
 let jolt=0,joltEnds=0,px=.5,py=.5;
 const gaps:number[]=[];
 // Loose circles. Each lives a moment wherever it lands, then turns up somewhere else; together they make nothing.
 const dots=Array.from({length:48},()=>({x:0,y:0,r:0,hue:0,left:0,band:0}));
 // A mood is the rules of the moment. It is thrown out without warning and another made up.
 let mood={kinds:[1,2,3,4,5],big:1,blink:1,smear:true,spin:1},moodEnds=0,frozen=0;
 const any=(to:number)=>Math.random()*to;
 const either=()=>any(2)-1;
 const colour=(hue:number,a=1,light=62)=>`hsl(${hue+calm*40} ${96-calm*45}% ${light+calm*10}% / ${a})`;

 function change(now:number,w:number,h:number){
  const all=[1,2,3,3,4,5].sort(()=>Math.random()-.5),sort=Math.floor(any(6));
  mood={kinds:all.slice(0,1+Math.floor(any(3))),big:1,blink:1,smear:Math.random()<.7,spin:1};
  if(sort===0){mood.big=3.2;bits=bits.slice(-3)}                 // a few enormous things
  else if(sort===1){mood.big=.4;for(let i=0;i<40;i++)add(w,h,.2)} // a swarm of tiny ones
  else if(sort===2){mood.blink=.35}                              // everything stutters
  else if(sort===3){mood.spin=9}                                 // everything whirls
  else if(sort===4){bits=[];for(let i=0;i<5;i++)add(w,h,1)}       // wiped, and started again
  set=Math.floor(any(SETS.length));moodEnds=now+700+any(any(4200));
 }

 function add(w:number,h:number,power:number,kind?:number){
  const least=Math.min(w,h),pick=Math.random();
  const k=kind??mood.kinds[Math.floor(pick*mood.kinds.length)];
  // Mostly small, now and then enormous.
  const size=least*(.025+any(1)**3*.24+power*.04+wild*.02)*mood.big;
  bits.push({kind:k,x:any(w),y:any(h),size,age:0,life:(500+any(2200))*(1.6-drive*.7),turn:any(6.3),spin:either()*.002*(any(1)**2*3)*mood.spin,
   squash:.35+any(.85),lean:either()*.7,hue:SETS[set][Math.floor(any(3))]+either()*18,band:Math.floor(any(64)),
   // How it blinks: how long a cycle is, how much of it is lit, and where in it this one starts.
   every:(70+any(any(520)))*mood.blink,on:.3+any(.65),phase:any(1000),move:Math.floor(any(4)),n:Math.floor(any(1000)),deep:.08+any(.42),
   odd:Array.from({length:16},either)});
  if(bits.length>MOST)bits.shift();
 }

 function shape(b:Bit,s:number,v:number,w:number,h:number,still:boolean){
  const shake=still?0:1;
  if(b.kind===1){
   // A stab: a long sharp point that shoots out and draws back.
   const t=b.age%420/420,long=s*(2+v*5)*Math.sin(t*Math.PI)**.4,thin=s*.14;
   ctx.fillStyle=colour(b.hue);ctx.beginPath();ctx.moveTo(-long,-thin);ctx.lineTo(long*.9,0);ctx.lineTo(-long,thin);ctx.closePath();ctx.fill();
   ctx.strokeStyle=colour(b.hue+150);ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(-long,0);ctx.lineTo(long*1.25,0);ctx.stroke();
  }else if(b.kind===2){
   // A live wire, never the same twice.
   ctx.strokeStyle=colour(b.hue,1,72);ctx.lineWidth=2+v*7;ctx.beginPath();
   let y=0;
   for(let i=0;i<=22;i++){y+=(b.odd[i%16]*.5+either()*shake*(.3+v))*s*.35;ctx.lineTo((i/22-.5)*s*6,y*(i%2?1:-.4))}
   ctx.stroke();
  }else if(b.kind===3){
   // Broken lumps of ring, each knocked off the middle of the last.
   for(let l=0;l<4;l++){
    const r=s*(1.2-l*.26)*(1+v*.35),from=b.odd[l]*6+b.age*b.odd[l+4]*.004;
    ctx.strokeStyle=colour(b.hue+l*38,.9);ctx.lineWidth=2+b.odd[l+8]*b.odd[l+8]*s*.14;
    ctx.beginPath();ctx.ellipse(b.odd[l+2]*s*.4,b.odd[l+6]*s*.4,r,r*(.5+Math.abs(b.odd[l+10])),b.odd[l+3],from,from+2+Math.abs(b.odd[l+12])*3.5);ctx.stroke();
   }
  }else if(b.kind===4){
   // A patch of static.
   for(let i=0;i<26;i++){
    ctx.fillStyle=colour(b.hue+(i%3)*90,1,40+any(50));
    ctx.fillRect((b.odd[i%16]+either()*.25*shake)*s*1.6,(b.odd[(i*5)%16]+either()*.25*shake)*s*.8,2+any(s*.5),2+any(s*.1));
   }
  }else{
   // A burst of spokes, none the same length.
   ctx.strokeStyle=colour(b.hue,1,70);
   for(let i=0;i<16;i++){
    const a=i/16*Math.PI*2+b.odd[i]*.35,far=s*(.5+Math.abs(b.odd[(i+7)%16])*1.7+v);
    ctx.lineWidth=1+Math.abs(b.odd[(i+3)%16])*5;ctx.beginPath();ctx.moveTo(Math.cos(a)*s*.2,Math.sin(a)*s*.2);ctx.lineTo(Math.cos(a)*far,Math.sin(a)*far);ctx.stroke();
   }
  }
 }

 function paint(b:Bit,level:Float32Array,w:number,h:number,still:boolean){
  // Off for part of each cycle, which is what makes the screen twitch.
  if(!still&&(b.age+b.phase)%b.every>b.every*b.on)return;
  const t=b.age/b.life,v=level[b.band];
  const size=b.move===0?Math.min(1,b.age/90)*(1+Math.max(0,1-b.age/220)*.6)       // pops up
   :b.move===1?2.6-2.1*Math.min(1,t*1.6)                                           // big to small
   :b.move===2?.3+t*1.7                                                            // swells
   :[.5,1.5,.8,2,1.1][Math.floor(b.age/110+b.n)%5];                                // jumps about
  const jitter=still?0:v*v*22+wild*4;
  ctx.save();
  ctx.translate(b.x+either()*jitter,b.y+either()*jitter);
  ctx.rotate(b.turn+(still?0:b.age*b.spin));ctx.transform(1,0,b.lean,b.squash,0,0);
  ctx.globalAlpha=Math.min(1,(1-t)*4)*(1-calm*.45);
  shape(b,b.size*(still?1:size),v,w,h,still);
  ctx.restore();
 }

 // The circles are dealt out among the other shapes, so some land behind them and some in front.
 function sprinkle(layer:number,layers:number,gap:number,level:Float32Array,w:number,h:number,playing:boolean,still:boolean){
  const least=Math.min(w,h),many=Math.min(dots.length,Math.round(8+drive*24+wild*12)*(1-calm*.6));
  for(let i=layer;i<many;i+=layers){
   const d=dots[i];
   if(playing)d.left-=gap;
   if(d.left<=0){d.x=any(w);d.y=any(h);d.r=least*(.004+any(1)**3*.018);d.hue=SETS[set][Math.floor(any(3))]+either()*30;d.band=Math.floor(any(64));d.left=60+any(any(800))}
   const v=level[d.band],shake=still?0:v*v*18;
   ctx.fillStyle=colour(d.hue,.8-calm*.35,55+v*25);ctx.beginPath();ctx.arc(d.x+either()*shake,d.y+either()*shake,d.r*(1+(still?0:v*1.6)),0,7);ctx.fill();
  }
 }

 function unflip(){flipped=false;canvas.style.filter=''}
 /** The whole picture leans, stretches or turns, and snaps back when the jolt is over. */
 function bend(){canvas.style.transform=`scale(${1.12+any(.35)},${1.12+any(.35)}) rotate(${either()*7}deg) skew(${either()*9}deg,${either()*5}deg)`}
 function flip(now:number){
  if(now-flippedAt<FLIP_GAP)return;
  flippedAt=now;flipped=!flipped;canvas.style.filter=flipped?'invert(1)':'';
 }
 /** The last picture, dragged toward a wandering point and bent, so everything smears. */
 function smear(gap:number){
  const cw=canvas.width,ch=canvas.height,step=gap/16.7,rough=1-calm;
  const x=cw*(.5+Math.sin(warp*.31)*.35),y=ch*(.5+Math.cos(warp*.47)*.35),zoom=1+(Math.sin(warp*.9)*.012+.006+drive*.008)*step;
  const strips=18,tall=ch/strips,bend=cw*(.002+drive*.006)*rough;
  ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=.8;
  ctx.translate(x,y);ctx.rotate(Math.sin(warp*.7)*.012*step*rough);ctx.scale(zoom,zoom);
  for(let i=0;i<strips;i++)ctx.drawImage(canvas,0,i*tall,cw,tall+1,-x+Math.sin(i*1.7+warp*3)*Math.sin(i*.4-warp)*bend*2.5,-y+i*tall,cw,tall+1);
  ctx.restore();
 }
 /** One of several ways of hitting the picture itself. */
 function shove(w:number,h:number){
  const cw=canvas.width,ch=canvas.height;
  ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=1;
  if(jolt===1){
   // Bands jump sideways.
   for(let i=0;i<7;i++){const y=Math.floor(any(ch)),tall=Math.floor(6+any(ch/7));ctx.drawImage(canvas,0,y,cw,tall,either()*cw*.12,y,cw,tall)}
  }else if(jolt===2){
   // One side becomes the mirror of the other, split off centre.
   const at=Math.round(cw*(.3+px*.4));
   ctx.translate(at*2,0);ctx.scale(-1,1);ctx.drawImage(canvas,0,0,at,ch,0,0,at,ch);
  }else if(jolt===3){
   // A lunge at one spot.
   ctx.globalAlpha=.75;ctx.translate(px*cw,py*ch);ctx.scale(1.16,1.16);ctx.drawImage(canvas,-px*cw,-py*ch);
  }else if(jolt===4){
   // Pieces turn up where they do not belong.
   for(let i=0;i<5;i++){const bw=cw*(.08+any(.2)),bh=ch*(.05+any(.18));ctx.drawImage(canvas,any(cw-bw),any(ch-bh),bw,bh,any(cw-bw),any(ch-bh),bw*(.6+any(1)),bh*(.6+any(1)))}
  }
  ctx.restore();
 }

 return {
  get busy(){return bits.length>0||flipped},
  /** Leaves the canvas as the other styles expect it. */
  stop(){unflip();canvas.style.transform='';bits=[];now4=peak=calm=wild=owed=0;dropped=false},
  draw(now:number,gap:number,level:Float32Array,w:number,h:number,playing:boolean,still:boolean){
   // A freeze: the picture sticks, like a skipping record.
   if(playing&&now<frozen)return;
   let bass=0,all=0;
   for(let i=0;i<8;i++)bass+=level[i]/8;
   for(let i=0;i<64;i++)all+=level[i]/64;
   if(playing){
    now4+=(all+bass-now4)*(1-Math.exp(-gap/420));
    peak=Math.max(peak*Math.exp(-gap/30000),now4);
   }
   // A sudden fall from the loud part is the drop; coming back up from it is the slam.
   if(!dropped&&peak>.25&&now4<peak*.6)dropped=true;
   else if(dropped&&now4>peak*.78){dropped=false;calm=0;for(let i=0;i<24;i++)add(w,h,1);if(!still)flip(now)}
   calm+=((dropped?1:0)-calm)*(1-Math.exp(-gap/(dropped?600:90)));
   const tempo=Math.min(1,Math.max(0,(.75-beat)/.4)),energy=Math.min(1,Math.max(0,(now4-.25)/.7));
   drive+=((playing?tempo*.45+energy*.55:0)-drive)*(1-Math.exp(-gap/900));
   wild+=((playing&&!dropped&&drive>.5?1:0)-wild)*(1-Math.exp(-gap/(drive>.5?9000:2500)));

   if(playing&&bass>.14&&bass>usual*1.12+.015&&now-beatAt>150){
    const since=now-beatAt,power=Math.min(1,(bass-usual)*3.5+all*.6);
    beatAt=now;
    if(since<1500){gaps.push(since);if(gaps.length>8)gaps.shift();beat=[...gaps].sort((a,b)=>a-b)[gaps.length>>1]/1000}
    for(let i=dropped?1:Math.round(1+power*(2+drive*6)+wild*2);i>0;i--)add(w,h,power);
    // Now and then the colours change, never on a count you could learn.
    if(!dropped&&now>moodEnds)change(now,w,h);
    if(!still&&!dropped&&drive>.35&&Math.random()<.07*(1+wild))frozen=now+60+any(any(220));
    if(!still&&!dropped&&drive>.4&&Math.random()<.16+power*.2){bend();joltEnds=now+50+any(130);jolt=jolt||0}
    if(!still&&!dropped&&drive>.4){
     // Some hits only shove one thing; others shove the whole picture, each in a different way.
     if(Math.random()<.35+power*.4){jolt=1+Math.floor(any(4));joltEnds=now+40+any(90);px=Math.random();py=Math.random()}
     else if(bits.length){const b=bits[Math.floor(any(bits.length))];b.size*=1.9;b.x+=either()*w*.15;b.y+=either()*h*.15}
     if(drive>.55&&(power>.6||Math.random()<.18*(1+wild)))flip(now);
    }
   }
   usual+=(bass-usual)*(1-Math.exp(-gap/220));
   // They also arrive between the beats, in uneven spurts.
   if(playing){
    owed+=gap/1000*(dropped?2:3+drive*14+wild*6)*any(2);
    while(owed>=1){owed--;add(w,h,all*.5)}
    warp+=gap/1000*(.4+drive*1.8);
   }
   if(!playing&&flipped)unflip();
   if(dropped&&flipped)unflip();

   ctx.globalCompositeOperation='source-over';ctx.globalAlpha=1;
   if(playing&&!still&&mood.smear)smear(gap);
   ctx.fillStyle=`hsl(${SETS[set][0]+calm*60} ${55-calm*25}% ${5+calm*5}% / ${still?.5:.34-calm*.2})`;ctx.fillRect(0,0,w,h);
   ctx.lineCap=ctx.lineJoin='round';
   const layers=bits.length+1;
   sprinkle(0,layers,gap,level,w,h,playing,still);
   bits.forEach((b,i)=>{if(playing)b.age+=gap;if(calm>0)b.y-=gap*.02*calm;if(b.age<b.life)paint(b,level,w,h,still);sprinkle(i+1,layers,gap,level,w,h,playing,still)});
   bits=bits.filter(b=>b.age<b.life);
   if(!still&&!dropped&&playing&&now<joltEnds)shove(w,h);
   else if(canvas.style.transform){canvas.style.transform='';jolt=0}
  },
 };
}
