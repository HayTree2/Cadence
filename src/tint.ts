// The colour a cover is remembered by: its strongest hue, at a lightness that reads well as an accent.
const known=new Map<string,string>();
export async function coverColor(url:string){
 const old=known.get(url);if(old!=null)return old;
 const image=new Image();image.crossOrigin='anonymous';image.src=url;
 try{await image.decode()}catch{return ''}
 const size=40,canvas=document.createElement('canvas');canvas.width=canvas.height=size;
 const ctx=canvas.getContext('2d',{willReadFrequently:true})!;ctx.drawImage(image,0,0,size,size);
 const color=strongest(ctx.getImageData(0,0,size,size).data);known.set(url,color);return color;
}
/** From RGBA pixels to a CSS colour. A cover without any colour gives a light grey. */
export function strongest(pixels:Uint8ClampedArray|number[]){
 const bins=Array.from({length:24},()=>({weight:0,a:0,b:0}));let total=0,count=0;
 const linear=(v:number)=>(v/=255)<=.04045?v/12.92:((v+.055)/1.055)**2.4;
 for(let i=0;i<pixels.length;i+=4){
  const r=linear(pixels[i]),g=linear(pixels[i+1]),b=linear(pixels[i+2]);count++;
  const l=Math.cbrt(.4122214708*r+.5363325363*g+.0514459929*b),m=Math.cbrt(.2119034982*r+.6806995451*g+.1073969566*b),s=Math.cbrt(.0883024619*r+.2817188376*g+.6299787005*b);
  const L=.2104542553*l+.793617785*m-.0040720468*s,A=1.9779984951*l-2.428592205*m+.4505937099*s,B=.0259040371*l+.7827717662*m-.808675766*s,C=Math.hypot(A,B);
  if(L<.22||L>.97||C<.035)continue;
  const weight=C**1.5,bin=bins[Math.floor((Math.atan2(B,A)/(2*Math.PI)+1)*24)%24];
  bin.weight+=weight;bin.a+=A*weight;bin.b+=B*weight;total+=weight;
 }
 if(total<count*.0004)return 'oklch(0.82 0 0)';
 // Neighbouring hues count together, so one colour split between two bins still wins.
 const near=(i:number)=>[bins[(i+23)%24],bins[i],bins[(i+1)%24]],sum=(i:number,k:'weight'|'a'|'b')=>near(i).reduce((n,x)=>n+x[k],0);
 let best=0;for(let i=1;i<24;i++)if(sum(i,'weight')>sum(best,'weight'))best=i;
 const a=sum(best,'a')/sum(best,'weight'),b=sum(best,'b')/sum(best,'weight');
 return `oklch(0.74 ${Math.min(.15,Math.max(.07,Math.hypot(a,b))).toFixed(3)} ${((Math.atan2(b,a)*180/Math.PI+360)%360).toFixed(1)})`;
}
