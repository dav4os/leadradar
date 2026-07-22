# генерация иконок расширения
from PIL import Image, ImageDraw, ImageFont

def make(size):
    img = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    r = size // 5
    # градиент примерно: синий → фиолетовый
    for y in range(size):
        t = y / size
        col = (int(37 + (124 - 37) * t), int(99 + (58 - 99) * t), int(235 + (237 - 235) * t), 255)
        d.line([(0, y), (size, y)], fill=col)
    # скругление маской
    mask = Image.new('L', (size, size), 0)
    dm = ImageDraw.Draw(mask)
    dm.rounded_rectangle([0, 0, size - 1, size - 1], radius=r, fill=255)
    img.putalpha(mask)
    # буквы LR
    try:
        font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', int(size * 0.46))
    except Exception:
        font = ImageFont.load_default()
    d = ImageDraw.Draw(img)
    bbox = d.textbbox((0, 0), 'LR', font=font)
    w, h = bbox[2] - bbox[0], bbox[3] - bbox[1]
    d.text(((size - w) / 2 - bbox[0], (size - h) / 2 - bbox[1]), 'LR', font=font, fill=(255, 255, 255, 255))
    img.save(f'icon{size}.png')

for s in (16, 48, 128):
    make(s)
print('icons ok')
