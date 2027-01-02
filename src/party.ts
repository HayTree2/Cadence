// The "Neon" visualizer: a light synthesizer run on the graphics card. Every frame starts from the
// one before it, pushed, turned and rippled like liquid, and new light is laid on top. No scene is
// written down: each one is rolled at random (colours, movement, symmetry and which shapes pile up),
// and each song gets its own: it warps with the music and melts into another when the song changes.
const VERT=`attribute vec2 p;varying vec2 uv;void main(){uv=p*.5+.5;gl_Position=vec4(p,0.,1.);}`;

const NOISE=`
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);}
float fbm(vec2 p){return noise(p)*.57+noise(p*2.03+7.1)*.29+noise(p*4.01+3.7)*.14;}
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}`;

// The moving picture: what is left of the last frame, plus this frame's light.
const FEED=`precision mediump float;varying vec2 uv;
uniform sampler2D last;
uniform float aspect,t,dt,kick,bass,treble,level,seed;
uniform vec2 aim;uniform float hall;
uniform float zoom,twist,swirl,liquid,keep,chroma,mirror,still;
uniform vec3 c1,c2,c3;
uniform float wild;    // how hard the picture is bent; 0 when motion is reduced
uniform float on[20];  // how much of each shape there is
uniform vec4 luck[4];  // this scene's own random numbers
uniform float folds;
uniform vec4 cam;      // the viewpoint: how far rolled, how far tipped, and where it has glided to
uniform vec2 glide;    // how far the trails slide this frame
uniform float rollBy,travel;
uniform vec4 core,old;   // what is in the middle now and what it is melting from: kind and three random numbers
uniform float melt,hitMid,hitHigh;
uniform float ride,chase;
uniform vec2 back;        // which ground the picture is built on, now and before
uniform float sceneMix;
uniform vec3 layers;      // how much of the fine threads, the passage walls and the ground this song has
uniform vec3 look;        // which way the camera faces: turn, climb, roll
uniform float band[16];
${NOISE}
float spectrum(float u){float v=0.;for(int i=0;i<16;i++){v+=band[i]*smoothstep(0.,1.,1.-abs(u*15.-float(i)));}return v;}
vec3 hue3(float u){u=fract(u)*3.;return u<1.?mix(c1,c2,u):u<2.?mix(c2,c3,u-1.):mix(c3,c1,u-2.);}
void light(inout vec3 col,vec3 c,float a){col+=c*max(a,0.)*(1.-col);}
void solid(inout vec3 col,vec3 c,float a){col=mix(col,c,clamp(a,0.,1.));}

// The thing in the middle. Which of the 36 kinds it is picks one of six forms and one of six
// skins; the rest is random numbers and the clock, so it is never a set shape.
float form(vec2 h,float which,vec4 k){
 // Below nought is inside.
 float a=atan(h.y,h.x),l=length(h);
 if(which<.5){
  // A blot that boils.
  vec2 w=rot(t*(k.z-.5))*h*(1.3+k.w*2.5);
  float n=fbm(w+vec2(fbm(w+t*.5+k.y*9.),fbm(w-t*.4+k.z*9.))*(1.8+hitMid*1.5));
  return (l*.42-n*.75+.02)*.8;
 }
 if(which<1.5){
  // A burr whose spikes grow, split and sink back.
  vec2 ring=vec2(cos(a+t*(k.w-.5)),sin(a+t*(k.w-.5)));
  float n=pow(noise(ring*(2.+k.y*7.)+k.z*30.+t*.8),3.)*1.5+noise(ring*13.-t*2.5)*.3*(1.+hitHigh);
  return l-.2-n;
 }
 if(which<2.5){
  // Drops that run together and come apart.
  float field=0.;
  for(int i=0;i<10;i++){
   float f=float(i)+k.y*50.;
   vec2 at=vec2(sin(t*(.4+hash(vec2(f,1.)))+f*2.4),cos(t*(.3+hash(vec2(f,2.)))+f*1.7))*hash(vec2(f,3.))*(.85+kick*.5);
   float size=.07+hash(vec2(f,4.))*.18*(.6+k.w);
   field+=size*size/(dot(h-at,h-at)+.002);
  }
  return (1.-field)*.16;
 }
 if(which<3.5){
  // Loose loops of line, retying themselves.
  vec2 was=vec2(0.);float d=9.;
  for(int i=0;i<=72;i++){
   float u=float(i)/72.*6.28318;
   vec2 is=vec2(sin(u*(1.+floor(k.y*3.))+t*.8)+.4*sin(u*(2.+floor(k.z*3.))-t*1.3),
                cos(u*(1.+floor(k.w*3.))+t*.6)+.4*cos(u*(2.+floor(k.y*5.))+t))*.65*(1.+.12*sin(u*3.+t*3.)*bass);
   if(i>0){vec2 e=h-was,g=is-was;d=min(d,length(e-g*clamp(dot(e,g)/max(dot(g,g),1e-5),0.,1.)));}
   was=is;
  }
  return d-.055;
 }
 if(which<4.5){
  // Shards folded out of one another.
  vec2 z=h*1.1;float d=9.;
  for(int i=0;i<5;i++){
   z=abs(rot(t*(.13+k.w*.2)+k.y*6.+float(i))*z)-vec2(.34+.16*sin(t*.4+k.z*7.),.17+kick*.08);
   d=min(d,abs(z.x)+abs(z.y)*(.35+k.z)-.07);
  }
  return max(d,l-1.25);
 }
 // A scatter of islands drifting through a pool.
 vec2 w=h*(2.2+k.y*2.)+vec2(sin(t*.3+k.z*9.),cos(t*.26));
 w+=(vec2(fbm(w+t*.2),fbm(w-t*.25+4.))-.5)*(2.+bass);
 return max((.55-fbm(w*1.6))*.9,l-1.15);
}
vec4 thing(vec2 h,vec4 k){
 if(k.x<.5)return vec4(0.);
 float n=floor(k.x)-1.,which=mod(n,6.),skin=floor(n/6.);
 float d=form(h,which,k),l=length(h);
 vec3 tint=hue3(k.y+l*.4+t*.12),other=hue3(k.y+.5+d);
 float edge=1.-smoothstep(.008,.07,abs(d)),in_=1.-smoothstep(-.02,.02,d);
 if(skin<.5){
  // Liquid chrome.
  float shine=smoothstep(.55,.9,noise(h*3.+d*6.-t));
  return vec4(mix(tint*(.35+noise(h*5.+t)*.9),vec3(1.),max(edge*.6,shine)),max(in_*.85,edge*.8));
 }
 if(skin<1.5){
  // Only its outline, glowing.
  float glow=exp(-abs(d)*13.);
  return vec4(mix(tint,vec3(1.),smoothstep(.75,1.,glow)),glow);
 }
 if(skin<2.5){
  // Contours rippling out from it.
  float ring=pow(.5+.5*cos(d*38.-t*5.),5.)*exp(-max(d,0.)*3.5);
  return vec4(hue3(k.y+d*2.5-t*.1),max(ring,edge*.6));
 }
 if(skin<3.5){
  // A hole in the picture with a burning lip.
  float lip=1.-smoothstep(.02,.18,abs(d));
  return vec4(mix(c2*.03,mix(tint,vec3(1.),.55),lip),max(in_,lip));
 }
 if(skin<4.5){
  // Made of beads of light.
  vec2 g=h*(9.+k.z*8.),c=fract(g)-.5;
  float at=d;
  float dot_=1.-smoothstep(.18,.42,length(c));
  return vec4(mix(tint,other,noise(floor(g)*.7+t)),dot_*(1.-smoothstep(-.02,.09,at)));
 }
 // Banded like something from under the sea.
 float band_=.5+.5*sin((h.x*cos(k.z*6.)+h.y*sin(k.z*6.))*26.+d*20.-t*7.);
 return vec4(mix(other*.15,mix(tint,vec3(1.),edge),smoothstep(.25,.75,band_)),max(in_*.92,edge*.7));
}

// From the world to what the camera sees, and back.
vec3 turned(vec3 v){v.xy=rot(look.z)*v.xy;v.yz=rot(look.y)*v.yz;v.xz=rot(look.x)*v.xz;return v;}
vec3 seen(vec3 v){v.xz=rot(-look.x)*v.xz;v.yz=rot(-look.y)*v.yz;v.xy=rot(-look.z)*v.xy;return v;}

// The ground a song is built on: its colour, and how much of the picture it takes.
vec4 ground(float kind,vec2 p,float r,float an){
 if(kind<.5)return vec4(0.);
 if(kind<1.5){
  // A wheel of soft colour, every spoke a different width.
  float a=an/6.28318+t*.03+r*.12*sin(t*.2);
  float u=noise(vec2(cos(a*6.28318),sin(a*6.28318))*2.6+t*.08);
  float v=noise(vec2(cos(a*6.28318),sin(a*6.28318))*7.-t*.12);
  return vec4(hue3(u*2.4)*(.25+v*v*1.25),smoothstep(.03,.3,r)*.55);
 }
 if(kind<2.5){
  // Arms of a galaxy winding into the middle.
  float wind=an*(2.+floor(luck[3].x*4.))/6.28318+log(r+.03)*(1.1+luck[3].y*2.)-travel*.35;
  float arm=pow(.5+.5*cos(wind*6.28318+noise(p*6.+t*.2)*2.2),3.);
  return vec4(hue3(wind/floor(2.+luck[3].x*4.)+r),arm*.6*smoothstep(.02,.2,r));
 }
 if(kind<3.5){
  // A woven lattice that slides and shears.
  vec2 g=rot(t*.07+luck[3].z*3.)*p*(5.+luck[3].w*9.)/(.5+r*.9);
  g+=vec2(sin(g.y*1.7+t),sin(g.x*1.3-t))*(.25+bass*.4);
  vec2 l=abs(fract(g)-.5);
  float bar=1.-smoothstep(.02,.16,min(l.x,l.y));
  return vec4(hue3((floor(g.x)+floor(g.y))*.13+t*.05),bar*.5+(1.-smoothstep(.1,.22,length(l-.5)))*.4);
 }
 if(kind<4.5){
  // Coloured smoke folding into itself.
  vec2 w=p*(2.2+luck[3].x*2.);
  vec2 bend=vec2(fbm(w+t*.14),fbm(w-t*.11+5.));
  float n=fbm(w+bend*(2.4+bass));
  return vec4(hue3(n*2.+bend.x),smoothstep(.34,.72,n)*.62);
 }
 if(kind<5.5){
  // A star of hard blades, long and short.
  float a=an+t*.12,n=9.+floor(luck[3].y*14.);
  float k=floor(a*n/6.28318),h=hash(vec2(mod(k,n),3.));
  float blade=pow(1.-abs(fract(a*n/6.28318)-.5)*2.,2.+h*6.);
  float reach=.2+h*.7+bass*.25;
  return vec4(mix(hue3(h*1.7+t*.06),vec3(1.),exp(-r*9.)),blade*(1.-smoothstep(reach*.6,reach,r))*.75);
 }
 if(kind>6.5){
  float k1=luck[3].x,k2=luck[3].y;
  if(kind<7.5){
   // Honeycomb, each cell breathing on its own.
   vec2 g=rot(t*.05)*p*(7.+k1*7.);
   vec2 step_=vec2(1.,1.732);
   vec2 a=mod(g,step_)-step_*.5,b=mod(g-step_*.5,step_)-step_*.5;
   vec2 c=dot(a,a)<dot(b,b)?a:b,id=g-c;
   float edge=max(abs(c.x),abs(c.x)*.5+abs(c.y)*.866);
   float glow=spectrum(hash(floor(id*2.))*.8);
   return vec4(hue3(length(id)*.07+t*.06),(smoothstep(.38,.47,edge)+(1.-smoothstep(0.,.45,edge))*glow)*.8);
  }
  if(kind<8.5){
   // A grid floor and ceiling running away to the horizon.
   float d=.22/max(abs(p.y),.012);
   vec2 g=vec2(p.x*d*5.+sin(t*.3)*2.,d*5.+travel*6.);
   vec2 l=abs(fract(g)-.5);
   float line_=1.-smoothstep(0.,.05+d*.03,.5-max(l.x,l.y));
   float sky=exp(-abs(p.y)*22.);
   return vec4(mix(hue3(d*.13+(p.y>0.?.33:0.)),vec3(1.),sky*.5),max(line_*smoothstep(.02,.14,abs(p.y)),sky*.8));
  }
  if(kind<9.5){
   // Curtains of northern light.
   float x=p.x*3.+fbm(vec2(p.y*2.-t*.25,k1*9.))*1.6;
   float band_=pow(noise(vec2(x*2.3,t*.17)),2.)+.5*pow(noise(vec2(x*6.,-t*.23)),3.);
   float hang=smoothstep(-.55,-.1,p.y+noise(vec2(x,t*.2))*.3)*(1.-smoothstep(.05,.5,p.y));
   return vec4(hue3(x*.17+p.y*.8),band_*hang*(1.+bass));
  }
  if(kind<10.5){
   // Stars tearing past at speed.
   float v=0.;
   for(int i=0;i<3;i++){
    float f=float(i),cells=40.+f*35.;
    float a=an/6.28318*cells,id=floor(a),h=hash(vec2(mod(id,cells),f+k1*7.));
    float z=fract(h*7.-travel*(.25+h*.35));
    float at=.02+(1.-z)*(1.-z)*1.1,tail=.02+(1.-z)*.16;
    float along=(at-r)/tail;
    v+=step(0.,along)*(1.-smoothstep(0.,1.,along))*(1.-smoothstep(.08,.32,abs(fract(a)-.5)))*(1.-z);
   }
   return vec4(mix(hue3(an*.31831+t*.05),vec3(1.),.45),v*1.4);
  }
  if(kind<11.5){
   // Squares inside squares, each a little turned.
   vec2 g=rot(t*.12+log(r+.05)*(k2-.5)*3.)*p;
   float d=mix(max(abs(g.x),abs(g.y)),abs(g.x)+abs(g.y),step(.5,k1));
   float z=log(d+.01)*(5.+k2*4.)-travel*1.5;
   float e=abs(fract(z)-.5);
   return vec4(hue3(floor(z)*.17),(smoothstep(.2,.45,e)*.65+smoothstep(.42,.49,e))*smoothstep(.01,.12,d)*.8);
  }
  if(kind<12.5){
   // Stained glass: uneven panes that drift.
   vec2 g=p*(4.+k1*5.),id=floor(g),f=fract(g);
   float d1=8.,d2=8.,who=0.;
   for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
    vec2 o=vec2(float(x),float(y));
    vec2 at=o+.5+.42*sin(t*.5+6.28318*vec2(hash(id+o),hash(id+o+19.)))-f;
    float d=dot(at,at);
    if(d<d1){d2=d1;d1=d;who=hash(id+o+5.);}else if(d<d2)d2=d;
   }
   float lead=smoothstep(.02,.12,d2-d1);
   return vec4(hue3(who*1.3+t*.04)*(.35+spectrum(who)*.9),lead*.85);
  }
  if(kind<13.5){
   // A fractal that keeps unfolding.
   vec2 z=rot(t*.06)*p*(2.4+sin(t*.17)*.6),c=vec2(-.72+.16*sin(t*.11+k1*6.),.22+.16*cos(t*.13+k2*6.));
   float n=0.,trap=9.;
   for(int i=0;i<26;i++){
    z=vec2(z.x*z.x-z.y*z.y,2.*z.x*z.y)+c;
    trap=min(trap,abs(length(z)-.5));
    if(dot(z,z)>16.)break;
    n+=1.;
   }
   return vec4(hue3(n*.07+trap+t*.05),clamp(exp(-trap*7.)+n/34.,0.,1.)*.85);
  }
  if(kind<14.5){
   // Two sets of fine lines that beat against each other.
   vec2 a=rot(t*.09)*p,b=rot(-t*.07+k1)*(p-vec2(sin(t*.21),cos(t*.16))*.12);
   float n=30.+k2*30.;
   float v=(.5+.5*sin(a.x*n*2.))*(.5+.5*sin(length(b)*n*2.6-t*2.));
   return vec4(hue3(length(a)*1.4+t*.07),pow(v,1.6)*.9);
  }
  if(kind<15.5){
   // A striped sun going down over its own reflection.
   vec2 c=p-vec2(0.,.08);
   float sun=(1.-smoothstep(.24,.25,length(c)))*step(.25,fract((c.y+t*.03)*18.)+smoothstep(-.06,.2,c.y));
   float sea=step(p.y,-.12)*pow(.5+.5*sin(1.4/(-p.y+.02)-t*3.),6.)*(1.-smoothstep(.1,.5,abs(p.x+sin(p.y*90.+t*2.)*.02)));
   float rays=pow(.5+.5*sin(an*22.+t*.6),5.)*smoothstep(.27,.6,length(c))*step(-.12,p.y);
   return vec4(hue3(c.y*1.6+t*.03),max(sun,max(sea,rays*.5))*.9);
  }
  if(kind<16.5){
   // Ribbons crossing the screen.
   float v=0.,h=0.;
   vec2 g=rot(k1*3.+sin(t*.09))*p;
   for(int i=0;i<6;i++){
    float f=float(i);
    float y=(f-2.5)*.13+sin(g.x*(3.+f*.9)+t*(.5+f*.17)+f*2.)*(.07+spectrum(f/6.)*.13);
    float one=exp(-abs(g.y-y)*(55.+30.*sin(g.x*5.+f+t)));
    v+=one;h+=one*f;
   }
   return vec4(hue3(h/max(v,.001)*.19+g.x*.4),min(v,1.));
  }
  if(kind<17.5){
   // Flames climbing from below.
   vec2 g=vec2(p.x*3.5,p.y*2.2-t*.9);
   float n=fbm(g+vec2(fbm(g*1.7+t*.3),fbm(g-t*.2))*1.5);
   float h=smoothstep(.15,.75,n-p.y*.8-.08+bass*.12);
   return vec4(mix(hue3(h*.6),vec3(1.),smoothstep(.75,1.,h)*.7),h*.9);
  }
  // Maze of arcs that reconnect as they turn.
  vec2 g=rot(.785+t*.04)*p*(6.+k1*6.),id=floor(g),f=fract(g);
  if(hash(id+floor(t*.25+hash(id.yx)))>.5)f.x=1.-f.x;
  float d=min(abs(length(f)-.5),abs(length(f-1.)-.5));
  return vec4(hue3((id.x+id.y)*.06+t*.08),(1.-smoothstep(.05,.14,d))*.85+exp(-d*9.)*.2);
 }
 // Rings from several places at once, crossing like rain on water.
 float w=0.;
 for(int i=0;i<3;i++){
  float f=float(i)*2.1;
  w+=sin(length(p-vec2(sin(t*.23+f),cos(t*.19+f*1.7))*.45)*(26.+luck[3].z*24.)-t*3.);
 }
 return vec4(hue3(w*.16+r),pow(abs(w)/3.,1.6)*.75);
}

void main(){
 vec2 p=(uv-.5)*vec2(aspect,1.);
 float r=length(p),an=atan(p.y,p.x);

 // Where this point was a moment ago: further in, turned, and bent by a slow liquid.
 vec2 s=rot(twist+swirl*(.35-min(r,.35)))*p;
 s=rot(rollBy)*s;
 s/=zoom;
 s+=glide;
 vec2 flow=vec2(noise(p*4.+vec2(t*.23,seed)),noise(p*4.+vec2(seed,t*.19)+17.))-.5;
 s+=flow*liquid*(.6+bass);
 // Whirlpools that wander about, and ripples thrown out by the bass.
 for(int i=0;i<3;i++){
  float f=float(i);
  vec2 at=vec2(.24+.16*sin(t*(.31+f*.11)+seed+f*2.),.2+.14*cos(t*(.27+f*.13)+seed*1.7));
  vec2 side=sign(s),d=abs(s)-at;
  vec2 bent=rot((i==1?-.09:.07)*wild*exp(-dot(d,d)*38.))*d;
  s+=side*(bent-d)*smoothstep(0.,.13,abs(s));
 }
 s+=p/(r+.001)*sin(r*34.-t*6.)*.0045*(bass+kick)*wild;
 vec2 out1=vec2(.5)+s/vec2(aspect,1.);
 out1=1.-abs(1.-mod(out1,2.));
 vec2 spread=(out1-.5)*chroma;
 vec3 prev=vec3(texture2D(last,out1+spread).r,texture2D(last,out1).g,texture2D(last,out1-spread).b);
 // Colours turn as they travel, so a trail is never the colour it started.
 float turn=.085*wild;
 vec3 grey=vec3(.57735);
 prev=prev*cos(turn)+cross(grey,prev)*sin(turn)+grey*dot(grey,prev)*(1.-cos(turn));
 prev=clamp(prev*keep-.006,0.,1.);

 // From here on the shapes are seen from a viewpoint that rolls, tips and glides.
 p=rot(cam.x)*p;
 p/=max(.5,1.+cam.y*p.y*1.3);
 p+=cam.zw;
 r=length(p);an=atan(p.y,p.x);

 // The same point reflected, so that shapes come in twos or fours. The fold is rounded off,
 // which keeps it from showing as a line down the middle.
 vec2 q=p;
 if(mirror>.5)q.x=sqrt(q.x*q.x+.0016)-.028;
 if(mirror>1.5)q.y=sqrt(q.y*q.y+.0016)-.028;
 if(mirror>2.5){float w=6.28318/folds,a=abs(mod(an+t*.04,w)-w*.5);q=vec2(cos(a),sin(a))*r;}
 float qa=atan(q.y,q.x),qr=length(q);
 vec3 col=vec3(0.);

 // Fans of soft colour spreading from the middle.
 if(on[0]>.01){
  vec2 round_=vec2(cos(qa),sin(qa));
  float n=noise(round_*5.+vec2(t*.35,seed))*.7+noise(round_*13.+vec2(seed+9.,-t*.5))*.3;
  light(col,hue3(qa*.31831+n*.9+t*.04),smoothstep(.42,.8,n)*smoothstep(.01,.3,r)*(.22+level*.5)*on[0]);
 }
 // Thin bright streaks.
 if(on[1]>.01){
  float n=noise(vec2(cos(an),sin(an))*38.+vec2(seed,t*.9));
  float reach=spectrum(fract(an/6.283+.5));
  light(col,mix(hue3(an*.31831+t*.1),vec3(1.),.35),pow(smoothstep(.55,1.,n),2.)*smoothstep(.05,.16,r)*(1.-smoothstep(.2+reach*.7,.45+reach*.8,r))*(.35+treble)*on[1]);
 }
 // Rings that ripple outward, their edges split like a rainbow.
 if(on[2]>.01){
  float wob=sin(an*6.+t*2.)*.008*(1.+bass*3.)+flow.x*.03;
  float d=r*(1.+.25*abs(sin(an)))+wob;
  float ring=pow(.5+.5*sin(d*58.-t*5.),10.)*smoothstep(.07,.12,d)*(1.-smoothstep(.3,.5,d));
  light(col,.55+.45*cos(vec3(0.,2.1,4.2)+d*30.+t),ring*(.12+spectrum(min(d*1.6,1.))*.55)*on[2]);
 }
 // A tunnel: ribs rushing toward you, a lit eye at the far end.
 if(on[3]>.01){
  float depth=.23/(r+.035)+t*(1.1+level);
  float rib=pow(.5+.5*sin(depth*9.),6.);
  float spoke=1.-pow(abs(sin(an*2.5+t*.15)),.12);
  vec3 wall=hue3(depth*.11+flow.y*.5);
  light(col,wall,(rib*.35*(.5+level)-spoke*.2)*smoothstep(.03,.2,r)*on[3]);
 }
 // A ring of long glowing petals round a nest of small beads.
 if(on[4]>.01){
  float n=floor(5.+luck[0].x*8.),turn=t*(luck[0].y-.5)*.5;
  float cell=mod(an+turn,6.283/n)-3.14159/n;
  vec2 k=vec2(cos(cell),sin(cell))*r;
  float far=.24+bass*.1+kick*.04;
  vec2 d=(k-vec2(far,0.))/vec2(.095+bass*.05,.03+kick*.012);
  float petal=exp(-dot(d,d)*1.6);
  light(col,mix(c1,vec3(1.),smoothstep(.35,.9,petal)),petal*(.75+level)*on[4]);
  vec2 e=(k-vec2(.085+treble*.03,0.))/.014;
  light(col,mix(c2,vec3(1.),.4),exp(-dot(e,e))*on[4]);
  light(col,c3,(1.-smoothstep(0.,.18,r))*fbm(p*22.+t)*.35*on[4]);
 }
 // Striped blades, like wings opening.
 if(on[5]>.01){
  float open=.42+sin(t*.5)*.18+bass*.2;
  for(int i=0;i<3;i++){
   float f=float(i),at=(f-1.)*open+(luck[0].z-.5)*1.4+sin(t*.8+f*2.)*.08;
   float d=abs(atan(q.y,abs(q.x))-at);
   float tip=.28+spectrum(.08+f*.27)*.45;
   float blade=(1.-smoothstep(.05,.13,d))*smoothstep(.02,.07,qr)*(1.-smoothstep(tip,tip+.04,qr));
   float stripe=.35+.65*smoothstep(.2,.8,.5+.5*sin(qr*190.-t*9.+d*40.));
   solid(col,mix(hue3(f*.34),vec3(1.),smoothstep(.06,0.,d)*.4)*stripe,blade*.85*on[5]);
  }
 }
 // Bright curling wires.
 if(on[6]>.01){
  for(int i=0;i<3;i++){
   float f=float(i);
   float y=(fbm(vec2(q.x*4.-t*.7,f*5.+seed))-.5)*.75+spectrum(clamp(abs(q.x),0.,1.))*.1*(f-1.);
   float d=abs(q.y-y);
   light(col,mix(hue3(f*.33+t*.05),vec3(1.),smoothstep(.006,0.,d)),(.0035/(d+.002)-.07)*(.5+level)*on[6]);
  }
 }
 // Soft pools of light in a frame, rippling.
 if(on[7]>.01){
  vec2 a=abs(p);
  vec2 d=(a-vec2(.29+sin(t*.4)*.05,.19+cos(t*.53)*.04))/(.11+bass*.06);
  float pool=exp(-dot(d,d));
  float wave=.5+.5*sin(length(d)*(7.+luck[0].w*14.)-t*4.);
  light(col,mix(hue3(length(d)*.2+t*.03),vec3(1.),pool*.7),(pool*.75+pool*wave*.4)*(.4+level)*on[7]);
  float box=max(a.x/(aspect*.47),a.y/.46);
  light(col,c2,(1.-smoothstep(.004,.014,abs(box-1.)))*.5*on[7]);
 }
 // A coil of lamps turning in the middle.
 if(on[8]>.01){
  vec2 h=rot(sin(t*.23)*.5)*p;
  for(int i=0;i<2;i++){
   float x=sin(h.y*21.+t*3.+float(i)*3.14159)*(.085+bass*.05);
   float d=abs(h.x-x);
   light(col,mix(c1,vec3(1.),smoothstep(.01,0.,d)),(1.-smoothstep(.003,.024,d))*(1.-smoothstep(.22,.38,abs(h.y)))*on[8]);
  }
 }
 // A glassy slab tumbling over.
 if(on[9]>.01){
  vec2 h=rot(t*.27)*p;h.x+=h.y*sin(t*.41)*.7;h.y/=.45+.35*abs(cos(t*.33));
  float size=.15+bass*.07;
  float d=max(abs(h.x),abs(h.y))-size;
  vec3 face=mix(hue3(fbm(h*9.+t*.2)*1.4),vec3(1.),smoothstep(.62,.85,fbm(h*17.-t*.3)));
  solid(col,face,(1.-smoothstep(-.004,.006,d))*.75*on[9]);
  light(col,vec3(1.),(1.-smoothstep(.002,.008,abs(d)))*.8*on[9]);
 }
 // A comet: one long torn beam across the dark.
 if(on[10]>.01){
  vec2 h=rot(sin(t*.17)*1.4+t*.05)*p;
  float torn=(fbm(vec2(h.x*11.-t*2.,seed))-.5)*.14*(.4+level);
  float d=abs(h.y+torn);
  float knot=.45+1.1*smoothstep(.4,.8,fbm(vec2(h.x*7.+t,3.)));
  light(col,mix(c1,vec3(1.),smoothstep(.03,0.,d)),exp(-d*d/(.0004+.0035*bass))*knot*on[10]);
 }
 // Droplets flying out of the middle. They are not mirrored.
 if(on[11]>.01){
  for(int i=0;i<24;i++){
   float f=float(i),age=fract(t*(.12+hash(vec2(f,2.))*.14)+hash(vec2(f,1.)));
   float a=hash(vec2(f,3.))*6.283;
   vec2 at=vec2(cos(a),sin(a))*age*age*.85;
   float size=(.004+age*age*.038)*(1.+kick*.5);
   vec2 d=p-at;float l=length(d)/size;
   if(l<1.15){
    vec3 glass=mix(hue3(f*.13),vec3(1.),smoothstep(.45,.95,l)*.8);
    glass=mix(glass,vec3(1.),1.-smoothstep(.16,.34,length(d/size-vec2(-.34,.36))));
    glass*=1.-.45*(1.-smoothstep(.1,.55,length(d/size-vec2(.25,-.3))));
    solid(col,glass,(1.-smoothstep(.93,1.12,l))*on[11]);
   }
  }
  light(col,c3,exp(-r*r*90.)*.6*on[11]);
 }

 // Bits and pieces popping up all over the screen: shards, squiggles, crosses, hooks and blocks.
 if(on[12]>.01){
  for(int k=0;k<2;k++){
   float n=5.+float(k)*4.+floor(luck[1].x*3.);
   vec2 g=p*n+vec2(float(k)*.37,t*(luck[1].y-.5)*.35),id=floor(g),f=fract(g)-.5;
   float a=hash(id+float(k)*31.+seed),life=t*(.25+a*.7)+a*9.;
   vec2 who=id+floor(life)*13.1;
   float age=fract(life),kind=hash(who+2.),seen=smoothstep(0.,.15,age)*(1.-smoothstep(.55,1.,age));
   if(hash(who+5.)>.55-spectrum(hash(id+4.))*.45){
    vec2 h=rot(hash(who)*6.283+t*(a-.5)*5.)*(f-(vec2(hash(who+7.),hash(who+9.))-.5)*.34);
    float size=(.08+hash(who+3.)*.2)*(.45+age*.8+kick*.3),d;
    if(kind<.25)d=max(abs(h.y)*2.4+h.x*.9,-h.x*1.6)-size;
    else if(kind<.5)d=max(abs(h.y-sin(h.x*19.+t*6.)*.07)-.028,abs(h.x)-size*1.5);
    else if(kind<.7)d=max(min(abs(h.x),abs(h.y))-.022,max(abs(h.x),abs(h.y))-size*1.2);
    else if(kind<.85)d=max(abs(length(h)-size)-.025,h.y+h.x*.4);
    else d=max(abs(h.x)-size,abs(h.y)-size*.3);
    solid(col,mix(hue3(hash(who+4.)),vec3(1.),1.-smoothstep(-.08,0.,d)),(1.-smoothstep(-.01,.03,d))*seen*on[12]);
    light(col,hue3(hash(who+4.)),exp(-max(d,0.)*22.)*seen*.25*on[12]);
   }
  }
 }
 // Curved arms winding round like a whirlpool.
 if(on[13]>.01){
  float n=floor(2.+luck[1].z*6.),bend=(luck[1].w-.5)*22.;
  float arm=.5+.5*sin(an*n+log(r+.02)*bend-t*2.6+flow.x*3.);
  light(col,hue3(r*1.3+arm*.3-t*.05),pow(arm,7.)*smoothstep(.02,.2,r)*(1.-smoothstep(.45,.8,r))*(.25+level*.55)*on[13]);
 }
 // A woven net of wires stretching away.
 if(on[14]>.01){
  vec2 h=rot(luck[2].x*3.14+t*.03)*q;
  h*=1.+dot(h,h)*(luck[2].y*4.-1.2);
  h+=.03*vec2(sin(h.y*14.+t*2.),sin(h.x*11.-t*1.7))*(1.+bass*3.);
  vec2 g=abs(sin(h*(22.+luck[2].z*34.)+vec2(t,-t*.7)));
  float wire=pow(1.-min(g.x,g.y),14.);
  light(col,hue3(h.x+h.y+t*.06),wire*(.12+spectrum(min(qr*1.5,1.))*.55)*on[14]);
 }
 // A spiked crystal, cut into facets.
 if(on[15]>.01){
  float n=floor(4.+luck[2].w*7.),a=an+t*(luck[3].x-.5)*.9;
  float spike=pow(abs(cos(a*n*.5)),6.);
  float reach=.07+bass*.05+spike*(.09+spectrum(fract(a/6.283*n))*.2);
  float facet=hash(vec2(mod(floor((a+3.15)*n/3.14159),2.*n),floor(r*16.-t*2.)+seed));
  vec3 face=mix(hue3(facet+t*.04),vec3(1.),smoothstep(.55,1.,facet));
  solid(col,face,(1.-smoothstep(reach-.012,reach,r))*.85*on[15]);
  light(col,vec3(1.),(1.-smoothstep(.002,.009,abs(r-reach)))*.7*on[15]);
 }
 // Ink: dark shapes that twist about, rimmed with light.
 if(on[16]>.01){
  vec2 h=q*(5.+luck[3].y*6.);
  float n=fbm(h+vec2(fbm(h+t*.4),fbm(h-t*.33))*2.2);
  float blot=smoothstep(.6,.66,n)*(1.-smoothstep(.25,.6,r));
  solid(col,c2*.06,blot*on[16]);prev*=1.-blot*on[16]*.7;
  light(col,mix(c1,vec3(1.),.5),(1.-smoothstep(.006,.022,abs(n-.6)))*.6*on[16]);
 }
 // Marbled cloud, boiling slowly behind everything.
 if(on[17]>.01){
  vec2 h=q*(2.5+luck[3].z*3.);
  float n=fbm(h+3.*vec2(fbm(h+t*.13),fbm(h.yx-t*.11)));
  light(col,hue3(n*2.4+t*.02),smoothstep(.34,.8,n)*(.12+level*.2)*on[17]);
 }

 // Tentacles curling out of the middle.
 if(on[18]>.01){
  float n=floor(4.+luck[1].x*6.);
  float a=an+sin(r*11.-t*3.)*.5+sin(r*23.+t*2.)*.18*(1.+bass)+t*(luck[1].y-.5);
  float d=abs(mod(a,6.28318/n)-3.14159/n)*r;
  float thick=max(.026*(1.-r*1.7),.003);
  vec3 skin=mix(hue3(r*2.-t*.2),vec3(1.),smoothstep(thick*.45,0.,d))*(.6+.4*sin(r*95.-t*8.));
  solid(col,skin,(1.-smoothstep(thick*.7,thick,d))*(1.-smoothstep(.28+level*.2,.48+level*.2,r))*on[18]);
 }
 // Frames flying at you, each turned a little further than the last.
 if(on[19]>.01){
  for(int i=0;i<5;i++){
   float f=fract(float(i)/5.+t*.17);
   vec2 k=rot(t*(luck[1].z-.5)*1.5+f*3.)*p;
   float d=abs(max(abs(k.x),abs(k.y))-f*f*.75);
   light(col,hue3(f+t*.1),(1.-smoothstep(.002,.005+f*.01,d))*f*(.55+level)*on[19]);
  }
 }

 // Fine threads and specks, always there: the trails smear them into silk and streaks.
 {
  float vein=1.-abs(fbm(q*7.+flow*2.5+vec2(t*.17,seed))*2.-1.);
  light(col,mix(hue3(fbm(q*3.-t*.09)*2.5),vec3(1.),.25),pow(vein,16.)*smoothstep(.02,.16,r)*(.22+treble*.5)*layers.x);
  vec2 g=q*46.+vec2(0.,t*1.3),id=floor(g);
  float one=hash(id+floor(t*3.+hash(id)*7.));
  light(col,hue3(one*9.),step(.982-level*.014,one)*(1.-smoothstep(.12,.42,length(fract(g)-.5)))*.85*layers.x);
 }

 // Walls of a passage going by, so there is always somewhere to fly into or out of.
 {
  vec2 wall=vec2(log(r+.015)*3.2-travel,an*2.228);
  vec2 round_=vec2(cos(an),sin(an));
  float panel=noise(round_*6.68+wall.x*vec2(2.1,1.3))*.65+noise(round_*15.6+wall.x*vec2(-2.9,4.7))*.35;
  float rib=pow(.5+.5*sin(wall.x*5.5+flow.x*4.),10.);
  float edge=smoothstep(.04,.3,r);
  light(col,hue3(wall.x*.23+panel),(smoothstep(.6,.86,panel)*.34+rib*.12*(.5+bass))*edge*layers.y);
  col*=1.-smoothstep(.42,.22,panel)*edge*.5*layers.y;prev*=1.-smoothstep(.36,.2,panel)*edge*.09*layers.y;
 }


{
  vec4 was=sceneMix<1.&&back.y!=back.x?ground(back.y,p,r,an):vec4(0.),now=ground(back.x,p,r,an);
  vec4 g=back.y==back.x?now:mix(was,now,sceneMix);
  solid(col,g.rgb,g.a*layers.z);prev*=1.-min(1.,g.a*layers.z)*.16;
 }

 // Flying down a tunnel: ribbed walls, and things that grow out of the distance and whip past.
 if(ride>.01){
  vec2 bent=p-aim-vec2(sin(t*.43),cos(t*.31))*.2*(1.-smoothstep(0.,.55,r));
  float rr=length(bent),depth=.32/max(rr,.015)+travel*1.6,turn=atan(bent.y,bent.x)/6.28318+depth*.04;
  float skin=noise(vec2(cos(turn*6.28318),sin(turn*6.28318))*3.+depth*1.7);
  float hoop=pow(.5+.5*sin(depth*2.6),10.),spar=pow(.5+.5*sin(turn*6.28318*9.),14.);
  float near=smoothstep(.04,.3,rr);
  solid(col,hue3(depth*.09+skin*.5+hall*.37)*(.1+skin*skin*.8),ride*.88*near);prev*=1.-ride*.25;
  light(col,hue3(depth*.13+.33+hall*.37),(hoop*(.2+bass*.15)+spar*.45)*near*ride);
  // Colour whipping past on both sides: small and slow far ahead, long and fast as it reaches you.
  {
   float lane=atan(bent.y,bent.x)/6.28318*34.,id=floor(lane),h=hash(vec2(mod(id,34.),seed+3.));
   float z=fract(h*13.+t*(.5+h*.6)+travel*.45),head=.03+z*z*z*1.5,tail=.02+z*z*.75,along=(rr-head)/tail+1.;
   float w=1.-smoothstep(.12,.42,abs(fract(lane)-.5));
   float v=step(0.,along)*step(along,1.)*along*w*smoothstep(0.,.35,z);
   light(col,hue3(h*3.+t*.15+hall*.37),v*(.9+bass*.5)*ride);
  }
  {float mouth=1.-(1.-smoothstep(.06,.24,rr))*ride;col*=mouth;prev*=mix(1.,.9+.1*mouth,ride);}
  for(int i=0;i<18;i++){
   float f=float(i),z=fract(hash(vec2(f,7.))-travel*.42);          // 1 far away, 0 beside the camera
   float a=hash(vec2(f,3.))*6.28318+travel*.15;
   vec2 at=vec2(cos(a),sin(a))*(.07+hash(vec2(f,5.))*.09)/(z+.06);
   vec2 d=p-at,out_=normalize(at);
   // Stretched along the way it is going, as things are when they rush by.
   d=vec2(dot(d,out_)/(1.+(1.-z)*2.5),dot(d,vec2(-out_.y,out_.x)));
   float size=.006/(z+.08),l=length(d);
   float fade=(1.-z)*smoothstep(0.,.08,z)*ride;
   light(col,mix(hue3(f*.13+t*.1),vec3(1.),exp(-l/size*2.)),(exp(-l*l/(size*size))+exp(-l/size*.9)*.35)*fade);
  }
 }
 // A camera that climbs over, turns about and looks back: the world stays put and the view swings round it.
 if(chase>.01){
  vec3 dir=turned(normalize(vec3(p,.75)));
  float side=max(length(dir.xy),.02),far=1./side,z=dir.z*far+travel*1.6;
  float a=atan(dir.y,dir.x);
  float skin=fbm(vec2(cos(a),sin(a))*2.5+z*.55);
  float hoop=pow(.5+.5*sin(z*3.5),10.),spar=pow(.5+.5*sin(a*11.+sin(z*.7)*2.),16.);
  float near=exp(-far*.11);
  // Bright seams make a grid on the walls, which is what shows the view swinging round.
  hoop=pow(.5+.5*sin(z*5.),6.);spar=pow(.5+.5*sin(a*10.+sin(z*.7)*1.5),10.);
  solid(col,hue3(z*.06+skin)*(.03+smoothstep(.45,.62,skin)*.95),chase*.85*near);
  light(col,mix(hue3(z*.11+.4),vec3(1.),.15),(hoop*.75+spar*.55)*(.65+bass*.6)*near*chase);
  // Things hung in the space around, which swing past as the camera turns.
  for(int i=0;i<14;i++){
   float f=float(i),a2=hash(vec2(f,11.))*6.28318;
   vec3 at=vec3(cos(a2)*.6,sin(a2)*.6,mod(hash(vec2(f,13.))*8.-travel*1.6,8.)-4.);
   vec3 v=seen(at);
   if(v.z<.12)continue;
   float size=(.018+hash(vec2(f,17.))*.03)/v.z,l=length(p-v.xy/v.z*.75);
   light(col,mix(hue3(f*.17),vec3(1.),exp(-l/size*3.)),(exp(-l*l/(size*size))+exp(-abs(l-size*1.9)/size*5.)*.5)*exp(-v.z*.25)*chase);
  }
 }

 // The middle. Sometimes folded like the rest of the picture, sometimes not.
 {
  vec2 h=rot(t*.11)*(fract(core.y*7.)<.5?q:p);
  h+=(vec2(noise(h*6.+t),noise(h*6.-t+9.))-.5)*.08*(1.+hitMid*2.)+flow*.06;
  // Far off at the end of a tunnel it is small.
  // Each kind of song holds it at its own size, and some let it wander.
  float size=(.13+.1*fract(core.x*.618)+bass*.06+kick*.05)*(1.-.4*ride);
  h-=vec2(sin(t*.31+core.x),cos(t*.27))*step(.55,fract(core.x*.377))*.13;
  if(length(h)<size*2.2){
   // The old shape fades out, then the new one fades in.
   vec4 which=old;if(melt>=.5)which=core;
   vec4 m=thing(h/size,which);m.a*=abs(melt*2.-1.);
   m.a*=.88*(1.-smoothstep(size*1.2,size*2.2,length(h)));
   light(col,m.rgb,m.a*.4);solid(col,m.rgb,m.a);
   prev*=1.-m.a*.3;
  }
 }
 // The high notes scatter sparks.
 {
  vec2 g=rot(t*.4)*p*26.,id=floor(g);
  float one=hash(id+floor(t*9.));
  light(col,mix(hue3(one*7.),vec3(1.),.5),step(.988-hitHigh*.05,one)*(1.-smoothstep(.1,.4,length(fract(g)-.5)))*hitHigh);
 }

 // White streaks tearing past, as if flying flat out.
 if(still<.5){
  float v=0.;
  for(int i=0;i<2;i++){
   float f=float(i),cells=50.+f*46.,a=an/6.28318*cells,id=floor(a),h=hash(vec2(mod(id,cells),f*13.+seed));
   float z=fract(h*9.+t*(.55+h*.9)+travel*.5),tail=.03+z*.3,along=(r-z*z*1.2)/tail+1.;
   v+=step(0.,along)*step(along,1.)*along*(1.-smoothstep(.03,.2,abs(fract(a)-.5)))*z*step(.45,h);
  }
  light(col,mix(vec3(1.),hue3(an*.31831+t*.2),.25),v*(.55+treble*.8)*min(1.,level*5.)*(1.-.7*ride));
 }
 // A white-hot heart with beams swinging round it.
 {
  float arms=floor(4.+luck[0].x*5.),beam=pow(abs(cos(an*arms*.5+t*.9)),30.)*exp(-r*2.4),heart=exp(-r*r/(.002+bass*.01));
  light(col,mix(c1,vec3(1.),.6),(beam*(.07+bass*.22)+heart*(.12+kick*.18))*min(1.,level*5.)*(1.-ride));
 }

 // New light never pushes past white.
 // Darker toward the very middle unless something solid is there, so it never fogs white.
 vec3 sum=prev*(1.-.05*(1.-smoothstep(0.,.3,r)))+col*(1.-prev)*(still>.5?.4:.55);
 gl_FragColor=vec4(sum,1.);
}`;

// What is shown: the moving picture given a wet, glassy sheen.
const SHOW=`precision mediump float;varying vec2 uv;uniform sampler2D last;uniform vec2 px;uniform float gloss,t,kick,wild;
uniform vec4 tone;   // how much of: negative, dim, bright, one-colour-washed
uniform vec4 beat;   // bass punch, treble fizz, how far out the shockwave is, how strong
float lum(vec2 at){return dot(texture2D(last,at).rgb,vec3(.3,.6,.1));}
void main(){
 vec2 o=uv-.5;float far=length(o);
 float a=.2*sin(far*9.-t*1.7)*far*wild,c0=cos(a),s0=sin(a);
 o=mat2(c0,-s0,s0,c0)*o;
 o*=.95+.04*sin(far*19.-t*3.)*wild-.07*kick*max(0.,.6-far)*wild;
 // The bass swells the middle out; a shockwave bends whatever it passes through.
 o*=1.-.1*beat.x*max(0.,.75-far);
 float front=far-beat.z*.8;
 o-=o/(far+.001)*sin(front*40.)*exp(-front*front*90.)*.035*beat.w*max(0.,1.-beat.z);
 // The treble makes the picture shiver.
 vec2 at=o+.5+vec2(sin(uv.y*95.+t*23.),cos(uv.x*85.-t*19.))*.0045*beat.y;
 vec2 slope=vec2(lum(uv+vec2(px.x*2.,0.))-lum(uv-vec2(px.x*2.,0.)),lum(uv+vec2(0.,px.y*2.))-lum(uv-vec2(0.,px.y*2.)));
 vec3 c=texture2D(last,at+slope*px*9.*gloss).rgb;
 float shine=pow(clamp(dot(slope,vec2(-.7,.7))*2.4,0.,1.),2.);
 vec3 soft=(texture2D(last,at+vec2(px.x*1.5,0.)).rgb+texture2D(last,at-vec2(px.x*1.5,0.)).rgb
  +texture2D(last,at+vec2(0.,px.y*1.5)).rgb+texture2D(last,at-vec2(0.,px.y*1.5)).rgb)*.25;
 c=clamp(c+(texture2D(last,at).rgb-soft)*1.1,0.,1.);
 c+=shine*gloss*.5*(1.-c);
 c=mix(vec3(dot(c,vec3(.3,.6,.1))),c,1.22);
 c=c*c*(3.-2.*c)*.45+c*.55;
 c=mix(vec3(dot(c,vec3(.3,.6,.1))),c,1.18);c=pow(max(c,0.),vec3(1.5)); // deeper darks, so the shapes stand apart
 // Negative: light and dark change places, colours keep their names.
 c=pow(min(c*1.04+soft*soft*.16,1.),vec3(1.22));
 float y=dot(c,vec3(.3,.6,.1));
 c=mix(c,clamp(c+(.82-1.7*y),0.,1.),tone.x);
 c=mix(c,pow(c,vec3(1.6))*.8,tone.y);
 c=mix(c,pow(c,vec3(.68)),tone.z);
 c=mix(c,dot(c,vec3(.3,.6,.1))*vec3(1.25,.95,.7)+c*.15,tone.w);
 vec2 v=uv-.5;c*=1.-dot(v,v)*1.1;
 gl_FragColor=vec4(c,1.);
}`;

const MELT=2600;

type Scene={hue:number,colours:number[][],zoom:number,twist:number,swirl:number,liquid:number,keep:number,chroma:number,mirror:number,folds:number,gloss:number,shapes:number[],luck:number[],mode:number,back:number,world:string,threads:number,walls:number,ground:number,stir:number,core:boolean};
/** Which light a kind of song sits in. Fixed for each, so that some are always negatives, some always dim. */
const toneOf=(world:string)=>{
 const n=Object.keys(WORLDS).indexOf(world);
 return n%7===3?[1,0,0,0]:n%5===1?[0,1,0,0]:n%5===4?[0,0,1,0]:n%11===9?[0,0,0,1]:[0,0,0,0];
};

// Kinds of song. Each is a picture of its own: what is in it, how long it smears, how it is folded.
// The last few used are left out, so songs next to each other never look alike.
const recent:string[]=[];
const only=(...n:number[])=>Array.from({length:20},(_,i)=>n.includes(i)?1:0);
const bare={threads:0,walls:0,ground:1.5,mode:0};
const WORLDS:Record<string,()=>Partial<Scene>>={
 wheel:()=>({...bare,back:1,shapes:only(),keep:.3,liquid:0,swirl:0,twist:.1,zoom:.2,mirror:0,gloss:.1,stir:0,core:true}),
 galaxy:()=>({...bare,back:2,shapes:only(),keep:.86,liquid:.006,swirl:pick([-2.4,2.4]),zoom:.5,mirror:0,gloss:.4,stir:.3,core:false}),
 lattice:()=>({...bare,back:3,shapes:only(),keep:.35,liquid:0,swirl:0,zoom:.25,mirror:pick([0,2]),gloss:.2,stir:0,core:false}),
 smoke:()=>({...bare,back:4,shapes:only(),keep:.91,liquid:.03,swirl:0,zoom:.15,mirror:0,gloss:.9,stir:1.6,core:false}),
 star:()=>({...bare,back:5,shapes:only(),keep:.5,liquid:.003,swirl:0,zoom:1.2,mirror:0,gloss:.25,stir:0,core:true}),
 rain:()=>({...bare,back:6,shapes:only(),keep:.25,liquid:.004,swirl:0,zoom:.1,mirror:0,gloss:1,stir:0,core:false}),
 night:()=>({...bare,back:0,shapes:only(pick([6,10,19,2]),pick([12,18,5])),keep:.93,liquid:.008,zoom:1.5,mirror:pick([0,1]),gloss:.3,stir:.5,core:false}),
 chrome:()=>({...bare,back:0,shapes:only(16,11),keep:.62,liquid:.022,swirl:0,zoom:.4,mirror:0,gloss:1,stir:.7,core:true}),
 mandala:()=>({...bare,back:pick([2,3,4,6]),shapes:only(pick([14,6,5])),keep:.6,mirror:3,folds:5+(Math.random()*6|0),zoom:.5,stir:.4,core:false}),
 storm:()=>({threads:1,walls:1,ground:.75,stir:1,core:true}),
 tunnel:()=>({threads:0,walls:0,ground:.5,mode:1,back:0,mirror:0,shapes:only(),core:true}),
 flight:()=>({threads:0,walls:0,ground:.5,mode:2,back:0,mirror:0,shapes:only(),core:true}),
 honeycomb:()=>({...bare,back:7,shapes:only(),swirl:0,twist:0,mirror:0,stir:0,core:false,zoom:.15,keep:.3,liquid:.003,gloss:.7}),
 horizon:()=>({...bare,back:8,shapes:only(),swirl:0,twist:0,mirror:0,stir:0,core:false,zoom:.15,keep:.35,liquid:0,gloss:.2}),
 aurora:()=>({...bare,back:9,shapes:only(),swirl:0,twist:0,mirror:0,stir:0,core:false,zoom:.15,keep:.86,liquid:.016,gloss:.4}),
 starfield:()=>({...bare,back:10,shapes:only(),swirl:0,twist:0,mirror:0,stir:0,core:false,keep:.72,liquid:0,gloss:.1,zoom:1.3}),
 squares:()=>({...bare,back:11,shapes:only(),swirl:0,twist:0,mirror:0,stir:0,core:false,zoom:.15,keep:.4,liquid:0,gloss:.3}),
 glass:()=>({...bare,back:12,shapes:only(),swirl:0,twist:0,mirror:0,stir:0,core:false,zoom:.15,keep:.3,liquid:.002,gloss:1}),
 fractal:()=>({...bare,back:13,shapes:only(),swirl:0,twist:0,mirror:0,stir:0,core:false,zoom:.15,keep:.4,liquid:0,gloss:.6}),
 moire:()=>({...bare,back:14,shapes:only(),swirl:0,twist:0,mirror:0,stir:0,core:false,zoom:.15,keep:.2,liquid:0,gloss:0}),
 sunset:()=>({...bare,back:15,shapes:only(),swirl:0,twist:0,mirror:0,stir:0,core:false,zoom:.15,keep:.25,liquid:.003,gloss:0}),
 ribbons:()=>({...bare,back:16,shapes:only(),swirl:0,twist:0,mirror:0,stir:0,core:false,zoom:.15,keep:.8,liquid:.006,gloss:.5}),
 flames:()=>({...bare,back:17,shapes:only(),swirl:0,twist:0,mirror:0,stir:0,core:false,zoom:.15,keep:.7,liquid:.014,gloss:.5}),
 maze:()=>({...bare,back:18,shapes:only(),swirl:0,twist:0,mirror:0,stir:0,core:false,zoom:.15,keep:.35,liquid:.002,gloss:.8}),
 tentacles:()=>({...bare,back:0,shapes:only(18),swirl:0,core:false,keep:.72,zoom:.4,mirror:0,stir:.5,gloss:.8}),
 wings:()=>({...bare,back:0,shapes:only(5),swirl:0,core:false,keep:.6,zoom:.6,mirror:1,stir:.3,gloss:.4}),
 crystal:()=>({...bare,back:0,shapes:only(15),swirl:0,core:false,keep:.84,zoom:1.6,mirror:pick([0,3]),stir:.2,gloss:.7}),
 helix:()=>({...bare,back:0,shapes:only(8),swirl:0,core:false,keep:.9,zoom:.9,mirror:1,stir:1,gloss:.3,twist:.5}),
 tumble:()=>({...bare,back:0,shapes:only(9),swirl:0,core:false,keep:.93,zoom:.7,mirror:pick([0,2]),stir:.4,gloss:1}),
 bloom:()=>({...bare,back:0,shapes:only(4),swirl:0,core:false,keep:.8,zoom:1.1,mirror:0,stir:.6,gloss:.6}),
 portals:()=>({...bare,back:0,shapes:only(19),swirl:0,core:false,keep:.82,zoom:-.8,mirror:0,stir:0,gloss:.2}),
 lagoon:()=>({...bare,back:0,shapes:only(7),swirl:0,core:false,keep:.9,zoom:.5,mirror:2,stir:1.2,gloss:1}),
 whirl:()=>({...bare,back:0,shapes:only(13),swirl:0,core:false,keep:.9,zoom:.8,mirror:0,stir:.8,gloss:.5,twist:.4}),
 confetti:()=>({...bare,back:0,shapes:only(12),swirl:0,core:false,keep:.6,zoom:1.4,mirror:0,stir:0,gloss:.2}),
 lasers:()=>({...bare,back:0,shapes:only(1),swirl:0,core:false,keep:.86,zoom:1.7,mirror:pick([0,2]),stir:0,gloss:.1}),
 marble:()=>({...bare,back:0,shapes:only(17),swirl:0,core:false,keep:.88,zoom:.3,mirror:pick([1,2,3]),stir:1.5,gloss:1,liquid:.026}),
};

const between=(low:number,high:number)=>low+Math.random()*(high-low);
const pick=<T,>(list:T[],not:T[]=[])=>{const free=list.filter(v=>!not.includes(v));return free[Math.random()*free.length|0]};
const hsl=(h:number,s:number,l:number)=>[0,8,4].map(n=>{const k=(n+h*12)%12;return l-s*Math.min(l,1-l)*Math.max(-1,Math.min(k-3,9-k,1))});

/** Rolls a new scene: one of the kinds of song, then everything in it left to chance. */
function roll(last?:Scene):Scene{
 const used=last?last.shapes.flatMap((v,i)=>v?[i]:[]):[];
 // Fans, streaks, tunnel, whirl, net, cloud.
 const ground=pick([0,1,3,13,14,17],used);
 const on=new Map<number,number>([[ground,.7]]);
 // A second ground for texture, and only sometimes a solid thing in the middle.
 on.set(pick([0,1,3,13,14,17],[ground]),.4);
  // Rings, blades, wires, pools, comet, ink, then anything from above.
 const extras=[2,5,6,7,10,16,1,0,13,14,18,19];
 for(let n=Math.random()<.5?1:2;n>0;n--)on.set(pick(extras,[...on.keys()]),between(.45,.75));
 if(Math.random()<.2)on.set(12,between(.4,.6));
 // At least a quarter of the way round the colour wheel from the last scene.
 const h=last?(last.hue+between(.25,.75))%1:Math.random(),apart=pick([.08,.17,.33,.5,.58]);
 // One of five ways of colouring: bright, one colour only, two that clash, pale, or deep jewels.
 const way=pick([0,0,1,2,3,4],[]);
 const colours=
  way===1?[hsl(h,.95,.55),hsl((h+.03)%1,.9,.3),hsl(h,.25,.85)]:
  way===2?[hsl(h,1,.52),hsl((h+.5)%1,1,.5),hsl(h,.6,.18)]:
  way===3?[hsl(h,.75,.74),hsl((h+.3)%1,.65,.68),hsl((h+.62)%1,.7,.8)]:
  way===4?[hsl(h,.9,.34),hsl((h+.28)%1,.95,.26),hsl((h+.55)%1,.85,.55)]:
  [hsl(h,between(.8,1),between(.48,.6)),hsl((h+apart)%1,between(.7,1),between(.32,.52)),hsl((h+pick([.06,.5,.8]))%1,between(.6,1),between(.5,.75))];
 const deal=Math.random();
 const world=pick(Object.keys(WORLDS),recent);
 recent.push(world);if(recent.length>20)recent.shift();
 const base:Scene={hue:h,colours,
  zoom:Math.random()<.18?between(-1.1,-.4):between(.25,1.8),
  twist:between(-.5,.5),
  swirl:Math.random()<.4?between(-2.2,2.2):0,
  liquid:between(.007,.028),
  keep:between(.74,.87),
  chroma:between(.003,.014),
  mirror:deal<.25?0:deal<.45?1:deal<.82?2:3,
  folds:3+(Math.random()*6|0),
  gloss:between(.3,1),
  shapes:Array.from({length:20},(_,i)=>on.get(i)??0),
  luck:Array.from({length:16},()=>Math.random()),
  back:pick([0,1,2,3,4,5,6],last?[last.back]:[]),
  mode:0,world:'storm',threads:1,walls:1,ground:.75,stir:1,core:true,
 };
 return {...base,...WORLDS[world](),world};
}

// The view of the song last shown, so leaving and coming back finds it as it was.
let kept:{song:string|number,scene:Scene,seed:number}|undefined;

/** New random numbers for the middle, keeping to the kind that belongs to this scene. */
const dream=(world:string)=>[Object.keys(WORLDS).indexOf(world)+1,Math.random(),Math.random(),Math.random()];

function machine(){
 const surface=document.createElement('canvas');
 const gl=surface.getContext('webgl',{antialias:false,alpha:false,preserveDrawingBuffer:false});
 if(!gl)return;
 const program=(frag:string)=>{
  const p=gl.createProgram()!;
  for(const [type,source] of [[gl.VERTEX_SHADER,VERT],[gl.FRAGMENT_SHADER,frag]] as const){
   const s=gl.createShader(type)!;gl.shaderSource(s,source);gl.compileShader(s);gl.attachShader(p,s);
  }
  gl.bindAttribLocation(p,0,'p');gl.linkProgram(p);
  const at=new Map<string,WebGLUniformLocation|null>();
  return {p,u:(name:string)=>{if(!at.has(name))at.set(name,gl.getUniformLocation(p,name));return at.get(name)!}};
 };
 const feed=program(FEED),show=program(SHOW);
 // Preparing these takes the graphics card several seconds the first time, so it is left to work in the
 // background and only asked whether it has finished.
 const later=gl.getExtension('KHR_parallel_shader_compile');
 let done=false;
 const ready=()=>{
  if(done)return true;
  if(later&&![feed,show].every(x=>gl.getProgramParameter(x.p,later.COMPLETION_STATUS_KHR)))return false;
  for(const x of [feed,show])if(!gl.getProgramParameter(x.p,gl.LINK_STATUS))console.error('Neon:',gl.getProgramInfoLog(x.p));
  return done=true;
 };
 gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
 gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
 const sheet=()=>{
  const texture=gl.createTexture()!,frame=gl.createFramebuffer()!;
  gl.bindTexture(gl.TEXTURE_2D,texture);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  // The edges reflect, so trails falling inward never drag in a hard line.
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  return {texture,frame};
 };
 let front=sheet(),back=sheet();
 const size=(w:number,h:number)=>{
  if(surface.width===w&&surface.height===h)return;
  surface.width=w;surface.height=h;
  for(const s of [front,back]){
   gl.bindTexture(gl.TEXTURE_2D,s.texture);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
   gl.bindFramebuffer(gl.FRAMEBUFFER,s.frame);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,s.texture,0);
   gl.clear(gl.COLOR_BUFFER_BIT);
  }
 };
 return {gl,surface,feed,show,size,ready,
  clear(){for(const s of [front,back]){gl.bindFramebuffer(gl.FRAMEBUFFER,s.frame);gl.clear(gl.COLOR_BUFFER_BIT)}},
  run(w:number,h:number,set:()=>void,gloss:number,time:number,hit:number,wild:number,tone:number[],beat:number[]){
   gl.viewport(0,0,w,h);
   gl.useProgram(feed.p);set();
   gl.bindTexture(gl.TEXTURE_2D,front.texture);gl.bindFramebuffer(gl.FRAMEBUFFER,back.frame);gl.drawArrays(gl.TRIANGLES,0,3);
   [front,back]=[back,front];
   gl.useProgram(show.p);gl.uniform2f(show.u('px'),1/w,1/h);gl.uniform1f(show.u('gloss'),gloss);gl.uniform1f(show.u('t'),time);gl.uniform1f(show.u('kick'),hit);gl.uniform1f(show.u('wild'),wild);gl.uniform4fv(show.u('tone'),tone);gl.uniform4fv(show.u('beat'),beat);
   gl.bindTexture(gl.TEXTURE_2D,front.texture);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.drawArrays(gl.TRIANGLES,0,3);
  },
 };
}

let card:ReturnType<typeof machine>,tried=false;
function prepared(){
 if(!tried||card?.gl.isContextLost()){tried=true;card=machine()}
 return card;
}

export function party(canvas:HTMLCanvasElement,ctx:CanvasRenderingContext2D){
 let now4=0,peak=0,drive=.3,usual=0,beatAt=0,kick=0,glow=0,clock=Math.random()*100,mixed=1;
 let core=dream('wheel'),old=core,melted=1,coreAt=0,mid=0,usualMid=0,high=0,usualHigh=0,stay=6000;
 let heading=[1,.6,.3,0,0],turnAt=0,roll0=0,travel=0,orbit=0;
 const way=[1,0,0,0,0];
 let from=kept?.scene??roll(),to=from,seed=kept?.seed??Math.random()*40,shown=kept?.song;
 const bands=new Float32Array(16);
 // Every so often the picture becomes a tunnel to fly down, then opens out again.
 let tube=0,tubeOn=false,tubeAt=0;
 // While flying: every few seconds the camera swings to the wall, goes through it and comes out in another tunnel.
 let turnFrom=0,turnSide=[1,0],halls=0,surge=0;
 // The loudest the low and high ends have been lately, and the punch and fizz they are giving now.
 let lowTop=.25,highTop=.12,punch=0,fizz=0;
 // A drop: the low end coming back hard. What the picture does about it is left to chance.
 let quick=0,slow=0,dropAt=0,lastDrop=-1,boom=0,way1=1,hush=0,ring=2,force=0;

 return {
  get busy(){return glow>0||!!card&&!card.ready()},
  /** True while the graphics card is still getting the picture ready. */
  preparing(){const c=prepared();return !!c&&!c.ready()},
  /** Forgets the picture, so the next visit starts from black. */
  stop(){card?.clear();glow=0;now4=peak=kick=punch=fizz=quick=slow=boom=hush=force=0;ring=2},
  draw(now:number,gap:number,level:Float32Array,w:number,h:number,playing:boolean,still:boolean,song:string|number){
   const card=prepared();
   ctx.globalAlpha=1;
   if(!card){ctx.clearRect(0,0,w,h);return}
   if(!card.ready())return;
   let bass=0,treble=0,all=0;
   for(let i=0;i<8;i++)bass+=level[i]/8;
   for(let i=32;i<64;i++)treble+=level[i]/32;
   for(let i=0;i<64;i++)all+=level[i]/64;
   for(let i=0;i<16;i++)bands[i]=(level[i*4]+level[i*4+1]+level[i*4+2]+level[i*4+3])/4;
   glow=playing?1600:Math.max(0,glow-gap);
   // `drive` is how hard the song is pushing compared with its own loudest.
   now4+=(all+bass-now4)*(1-Math.exp(-gap/420));
   peak=Math.max(peak*Math.exp(-gap/30000),now4,.35);
   drive+=((playing?Math.min(1,now4/peak):0)-drive)*(1-Math.exp(-gap/900));
   kick*=Math.exp(-gap/190);
   if(playing&&bass>.1&&bass>usual*1.07+.01&&now-beatAt>150){beatAt=now;kick=Math.min(1,.5+(bass-usual)*4)}
   usual+=(bass-usual)*(1-Math.exp(-gap/220));
   // Each end of the range is measured against itself, so a quiet song still moves the picture.
   lowTop=Math.max(lowTop*Math.exp(-gap/6000),bass,.25);highTop=Math.max(highTop*Math.exp(-gap/6000),treble,.12);
   punch=Math.max(punch*Math.exp(-gap/110),playing?(bass/lowTop)**2.2:0);
   fizz=Math.max(fizz*Math.exp(-gap/80),playing?(treble/highTop)**2:0);
   // Snares and voices live in the middle of the range, hats at the top. Each pulls its own lever.
   let mids=0;
   for(let i=8;i<32;i++)mids+=level[i]/24;
   mid*=Math.exp(-gap/230);high*=Math.exp(-gap/130);
   if(playing&&mids>.08&&mids>usualMid*1.1+.012)mid=Math.min(1,.4+(mids-usualMid)*4);
   if(playing&&treble>.04&&treble>usualHigh*1.12+.008)high=Math.min(1,.4+(treble-usualHigh)*6);
   usualMid+=(mids-usualMid)*(1-Math.exp(-gap/260));usualHigh+=(treble-usualHigh)*(1-Math.exp(-gap/200));
   quick+=(bass-quick)*(1-Math.exp(-gap/90));slow+=(bass-slow)*(1-Math.exp(-gap/2600));
   // At least five seconds apart, so the big moments stay big.
   if(playing&&!still&&quick>.2&&quick>slow*1.3+.04&&now-dropAt>5000){
    dropAt=now;
    const pick=()=>{let n;do n=Math.floor(Math.random()*6);while(n===lastDrop);return lastDrop=n};
    // One thing, and now and then a second on top of it.
    for(let i=Math.random()<.35?2:1;i>0;i--){
     const what=pick();
     if(what===0||what===1){boom=1;way1=what?-1:1;force=between(.6,1.4)}                     // blows apart, or gets sucked in
     else if(what===2)hush=1;                                                              // falls quiet and dark
     else if(what===3){turnAt=now+between(900,2200);heading=[Math.random()<.5?-1:1,(Math.random()<.5?-1:1)*between(1.6,2.8),between(-1,1),between(-1.4,1.4),between(-1.4,1.4)]} // whips round
     else if(what===4){old=core;core=dream(to.world);melted=0;coreAt=now}                 // the middle becomes something else
     else{ring=0;force=between(.6,1.4)}                                                     // a shockwave
    }
   }
   boom*=Math.exp(-gap/700);hush*=Math.exp(-gap/1500);ring+=gap/900;
   // The middle turns into something else on a big hit, or when it has been there long enough.
   // It remakes itself on a big hit, or when it has been the same long enough; how long is chance.
   if(playing&&((kick>.6&&now-coreAt>stay*.5)||now-coreAt>stay)){old=core;core=dream(to.world);melted=0;coreAt=now;stay=3500+Math.random()*6500}
   melted=Math.min(1,melted+gap/1100);

   const pace=still?.2:1;
   if(playing){
    clock+=gap/1000*(.75+drive*1.5+kick*.9+boom*2.4)*(1-hush*.75)*pace;
   }
   // A new song brings a new view. It melts over rather than cutting.
   if(shown!==song){
    if(shown!==undefined){from=to;to=roll(from);mixed=0;seed=Math.random()*40}
    old=core;core=dream(to.world);melted=0;coreAt=now;
    shown=song;
   }
   kept={song,scene:to,seed};
   mixed=Math.min(1,mixed+gap/MELT);
   const m=mixed*mixed*(3-2*mixed);
   // The flight: every so often it picks a new heading (in or out, which way to roll, tip and
   // slide) and swings round to it.
   const move=still?0:1;
   if(playing&&now>turnAt){
    turnAt=now+1800+Math.random()*3200;
    const side=()=>Math.random()<.5?-1:1;
    heading=[heading[0]>0&&Math.random()<.6?-1:1,side()*between(.35,1.3),between(-.75,.75),between(-1,1),between(-1,1)];
   }
   const ease=1-Math.exp(-gap/900);
   for(let i=0;i<5;i++)way[i]+=(heading[i]-way[i])*ease;
   if(playing){
    roll0+=gap/1000*(way[1]*(.5+drive*1.1)+boom*way1*4.5)*move;
    orbit+=gap/1000*(.6+drive*1.2+kick*.9)*move;
    travel+=gap/1000*way[0]*(1+tube*.8*Math.sin(surge*1.3))*(1.2+drive*3.4+kick*3+boom*8*way1)*(1-hush*.7)*move;
   }
   const blend=(a:number,b:number)=>a+(b-a)*m;

   const d=devicePixelRatio,scale=Math.min(1,1400/(w*d)),W=Math.max(2,Math.round(w*d*scale)),H=Math.max(2,Math.round(h*d*scale));
   const {gl,feed}=card,step=Math.min(3,gap/16.7);
   if(playing&&now>tubeAt){tubeOn=!tubeOn;tubeAt=now+(tubeOn?9000:5000)+Math.random()*5000}
   tube+=((tubeOn&&!still?1:0)-tube)*(1-Math.exp(-gap/600));
   if(playing&&tube>.5&&now>turnFrom+4200+halls%3*900){turnFrom=now;const a=Math.random()*6.283;turnSide=[Math.cos(a),Math.sin(a)];halls++}
   const u=Math.min(1,(now-turnFrom)/2600),aim=Math.sin(u*Math.PI)**2*1.25,hall=halls-1+u*u*(3-2*u);
   if(playing)surge+=gap/1000*(.5+drive);
   const riding=playing?Math.max(blend(+(from.mode===1),+(to.mode===1)),tube):0,chasing=playing?blend(+(from.mode===2),+(to.mode===2)):0;
   card.size(W,H);
   const shapes=to.shapes.map((v,i)=>blend(from.shapes[i],v)*(playing?1:0));
   card.run(W,H,()=>{
    const f=(name:string,v:number)=>gl.uniform1f(feed.u(name),v);
    f('aspect',W/H);f('t',clock);f('dt',step);f('kick',kick);f('bass',punch);f('treble',fizz);f('level',all);f('seed',seed);f('still',still?1:0);f('wild',still?0:(.5+drive*.8)*step*blend(from.stir,to.stir));
    f('zoom',still?1:1+(way[0]*(.4+Math.abs(blend(from.zoom,to.zoom)))*(.008+drive*.022+kick*.035)+boom*way1*force*.06)*step);
    gl.uniform4f(feed.u('cam'),roll0,way[2],Math.sin(clock*.23+seed)*.12*move,Math.cos(clock*.17+seed*2)*.09*move);
    gl.uniform2f(feed.u('glide'),way[3]*.004*step*move,way[4]*.004*step*move);
    f('rollBy',way[1]*.011*step*move);f('travel',travel);
    f('ride',riding);f('chase',chasing);
    gl.uniform2f(feed.u('aim'),turnSide[0]*aim*move,turnSide[1]*aim*move);f('hall',halls?hall:0);
    gl.uniform3f(feed.u('layers'),blend(from.threads,to.threads),blend(from.walls,to.walls),blend(from.ground,to.ground));
    gl.uniform2f(feed.u('back'),playing?to.back:0,playing?from.back:0);f('sceneMix',Math.min(1,mixed));
    // Up and over, round to look back, and round again.
    gl.uniform3f(feed.u('look'),move*(Math.sin(orbit*.53+seed)*1.7+orbit*.21),move*(orbit*.62+Math.sin(orbit*.29)*.9),roll0*.6);
    f('twist',still?0:blend(from.twist,to.twist)*(.004+drive*.012)*step*Math.sin(clock*.21+.6));
    f('swirl',still?0:blend(from.swirl,to.swirl)*(.04+drive*.05)*step);
    f('liquid',still?0:blend(from.liquid,to.liquid)*step);
    f('keep',Math.pow(blend(from.keep,to.keep)*(1-.3*riding-.45*chasing),step)); // short trails, so the flying stays sharp
    f('chroma',blend(from.chroma,to.chroma)*(1+kick+fizz)*.5*(1-.75*tube));
    f('mirror',m<.5?from.mirror:to.mirror);
    for(let i=0;i<3;i++){
     const a=from.colours[i],b=to.colours[i];
     gl.uniform3f(feed.u('c'+(i+1)),blend(a[0],b[0]),blend(a[1],b[1]),blend(a[2],b[2]));
    }
    gl.uniform1fv(feed.u('on[0]'),shapes);
    gl.uniform4fv(feed.u('luck[0]'),to.luck);
    f('folds',m<.5?from.folds:to.folds);
    gl.uniform1fv(feed.u('band[0]'),bands);
    gl.uniform4fv(feed.u('core'),playing?core:[0,0,0,0]);gl.uniform4fv(feed.u('old'),old);
    f('melt',melted);f('hitMid',mid);f('hitHigh',high);
   },blend(from.gloss,to.gloss),clock,kick,still?0:.5+drive*.8,playing?toneOf(to.world).map((v,i)=>Math.min(1,blend(toneOf(from.world)[i],v)+(i===1?hush*.6:0))):[0,0,0,0],
    still?[0,0,2,0]:[punch,fizz,ring,force]);
   ctx.drawImage(card.surface,0,0,w,h);
  },
 };
}
