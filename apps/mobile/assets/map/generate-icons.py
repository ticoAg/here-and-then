"""Generates the map marker images (prototype 03). Run: python3 generate-icons.py (needs Pillow).

All images are @2x: the logical size is half the pixel size, and Metro hands that scale to
MapLibre. Drawn at 4x and downsampled for smooth edges.

- fan@2x.png          orange sector, apex at the image center, pointing up (heading 0). The map
                      rotates it with `icon-rotate`.
- unknown-ring@2x.png dashed circle for photos without a known heading.
- cluster-N@2x.png    dark capsule with a photo-circle on the left; N = number of digits the
                      count needs. The count itself is drawn by a text layer.
- public-square@2x.png    rounded square with a white border and a thin dark outline: the public
                          photo marker before (or without) its thumbnail (prototype 11).
- public-cluster-N@2x.png the same capsule as cluster-N with a rounded square instead of a circle.
"""

import math
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).parent
SS = 4  # supersampling factor
ACCENT = (234, 88, 12)
INK = (19, 23, 20)
RING = (62, 70, 65)
TONE = (216, 211, 200)


def canvas(w, h):
    return Image.new("RGBA", (w * SS, h * SS), (0, 0, 0, 0))


def save(img, name):
    w, h = img.size[0] // SS, img.size[1] // SS
    img.resize((w, h), Image.LANCZOS).save(OUT / name)


def fan():
    size = 144
    img = canvas(size, size)
    layer = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    c = size * SS / 2
    r = 68 * SS
    half = math.radians(22)
    pts = [(c, c)]
    steps = 24
    for i in range(steps + 1):
        a = -half + 2 * half * i / steps  # 0 rad = up, clockwise positive
        pts.append((c + r * math.sin(a), c - r * math.cos(a)))
    d.polygon(pts, fill=(*ACCENT, 128))
    save(layer, "fan@2x.png")


def unknown_ring():
    size = 88
    img = canvas(size, size)
    d = ImageDraw.Draw(img)
    c = size * SS / 2
    r = 40 * SS - 1.5 * SS
    n = 14
    for i in range(n):
        a0 = 360 * i / n
        d.arc([c - r, c - r, c + r, c + r], a0, a0 + 360 / n * 0.58, fill=(*RING, 255), width=3 * SS)
    save(img, "unknown-ring@2x.png")


def cluster(digits):
    w = 2 * (42 + 8 * digits)
    h = 60
    img = canvas(w, h)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, w * SS - 1, h * SS - 1], radius=h * SS / 2, fill=(*INK, 255))
    cx, cy, cr = 8 + 22, 30, 22  # circle center and radius at 2x
    d.ellipse(
        [(cx - cr) * SS, (cy - cr) * SS, (cx + cr) * SS, (cy + cr) * SS],
        fill=(*TONE, 255),
        outline=(255, 255, 255, 255),
        width=3 * SS,
    )
    save(img, f"cluster-{digits}@2x.png")


def public_square():
    size = 30  # logical px; the marker view in PhotoMap.tsx has the same measurements
    img = canvas(size * 2, size * 2)
    d = ImageDraw.Draw(img)
    full = size * 2 * SS
    d.rounded_rectangle([0, 0, full - 1, full - 1], radius=16 * SS, fill=(*INK, 255))
    d.rounded_rectangle([2 * SS, 2 * SS, full - 2 * SS - 1, full - 2 * SS - 1], radius=14 * SS, fill=(255, 255, 255, 255))
    d.rounded_rectangle([6 * SS, 6 * SS, full - 6 * SS - 1, full - 6 * SS - 1], radius=10 * SS, fill=(*TONE, 255))
    save(img, "public-square@2x.png")


def public_cluster(digits):
    w = 2 * (42 + 8 * digits)
    h = 60
    img = canvas(w, h)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, w * SS - 1, h * SS - 1], radius=h * SS / 2, fill=(*INK, 255))
    x0, y0, x1, y1 = 8, 8, 52, 52  # the swatch at 2x
    d.rounded_rectangle(
        [x0 * SS, y0 * SS, x1 * SS, y1 * SS],
        radius=12 * SS,
        fill=(*TONE, 255),
        outline=(255, 255, 255, 255),
        width=3 * SS,
    )
    save(img, f"public-cluster-{digits}@2x.png")


fan()
unknown_ring()
public_square()
for n in range(1, 5):
    cluster(n)
    public_cluster(n)
