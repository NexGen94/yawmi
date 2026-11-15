# Grid contact sheets of sweep shots: python grid.py <size> <scheme> <state> <cols> <rows> <scale> <prefix> [routes,...]
import json, sys, os
from PIL import Image, ImageDraw
here = os.path.dirname(os.path.abspath(__file__))
sweep = os.path.join(here, '..', '..', 'shots', 'sweep')
out = os.path.join(here, '..', '..', 'shots', 'review-design', 'sheets')
os.makedirs(out, exist_ok=True)
size, scheme, state = sys.argv[1:4]; cols, rows, scale, prefix = int(sys.argv[4]), int(sys.argv[5]), float(sys.argv[6]), sys.argv[7]
filt = sys.argv[8].split('|') if len(sys.argv) > 8 else None
d = json.load(open(os.path.join(sweep, 'summary.json'), encoding='utf-8'))
xs = [x for x in d['results'] if str(x['size']) == size and x['scheme'] == scheme and x['state'] == state]
if filt: xs = [x for x in xs if x['route'] in filt]
per = cols * rows
for k in range(0, len(xs), per):
    chunk = xs[k:k + per]
    ims = [Image.open(os.path.join(sweep, x['png'])).convert('RGB') for x in chunk]
    ims = [im.resize((int(im.width * scale), int(im.height * scale))) for im in ims]
    w, h = ims[0].width, ims[0].height + 20
    s = Image.new('RGB', (cols * (w + 8), rows * (h + 8)), 'white'); dr = ImageDraw.Draw(s)
    for i, (x, im) in enumerate(zip(chunk, ims)):
        cx, cy = (i % cols) * (w + 8), (i // cols) * (h + 8)
        dr.text((cx + 4, cy + 3), x['route'] + ' ' + x['png'], fill='black'); s.paste(im, (cx, cy + 20))
    s.save(os.path.join(out, f'{prefix}-{k // per:02d}.png')); print(prefix, k // per, [x['route'] for x in chunk])
