"""Generate the Deep Focus panoramic print and its square sleeve."""
from pathlib import Path
from PIL import Image,ImageDraw,ImageFilter
import numpy as np
p=Path('public/covers'); p.mkdir(exist_ok=True)
rng=np.random.default_rng(908)
W,H=3200,880
x=np.arange(W)/W; y=np.arange(H)[:,None]/H
sun=.735; sy=.356; rad=.209
r=np.hypot((x-sun)*W/H,(y-sy))
def rgb(s):return np.array(bytes.fromhex(s).hex() and list(bytes.fromhex(s)),dtype=float)
def lerp(a,b,t):return a+(b-a)*np.clip(t,0,1)[...,None]
def noise(n):return np.interp(x,np.linspace(0,1,n),rng.normal(0,1,n))
def texture(a,b):return np.array(Image.fromarray(rng.normal(0,1,(b,a)).astype('f')).resize((W,H),Image.Resampling.BICUBIC))
sky=lerp(rgb('518586'),rgb('f6e6ae'),.21+y*.99+texture(9,7)*.05)
sky=lerp(sky,rgb('fff1af'),.68*np.exp(-r*r*3.6)+.048*texture(9,60)+.014*texture(20,160))
sky[r<rad]=rgb('ffefb5')
im=Image.fromarray(sky.clip(0,255).astype('uint8'));del sky
layers=[('749b8e','c8d6a2',[.27,.26,.18,.23,.34,.29,.36,.42,.29,.245,.35,.43,.47,.5,.44,.4,.32,.27,.20],.026,0),('4f837c','9bbbb0',[.4,.5,.35,.45,.32,.27,.21,.27,.37,.45,.5,.54,.52,.58,.52,.43,.32,.37,.30],.021,0),('2e6d70','9bc0a0',[.27,.22,.32,.36,.42,.45,.39,.31,.36,.38,.43,.55,.6,.67,.6,.52,.5,.46,.39],.017,6),('195457','94b5a1',[.46,.44,.52,.45,.45,.5,.46,.48,.45,.5,.59,.64,.695,.72,.68,.6,.56,.48,.42],.014,14),('103e43','759d8a',[.5,.55,.61,.6,.57,.54,.52,.55,.64,.69,.66,.71,.76,.8,.755,.68,.595,.58,.53],.014,35),('082c32','3a6862',[.69,.66,.68,.7,.64,.69,.65,.58,.61,.655,.72,.76,.84,.9,.93,.88,.80,.73,.68],.008,72),('051d22','0b3132',[.75,.76,.78,.8,.71,.7,.72,.72,.76,.825,.89,.93,1.01,1.065,.985,.92,.84,.79,.71],.01,145)]
def pine(d,c,b,h):
    top=b-h; width=h*rng.uniform(.09,.175)
    d.line((c,b,c,top),255,max(1,int(width*.13)))
    for side in [-1,1]:
        pts=[(c,b),(c,top)]
        for k in np.linspace(.03,.96,round(5+h/9)):
            w=side*width*k**.8*rng.uniform(.5,1.16); z=top+h*k
            pts.extend([(c+w*.28,z),(c+w*.75,z+abs(w)*.28),(c+w,z+abs(w)*.77),(c+w*.6,z+abs(w)*.58),(c+w*.41,z+abs(w)*.82)])
        d.polygon(pts,255)
for i,(a,b,profile,jitter,tree) in enumerate(layers):
    base=np.interp(x,np.linspace(0,1,len(profile)),profile)
    ridge=base+sum(noise(31*2**j)*jitter*.6**j for j in range(7))
    mask=Image.new('L',(W,H));d=ImageDraw.Draw(mask)
    d.polygon([(0,H),*enumerate((ridge*H).astype(int).tolist()),(W,H)],255)
    if tree:
        for center in np.arange(0,W,max(1,int(tree/20))):
            center=int(center);h=tree*rng.uniform(.1,1.08)*(1+.18*np.sin(center*.043))
            pine(d,center,ridge[center]*H+h*.16,h)
    if i==6:
        for c,h in [(3165,488),(3094,295),(2985,240),(2904,163),(1315,235),(1400,170),(1130,300),(1550,132)]:pine(d,c,ridge[c]*H+46,h)
    fog=(y-base)*3.65+.08*texture(16,8)+.036*texture(29,22)+.065
    layer=lerp(rgb(a),rgb(b),fog)
    im.paste(Image.fromarray(layer.astype('uint8')),mask=mask.filter(ImageFilter.GaussianBlur(max(.35,1.4-.25*i))))
    del layer,mask
# tiny silhouettes flying across the valley
d=ImageDraw.Draw(im)
for cx,cy,w,tilt in [(1880,249,16,-.12),(1942,223,23,.18),(2002,259,12,.32),(2058,184,14,-.24),(2642,168,11,.16),(2680,143,16,-.18)]:
    d.polygon([(cx+t*w,cy+(s+t*tilt)*w) for t,s in [(-1,-.34),(-.41,-.31),(0,-.1),(.54,-.4),(1,-.36),(.45,-.24),(0,.14),(-.5,-.21)]],fill='#1b3b39')
mat=np.asarray(im).astype('f');mat+=rng.normal(0,6,(H,W,1)).astype('f')
im=Image.fromarray(np.clip(mat,0,255).astype('uint8'))
im.crop((1912,0,2792,H)).resize((320,320),Image.Resampling.LANCZOS).save(p/'mix0.jpg',quality=93)
im.resize((2400,660),Image.Resampling.LANCZOS).save(p/'mix0-full.jpg',quality=92)
