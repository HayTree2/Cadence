"""Generate the optional original downtempo demo recordings. Requires numpy and soundfile."""
from pathlib import Path
import numpy as np, soundfile as sf
RATE=22050
out=Path('public/sessions');out.mkdir(exist_ok=True)
for i,seconds in enumerate([222,267,198,245,216,184,290,251,220,208,243,186]):
    rng=np.random.default_rng(753+i)
    bpm=76+i*3; beat=60/bpm; length=round(beat*RATE)
    track=np.zeros(seconds*RATE); base=[42,40,38,37,41,35][i%6]
    def tone(start,pitch,vol,decay,mode='pad'):
        s=int(start*length); a=track[s:s+int(decay*RATE)]; t=np.arange(a.size)/RATE
        freq=440*2**((pitch-69)/12); p=2*np.pi*freq*t
        if mode=='pad':
            wave=(np.sin(p)+.45*np.sin(1.003*p)+.2*np.sin(2*p))*(1-np.exp(-12*t))
        else:
            wave=(np.sin(p+.32*np.sin(2.002*p)*np.exp(-6*t))+.25*np.sin(3*p))*(1-np.exp(-190*t))
        a+=wave*vol*np.exp(-4*t/decay)*(1-np.exp((t-decay)*40))
    pattern=rng.choice([0,2,5,7,9,12,14],16)
    for j in range(int(seconds/beat/4)+1):
        b=j*4; root=base+[0,5,-2,3,0,-4,5,-2][(j+i)%8]
        tone(b,root,.24,4.8); tone(b+2.5,root+7,.1,2)
        for k,n in enumerate([12,19,26,29]):tone(b+k*.065,root+n,.088,5.1)
        for k in range(4):
            if (j//4+k)%5!=0:tone(b+k+.5,root+24+pattern[(j%4)*4+k],.072,1.7,'bell')
            if j%24 in [0,1,22,23]:continue
            s=(b+k)*length;a=track[s:s+RATE//2];t=np.arange(a.size)/RATE
            if k%2==0 or i%3==1:a+=.28*np.sin(2*np.pi*(47*t-2*np.exp(-55*t)))*np.exp(-10*t)
            if k==2:a+=rng.normal(size=a.size)*.062*np.exp(-20*t)
            s+=length//2;a=track[s:s+RATE//8]; t=np.arange(a.size)/RATE
            a+=np.diff(rng.normal(size=a.size+1))*.02*np.exp(-44*t)
    track[-RATE*4:]*=np.linspace(1,0,RATE*4)
    sf.write(out/f'{i}.mp3',np.tanh(track),RATE,compression_level=.78)
