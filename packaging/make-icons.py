# Draws the WLED Panel icon (same design as public/icon.svg) and writes icon.png, icon.ico and icon.icns.
# usage: python3 make-icons.py <outdir>
import sys, os
from PIL import Image, ImageDraw
out = sys.argv[1]
def draw(n):
    s = 4  # supersample
    N = n * s
    im = Image.new('RGBA', (N, N), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    k = N / 64
    d.rounded_rectangle([0, 0, N - 1, N - 1], radius=14 * k, fill=(15, 17, 21, 255))
    for cx, col in ((16, (255, 59, 59)), (32, (59, 209, 111)), (48, (79, 140, 255))):
        r = 7 * k
        d.ellipse([cx * k - r, 32 * k - r, cx * k + r, 32 * k + r], fill=col + (255,))
    return im.resize((n, n), Image.LANCZOS)
big = draw(1024)
big.save(os.path.join(out, 'icon.png'))
draw(256).save(os.path.join(out, 'icon.ico'), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
big.save(os.path.join(out, 'icon.icns'))
