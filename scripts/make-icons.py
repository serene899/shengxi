"""生成 PWA 图标（纯本地，无外部依赖除 Pillow）。用法：python3 scripts/make-icons.py"""
import glob
from PIL import Image, ImageDraw, ImageFont

fonts = sorted(glob.glob('/usr/share/fonts/**/NotoSansCJK*Bold*.tt*', recursive=True)) + \
        sorted(glob.glob('/usr/share/fonts/**/NotoSerifCJK-Bold.ttc', recursive=True))
FONT = fonts[0]

def icon(size, pad_ratio=0.0, radius_ratio=0.0):
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    r = int(size * radius_ratio)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=r, fill=(87, 119, 73, 255))
    inner = size * (1 - 2 * pad_ratio)
    f = ImageFont.truetype(FONT, int(inner * 0.58), index=2 if FONT.endswith('.ttc') else 0)
    d.text((size / 2, size / 2 - size * 0.02), '食', font=f, fill=(247, 245, 239, 255), anchor='mm')
    # 小圆点：代表「刻」——记录的一个时刻
    cr = size * 0.045
    cx, cy = size * 0.73, size * 0.73
    d.ellipse([cx - cr, cy - cr, cx + cr, cy + cr], fill=(217, 130, 43, 255))
    return img

icon(192).save('public/icons/icon-192.png')
icon(512).save('public/icons/icon-512.png')
icon(512, pad_ratio=0.12).save('public/icons/icon-maskable-512.png')
icon(180).convert('RGB').save('public/icons/apple-touch-icon.png')
icon(64, radius_ratio=0.2).save('public/favicon.png')
print('font', FONT)
