#!/usr/bin/env python3
"""Polder icons: Land unter der Wasserlinie (weiß, near-black, gelber Deich).
Erzeugt icons/icon-180/192/512.png + maskable-Varianten aus derselben Geometrie
wie icon.svg (Land ab 65.6 %, gelbe Linie 62 bis 65.6 % der Kantenlänge)."""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icons"
WHITE, BLACK, YELLOW = (255, 255, 255, 255), (10, 10, 10, 255), (255, 237, 41, 255)


def draw(size, inset=0.0):
    img = Image.new("RGBA", (size, size), WHITE)
    d = ImageDraw.Draw(img)
    # Geometrie im (ggf. verkleinerten) Inhaltsbereich, Kanten bleiben Vollformat
    s = size * (1 - 2 * inset)
    top = size * inset
    land_y = top + s * (336 / 512)
    line_y = top + s * (316 / 512)
    d.rectangle([0, land_y, size, size], fill=BLACK)
    d.rectangle([0, line_y, size, land_y], fill=YELLOW)
    if inset:  # maskable: unter dem sichtbaren Kreis bleibt die Fläche weiß/schwarz
        pass
    return img


def main():
    OUT.mkdir(exist_ok=True)
    for size in (180, 192, 512):
        draw(size).save(OUT / f"icon-{size}.png")
    for size in (192, 512):
        draw(size, inset=0.12).save(OUT / f"icon-{size}-maskable.png")
    print("OK:", sorted(p.name for p in OUT.glob("*.png")))


if __name__ == "__main__":
    main()
