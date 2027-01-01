// The smoothing and scaling of cava, after cavacore by Karl Stavestrand (MIT licence), with cava's own defaults.
const NOISE=.77;
// Kept between uses, so the bars have the right height from the first moment on.
let sens=1,first=true;

/** Turns the engine's bands into cava's bars, 0 to 1. Call it once for every frame. */
export function smoother(count:number){
 const fall=new Float32Array(count),mem=new Float32Array(count),peak=new Float32Array(count),last=new Float32Array(count),out=new Float32Array(count);
 let rate=75;
 return (bands:number[],ms:number)=>{
  rate+=(Math.min(1000/Math.max(ms,1),rate*4)-rate)/64;
  const pace=66/rate,gravity=pace**2.5*2/NOISE,hold=NOISE/pace**.1;
  let over=false,sound=false;
  for(let i=0;i<count;i++){
   let v=(bands[i]??0)/1e5*sens;if(v)sound=true;
   if(v<last[i]){v=Math.max(0,peak[i]*(1-fall[i]**2*gravity));fall[i]+=.028}
   else{peak[i]=v;fall[i]=0}
   last[i]=v;mem[i]=mem[i]*hold+v;
   if(mem[i]>1){over=true;mem[i]=1}
   out[i]=mem[i];
  }
  if(over){sens*=1-.02*pace;first=false}
  else if(sound)sens*=(1+.001*pace)*(first?1+.1*pace:1);
  return out;
 };
}
