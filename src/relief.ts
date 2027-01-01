// Galaxy and Tunnel: stars and rings moved by the sound of the last seconds, drawn by the graphics card.

/** Points around the sound: highs on the left speaker, lows in the middle, highs on the right one. */
export const AROUND=512;
/** Moments kept, and how many of them make a second. */
const KEPT=512,RATE=90;
/** How long a sound stays in sight, in seconds. */
export const LINGERS=3;
/** Rings in the tunnel, one every eight moments, points around each, and stars in the galaxy. */
const RINGS=32,SIDES=384,STARS=42000;

const vertex=`#version 300 es
precision highp float;
precision highp int;
uniform sampler2D past,cover;
uniform vec2 size,middle;
uniform vec3 accent,light;
uniform float clock,inner,room,turn,sharp,still,covered,halo;
uniform int kind;
out vec4 tint;
out float across;
const float TAU=6.2831853;
float heard(float u,float row){return texture(past,vec2(u,(row+.5)/${KEPT}.)).r;}
// The same with its edges rounded off, for curves instead of spikes.
float soft(float u,float row){
 float sum=0.;
 for(int i=-4;i<=4;i++)sum+=heard(u+float(i)*.018,row)*exp(-float(i*i)*.14);
 return pow(sum/4.55,.8);
}
// A number from 0 to 1 that stays the same for one star.
float luck(int n,int salt){
 uint x=uint(n)*1664525u+uint(salt)*1013904223u;x^=x>>16;x*=2246822519u;x^=x>>13;x*=3266489917u;x^=x>>16;
 return float(x>>8)/16777216.;
}
// A colour of the cover, lifted where it is too dark to see.
vec3 hue(vec2 at){
 vec3 c=textureLod(cover,at,floor(log2(float(textureSize(cover,0).x)))-3.).rgb;float most=max(c.r,max(c.g,c.b));
 return mix(accent,c*min(3.,.9/max(most,.05)),covered*.8*smoothstep(.06,.3,most));
}
void shine(vec3 c,float a){tint=vec4(c*a,a);}
void main(){
 vec2 at=vec2(0);across=0.;gl_PointSize=1.;
 if(kind==0){
  // A galaxy of three arms. A beat leaves the middle as a ring that throws the stars up.
  int n=gl_VertexID;
  if(n==0){
   float kick=smoothstep(.25,.95,heard(.5,clock));
   gl_PointSize=room*(.62+.3*kick)*sharp;
   shine(mix(hue(vec2(.5)),light,.55),.34+.3*kick);
   at=middle;
  }else{
   bool dust=n%7==0;
   float r=pow(luck(n,1),dust?.55:.85),arm=float(n%3);
   float stray=(luck(n,3)-.5)*pow(luck(n,4),1.5)*2.6*(1.-.45*r);
   float a=dust?luck(n,2)*TAU+turn*.7:arm*TAU/3.+r*4.+stray*.8+turn;
   float age=r*100.,wave=smoothstep(.25,.95,heard(.5,clock-age*(1.-still)));
   float voice=soft(.5+(luck(n,7)<.5?-.46:.46)*r,clock-age*.25*(1.-still));
   float reach=r*(1.+.1*wave);
   float lift=(luck(n,8)-.5)*((1.-r)*(1.-r)*.16+.025)-(luck(n,10)-.35)*(wave*wave*.2+voice*voice*.16)*(.35+r);
   // The stars at the very middle stay in the disc, or they would stand up as a streak.
   lift*=min(1.,r*4.);
   vec3 p=vec3(reach*cos(a),lift,reach*sin(a));
   // Seen from a little above the disc; the near side is bigger.
   float high=.48+.05*sin(turn*.6),near=p.z*cos(high)-p.y*sin(high),close=1./(1.-near*.3);
   at=middle+vec2(p.x,p.y*cos(high)+p.z*sin(high))*room*close;
   float big=pow(luck(n,11),6.);
   gl_PointSize=(2.3+8.*big)*(1.+1.2*wave+.7*voice)*close*sharp;
   vec3 c=hue(vec2(.5)+.38*vec2(cos(arm*2.1+r*3.),sin(arm*2.1+r*3.)));
   c=mix(c,light,clamp(smoothstep(.4,0.,r)+wave*wave*.6+big*.5,0.,1.));
   shine(c,(.5+.5*voice+.4*wave)*(1.-smoothstep(.82,1.02,r))*(dust?.5:1.)*(1.-.45*big));
  }
 }else if(kind==1){
  // A tunnel of rings flying past: each one keeps the shape the sound had when it left the middle. The first is what is heard now.
  int n=gl_InstanceID;
  float a=float(gl_VertexID>>1)/${SIDES}.;across=(gl_VertexID&1)==0?-1.:1.;
  float newest=floor(clock/8.)*8.;
  float row=n==0?clock:newest-float(n-1)*8.,age=clock-row;
  if(still>.5){age=float(n)*8.;row=clock-age;}
  float t=min(age/${RINGS*8}.,1.),z=1.-t*.92;
  float lobe=abs(fract(a*3.)-.5)*2.,loud=soft(.5+lobe*.44,row);
  float angle=a*TAU+turn+t*2.6;
  float wide=(1.1+3.2*loud*loud+(n==0?1.:0.))/pow(z,.75)*(halo>0.?4.5:1.);
  at=middle+(inner*(1.+loud*loud*.75)/z+across*wide)*vec2(cos(angle),sin(angle));
  float turns=row*.018;
  vec3 c=mix(hue(vec2(.5)+.36*vec2(cos(turns),sin(turns))),light,clamp(loud*loud*loud*.9+(n==0?.3:0.),0.,1.));
  float fade=smoothstep(1.,.5,t)*(n==0?1.:smoothstep(0.,.02,t));
  shine(c,(.28+.72*loud)*fade*(halo>0.?.13:1.));
 }else{
  // Streaks of light rushing past between the rings.
  int n=gl_VertexID>>1;
  float t=fract(luck(n,1)+clock/${RINGS*8}.*(1.-still)),tail=t-float(gl_VertexID&1)*.05*(1.-still)-.004;
  float angle=luck(n,2)*TAU+turn*.5,far=inner*(1.15+luck(n,3)*2.2);
  at=middle+far/(1.-max(tail,0.)*.94)*vec2(cos(angle),sin(angle));
  float loud=heard(.5,clock);
  shine(mix(hue(vec2(luck(n,4),luck(n,5))),light,.6),(gl_VertexID&1)==1?0.:smoothstep(0.,.25,t)*(1.-t)*(.35+.9*loud));
 }
 gl_Position=vec4(at/size*vec2(2,-2)+vec2(-1,1),0,1);
}`;
const fragment=`#version 300 es
precision highp float;
precision highp int;
uniform int kind;
in vec4 tint;
in float across;
out vec4 ink;
void main(){
 float soft=1.;
 // Stars are round and fade to their edges; rings fade to both sides.
 if(kind==0){float d=length(gl_PointCoord*2.-1.);soft=max(0.,1.-d);soft*=soft;}
 else if(kind==1)soft=1.-smoothstep(0.,1.,abs(across));
 ink=tint*soft;
}`;

/** Draws on a canvas of its own, which stays ready while the app runs. Null where the graphics card cannot be used. */
export function relief(){
 const canvas=document.createElement('canvas'),gl=canvas.getContext('webgl2',{antialias:true});
 if(!gl)return null;
 canvas.className='relief';canvas.ariaHidden='true';
 const row=new Float32Array(AROUND),before=new Float32Array(AROUND);
 let clock=0,at:Record<string,WebGLUniformLocation|null>={},past:WebGLTexture|null,cover:WebGLTexture|null,shown='',covered=0;
 const prepare=()=>{
  const program=gl.createProgram();
  for(const [type,text] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]] as const){
   const shader=gl.createShader(type)!;gl.shaderSource(shader,text);gl.compileShader(shader);gl.attachShader(program,shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)){if(gl.isContextLost())return;throw Error([gl.getProgramInfoLog(program),...gl.getAttachedShaders(program)!.map(s=>gl.getShaderInfoLog(s))].join('\n'))}
  gl.useProgram(program);
  at=Object.fromEntries(['past','cover','size','middle','clock','inner','room','turn','sharp','still','kind','accent','light','covered','halo'].map(n=>[n,gl.getUniformLocation(program,n)]));
  past=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,past);gl.texStorage2D(gl.TEXTURE_2D,1,gl.R16F,AROUND,KEPT);
  for(const side of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,side,gl.LINEAR);
  cover=gl.createTexture();shown='';covered=0;
  gl.uniform1i(at.past,0);gl.uniform1i(at.cover,1);gl.enable(gl.BLEND);
 }
 canvas.addEventListener('webglcontextlost',e=>e.preventDefault());canvas.addEventListener('webglcontextrestored',prepare);prepare();
 return {canvas,
  /** Adds what is heard now. Rows are evenly spaced in time, whatever the screen's frame rate is. */
  hear(now:Float32Array,seconds:number){
   const from=clock,to=clock+seconds*RATE;
   gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,past);
   for(let n=Math.floor(from)+1;n<=to;n++){
    const share=(n-from)/(to-from);
    for(let i=0;i<AROUND;i++)row[i]=before[i]+(now[i]-before[i])*share;
    gl.texSubImage2D(gl.TEXTURE_2D,0,0,n%KEPT,AROUND,1,gl.RED,gl.FLOAT,row);
   }
   before.set(now);clock=to;
  },
  draw(kind:'Galaxy'|'Tunnel',view:{w:number,h:number,x:number,y:number,inner:number,room:number,turn:number,still:boolean,accent:number[],light:number[],picture:HTMLImageElement}){
   const d=devicePixelRatio,w=Math.round(view.w*d),h=Math.round(view.h*d),{picture}=view;
   if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
   if(picture.src!==shown&&picture.complete){
    shown=picture.src;covered=picture.naturalWidth?1:0;
    if(covered){gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,cover);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,picture);gl.generateMipmap(gl.TEXTURE_2D)}
   }
   gl.viewport(0,0,w,h);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
   gl.uniform2f(at.size,view.w,view.h);gl.uniform2f(at.middle,view.x,view.y);gl.uniform1f(at.inner,view.inner);gl.uniform1f(at.room,view.room);
   // One row back: the newest one is only reached at the next frame. Whole turns of the texture keep the number small.
   gl.uniform1f(at.clock,(clock-1)%KEPT+KEPT);gl.uniform1f(at.turn,view.turn);gl.uniform1f(at.still,view.still?1:0);gl.uniform1f(at.covered,covered);
   gl.uniform3fv(at.accent,view.accent);gl.uniform3fv(at.light,view.light);
   gl.uniform1f(at.sharp,d);gl.blendFunc(gl.ONE,gl.ONE);
   if(kind==='Galaxy'){gl.uniform1i(at.kind,0);gl.drawArrays(gl.POINTS,0,STARS);return}
   gl.uniform1i(at.kind,2);gl.drawArrays(gl.LINES,0,900);
   // Each ring twice: wide and faint for its glow, then its bright core.
   gl.uniform1i(at.kind,1);
   for(const halo of [1,0]){gl.uniform1f(at.halo,halo);gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,(SIDES+1)*2,RINGS+1)}
  }};
}
