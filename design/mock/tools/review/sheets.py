# Contact sheets of the sweep shots for the design review.
# usage: python sheets.py <size> <scheme> <state> <per_row> <scale> <outprefix> [route-filter,...]
import json, sys, os
from PIL import Image, ImageDraw
here = os.path.dirname(os.path.abspath(__file__))
sweep = os.path.join(here, '..', '..', 'shots', 'sweep')
out = os.path.join(here, '..', '..', 'shots', 'review-design', 'sheets')
os.makedirs(out, exist_ok=True)
size, scheme, state, per, scale, prefix = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), float(sys.argv[5]), sys.argv[6]
filt = sys.argv[7].split(',') if len(sys.argv) > 7 else None
d = json.load(open(os.path.join(sweep, 'summary.json'), encoding='utf-8'))
rows = [x for x in d['results'] if str(x['size']) == size and x['scheme'] == scheme and x['state'] == state]
if filt: rows = [x for x in rows if x['route'] in filt]
ims = []
for x in rows:
    im = Image.open(os.path.join(sweep, x['png'])).convert('RGB')
    im = im.resize((int(im.width * scale), int(im.height * scale)))
    ims.append((x['route'], im))
k = 0
for i in range(0, len(ims), per):
    chunk = ims[i:i + per]
    w = sum(im.width for _, im in chunk) + 10 * len(chunk); h = max(im.height for _, im in chunk) + 22
    s = Image.new('RGB', (w, h), 'white'); dr = ImageDraw.Draw(s); x0 = 0
    for r, im in chunk:
        dr.text((x0 + 4, 4), r, fill='black'); s.paste(im, (x0, 22)); x0 += im.width + 10
    s.save(os.path.join(out, f'{prefix}-{k:02d}.png')); print(prefix, k, [r for r, _ in chunk]); k += 1
