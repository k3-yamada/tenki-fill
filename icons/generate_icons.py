#!/usr/bin/env python3
"""TenkiFill のアイコン (16/32/48/128) を再生成する。

デザイン: 青緑の角丸正方形に、白い表グリッドと下向き矢印。
4倍解像度で描いてから縮小し、アンチエイリアスを効かせる。
使い方: python3 icons/generate_icons.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

TEAL = (11, 114, 133, 255)
WHITE = (255, 255, 255, 255)
SS = 4  # supersampling


def draw(size: int) -> Image.Image:
    s = size * SS
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # 角丸の背景
    d.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.18), fill=TEAL)
    # 表グリッド (白い枠と仕切り)
    gx0, gy0, gx1, gy1 = int(s * 0.20), int(s * 0.16), int(s * 0.80), int(s * 0.52)
    lw = max(2, int(s * 0.055))
    d.rectangle([gx0, gy0, gx1, gy1], outline=WHITE, width=lw)
    d.line([(s // 2, gy0), (s // 2, gy1)], fill=WHITE, width=lw)
    d.line([(gx0, (gy0 + gy1) // 2), (gx1, (gy0 + gy1) // 2)], fill=WHITE, width=lw)
    # 下向き矢印
    cx = s // 2
    shaft_w = int(s * 0.07)
    top, head_top, bottom = int(s * 0.60), int(s * 0.74), int(s * 0.90)
    head_half = int(s * 0.17)
    d.rectangle([cx - shaft_w // 2, top, cx + shaft_w // 2, head_top], fill=WHITE)
    d.polygon(
        [(cx - head_half, head_top), (cx + head_half, head_top), (cx, bottom)],
        fill=WHITE,
    )
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    out = Path(__file__).parent
    for size in (16, 32, 48, 128):
        draw(size).save(out / f"icon{size}.png")
        print(f"icon{size}.png")


if __name__ == "__main__":
    main()
