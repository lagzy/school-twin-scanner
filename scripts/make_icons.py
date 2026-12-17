"""Draws the app icons into public/. Run once with: py -3 scripts/make_icons.py

Needs Pillow. The icon is an isometric cube inside camera viewfinder corners.
"""

from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "public"
BACKGROUND = (15, 23, 32)
TOP = (120, 180, 255)
LEFT = (40, 118, 235)
RIGHT = (22, 78, 168)
BRACKET = (232, 238, 244)
SUPERSAMPLE = 4


def cube_points(cx: float, cy: float, s: float) -> dict[str, tuple[float, float]]:
    dx = s * 0.866
    return {
        "top": (cx, cy - s),
        "ur": (cx + dx, cy - s / 2),
        "lr": (cx + dx, cy + s / 2),
        "bottom": (cx, cy + s),
        "ll": (cx - dx, cy + s / 2),
        "ul": (cx - dx, cy - s / 2),
        "center": (cx, cy),
    }


def draw_icon(size: int, content_scale: float) -> Image.Image:
    """content_scale shrinks the drawing towards the centre (maskable icons need a safe zone)."""
    big = size * SUPERSAMPLE
    img = Image.new("RGB", (big, big), BACKGROUND)
    d = ImageDraw.Draw(img)
    c = big / 2
    p = cube_points(c, c, big * 0.25 * content_scale)
    d.polygon([p["top"], p["ur"], p["center"], p["ul"]], fill=TOP)
    d.polygon([p["ul"], p["center"], p["bottom"], p["ll"]], fill=LEFT)
    d.polygon([p["center"], p["ur"], p["lr"], p["bottom"]], fill=RIGHT)

    half = big * 0.38 * content_scale
    arm = big * 0.12 * content_scale
    width = max(1, round(big * 0.035 * content_scale))
    for sx in (-1, 1):
        for sy in (-1, 1):
            x, y = c + sx * half, c + sy * half
            d.line([(x, y), (x - sx * arm, y)], fill=BRACKET, width=width)
            d.line([(x, y), (x, y - sy * arm)], fill=BRACKET, width=width)
            r = width / 2
            d.ellipse([x - r, y - r, x + r, y + r], fill=BRACKET)
    return img.resize((size, size), Image.LANCZOS)


def favicon_svg() -> str:
    p = cube_points(32, 32, 16)

    def pts(*names: str) -> str:
        return " ".join(f"{p[n][0]:.2f},{p[n][1]:.2f}" for n in names)

    def rgb(color: tuple[int, int, int]) -> str:
        return "#%02x%02x%02x" % color

    corners = []
    for sx in (-1, 1):
        for sy in (-1, 1):
            x, y = 32 + sx * 24, 32 + sy * 24
            corners.append(f"M{x - sx * 8} {y}H{x}V{y - sy * 8}")
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">\n'
        f'  <rect width="64" height="64" rx="12" fill="{rgb(BACKGROUND)}"/>\n'
        f'  <polygon points="{pts("top", "ur", "center", "ul")}" fill="{rgb(TOP)}"/>\n'
        f'  <polygon points="{pts("ul", "center", "bottom", "ll")}" fill="{rgb(LEFT)}"/>\n'
        f'  <polygon points="{pts("center", "ur", "lr", "bottom")}" fill="{rgb(RIGHT)}"/>\n'
        f'  <path d="{" ".join(corners)}" fill="none" stroke="{rgb(BRACKET)}" stroke-width="3" '
        'stroke-linecap="round" stroke-linejoin="round"/>\n'
        "</svg>\n"
    )


def main() -> None:
    OUT.mkdir(exist_ok=True)
    draw_icon(192, 1.0).save(OUT / "pwa-192.png", optimize=True)
    draw_icon(512, 1.0).save(OUT / "pwa-512.png", optimize=True)
    draw_icon(512, 0.72).save(OUT / "maskable-512.png", optimize=True)
    draw_icon(180, 0.92).save(OUT / "apple-touch-icon.png", optimize=True)
    (OUT / "favicon.svg").write_text(favicon_svg(), encoding="utf-8")
    for f in sorted(OUT.iterdir()):
        print(f"{f.name}: {f.stat().st_size} bytes")


if __name__ == "__main__":
    main()
