const frequencies=[105,230,910,3600,14000];
let context:AudioContext|undefined;
let gains=[0,0,0,0,0];
const graphs=new Map<HTMLAudioElement,AudioNode[]>();

export function resumeWebAudio(){
 if(context?.state==='suspended')void context.resume().catch(()=>{});
}

export function setWebAudioGains(next:number[]){
 gains=[...next];
 for(const nodes of graphs.values()){
  const filters=nodes.slice(1,6) as BiquadFilterNode[];
  const headroom=nodes[6] as GainNode;
  filters.forEach((filter,i)=>filter.gain.setValueAtTime(gains[i],context?.currentTime||0));
  const boost=Math.max(0,...gains);
  headroom.gain.setValueAtTime(gains.some(Boolean)?10**(-boost/40):1,context?.currentTime||0);
 }
}

function sharedContext(){
 if(context)return context;
 context=new AudioContext();
 // Android may start the context suspended. A later gesture can then unlock media
 // already routed through the graph, for the whole lifetime of the context.
 for(const event of ['pointerdown','touchstart','keydown'])window.addEventListener(event,resumeWebAudio,{capture:true});
 context.addEventListener('statechange',resumeWebAudio);
 return context;
}

export function attachWebAudio(media:HTMLAudioElement){
 if(graphs.has(media))return;
 let ctx:AudioContext|undefined,source:MediaElementAudioSourceNode|undefined;
 const nodes:AudioNode[]=[];
 try{
  ctx=sharedContext();source=ctx.createMediaElementSource(media);nodes.push(source);
  const filters=frequencies.map((frequency,i)=>{
   const filter=ctx!.createBiquadFilter();filter.type=i===0?'lowshelf':'peaking';
   filter.frequency.value=frequency;filter.Q.value=1;return filter;
  });
  const headroom=ctx.createGain();
  const limiter=ctx.createDynamicsCompressor();
  limiter.threshold.value=20*Math.log10(.98);limiter.knee.value=0;limiter.ratio.value=20;
  limiter.attack.value=.003;limiter.release.value=.25;
  nodes.push(...filters,headroom,limiter);
  nodes.reduce((from,to)=>{from.connect(to);return to});
  limiter.connect(ctx.destination);
  graphs.set(media,nodes);setWebAudioGains(gains);resumeWebAudio();
 }catch{
  // createMediaElementSource takes over the element's output, so restore a direct
  // route if anything failed rather than leaving it silent.
  for(const node of nodes)try{node.disconnect()}catch{}
  if(ctx&&source)try{source.connect(ctx.destination)}catch{}
 }
}

export function detachWebAudio(media:HTMLAudioElement){
 const nodes=graphs.get(media);if(!nodes)return;
 graphs.delete(media);
 for(const node of nodes)try{node.disconnect()}catch{}
}
