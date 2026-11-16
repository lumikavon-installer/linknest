"""Rebuild deterministic application icons. Requires Pillow; no remote assets."""
from pathlib import Path
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parent
image = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
draw = ImageDraw.Draw(image)
draw.rounded_rectangle((28, 28, 996, 996), radius=224, fill="#177A60")
draw.rounded_rectangle((238, 324, 742, 778), radius=42, fill="#9BD4BE")
draw.rounded_rectangle((296, 248, 736, 726), radius=42, fill="#DCF2E8")
draw.rounded_rectangle((376, 188, 772, 666), radius=42, fill="#FFFFFF")
for xy in [(452, 294, 692, 294), (452, 358, 612, 358)]:
    draw.line(xy, fill="#177A60", width=26)
    for x in (xy[0], xy[2]):
        draw.ellipse((x - 13, xy[1] - 13, x + 13, xy[1] + 13), fill="#177A60")
draw.polygon([(570, 464), (666, 464), (666, 572), (618, 540), (570, 572)], fill="#177A60")
for size, filename in [(32, "32x32.png"), (128, "128x128.png"), (256, "128x128@2x.png"), (512, "icon.png")]:
    image.resize((size, size), Image.Resampling.LANCZOS).save(root / filename)
image.save(root / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
image.save(root / "icon.icns")
print("Generated PNG, ICO and ICNS app icons.")
