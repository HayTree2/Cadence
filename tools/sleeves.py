"""Resize the stock photography used on the original sessions' covers. Run once, not at app startup."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess,io
from PIL import Image, ImageOps
p=Path('public/covers'); p.mkdir(exist_ok=True)
photos={0:'1470252649378-9c29740c9fa8',1:'1519608487953-e999c86e7455',2:'1464822759023-fed622ff2c3b',3:'1518837695005-2083093ee35b',4:'1462331940025-496dfbfc7564',5:'1490750967868-88aa4486c946',7:'1472120435266-53107fd0c44a',9:'1470770841072-f978cf4d019e','mix1':'1519501025264-65ba15a82390','mix2':'1500530855697-b586d89ba3ee','mix3':'1470071459604-3b5ec3a7fe05'}
def fetch(item):
    k,id=item; wide=type(k)==str; width=1720 if wide else 420
    data=subprocess.check_output(['curl.exe','-fLs','--max-time','18','--retry','1',f'https://images.unsplash.com/photo-{id}?w={width}&q=85&fit=crop'])
    im=Image.open(io.BytesIO(data)).convert('RGB')
    if wide: ImageOps.fit(im,(1620,480)).save(p/f'{k}-full.jpg',quality=88)
    ImageOps.fit(im,(280,280)).save(p/f'{k}.jpg',quality=90)
    print(k,im.size)
with ThreadPoolExecutor(6) as pool:
    tasks=[pool.submit(fetch,item) for item in photos.items()]
    for t in tasks:
        if t.exception(): print(t.exception())
