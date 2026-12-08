"""
สร้างไอคอนแอป Tizen TV (512x423) ด้วย Pillow
รัน: python scripts/make-icon.py
"""
from __future__ import annotations

import os
from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H = 512, 423
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "app", "icon.png")


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def make_background() -> Image.Image:
    img = Image.new("RGB", (W, H), (8, 8, 16))
    d = ImageDraw.Draw(img)

    # gradient แนวตั้งอ่อน ๆ
    for y in range(H):
        t = y / (H - 1)
        r = int(lerp(12, 6, t))
        g = int(lerp(10, 6, t))
        b = int(lerp(26, 12, t))
        d.line([(0, y), (W, y)], fill=(r, g, b))

    # วงเรืองแสงม่วง-ชมพู
    glow = Image.new("RGB", (W, H), (0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([W * 0.10, H * 0.02, W * 0.90, H * 0.98], fill=(120, 60, 220))
    glow = glow.filter(ImageFilter.GaussianBlur(70))

    glow2 = Image.new("RGB", (W, H), (0, 0, 0))
    gd2 = ImageDraw.Draw(glow2)
    gd2.ellipse([W * 0.45, H * 0.45, W * 1.05, H * 1.05], fill=(220, 50, 130))
    glow2 = glow2.filter(ImageFilter.GaussianBlur(80))

    base = Image.blend(img, Image.blend(img, glow, 0.55), 0.85)
    base = Image.blend(base, glow2, 0.35)
    return base


def draw_mic(img: Image.Image) -> None:
    d = ImageDraw.Draw(img, "RGBA")

    cx = W * 0.5
    top = H * 0.20
    body_w = 74
    body_h = 132

    # ตัวไมค์
    d.rounded_rectangle(
        [cx - body_w / 2, top, cx + body_w / 2, top + body_h],
        radius=body_w / 2,
        fill=(255, 255, 255, 245),
    )

    # ตะแกรงไมค์
    for i in range(3):
        y = top + 34 + i * 22
        d.rounded_rectangle(
            [cx - body_w / 2 + 12, y, cx + body_w / 2 - 12, y + 5],
            radius=3,
            fill=(150, 140, 200, 170),
        )

    # โค้งรับเสียง
    arc_box = [cx - 78, top + 64, cx + 78, top + body_h + 46]
    d.arc(arc_box, start=20, end=160, fill=(255, 255, 255, 230), width=11)

    # ขาไมค์
    stem_top = top + body_h + 62
    d.rounded_rectangle(
        [cx - 6, stem_top, cx + 6, stem_top + 44], radius=6, fill=(255, 255, 255, 235)
    )
    d.rounded_rectangle(
        [cx - 34, stem_top + 44, cx + 34, stem_top + 54], radius=6, fill=(255, 255, 255, 235)
    )

    # คลื่นเสียงข้าง ๆ
    for i, (r, alpha) in enumerate([(46, 140), (66, 95), (86, 55)]):
        d.arc(
            [cx - r - 30, top + 40 - r, cx + r + 30, top + 40 + r + 130],
            start=250,
            end=290,
            fill=(255, 90, 170, alpha),
            width=7,
        )


def draw_text(img: Image.Image) -> None:
    d = ImageDraw.Draw(img, "RGBA")
    text = "KARAOKE"

    font = None
    for candidate in (
        "C:/Windows/Fonts/segoeuib.ttf",
        "C:/Windows/Fonts/arialbd.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ):
        try:
            font = ImageFont.truetype(candidate, 40)
            break
        except OSError:
            continue

    if font is None:
        font = ImageFont.load_default()

    bbox = d.textbbox((0, 0), text, font=font)
    tw = bbox[2] - bbox[0]
    d.text(((W - tw) / 2, H - 64), text, font=font, fill=(255, 255, 255, 235))


def main() -> None:
    img = make_background()
    draw_mic(img)
    draw_text(img)
    img = img.filter(ImageFilter.SMOOTH)
    img.save(OUT, "PNG")
    print(f"icon written: {OUT} ({W}x{H})")


if __name__ == "__main__":
    main()
