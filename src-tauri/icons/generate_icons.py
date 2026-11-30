"""Generate every native icon from icon.svg. Requires Pillow; no fonts or network."""
import argparse
from io import BytesIO
from pathlib import Path
from xml.etree import ElementTree
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parent
source = ElementTree.parse(root / "icon.svg").getroot()
scale = 1024 / float(source.attrib["viewBox"].split()[2])
image = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
draw = ImageDraw.Draw(image)
for element in source:
    tag = element.tag.rsplit("}", 1)[-1]
    if tag == "title":
        continue
    if tag == "rect":
        x, y, width, height = (float(element.attrib[key]) * scale for key in ("x", "y", "width", "height"))
        draw.rounded_rectangle((x, y, x + width, y + height), radius=float(element.attrib["rx"]) * scale, fill=element.attrib["fill"])
    elif tag == "polygon":
        points = [tuple(float(value) * scale for value in point.split(",")) for point in element.attrib["points"].split()]
        draw.polygon(points, fill=element.attrib["fill"])
    else:
        raise ValueError(f"Unsupported icon shape: {tag}")

assets = {}
for size, filename in [(16, "16x16.png"), (24, "24x24.png"), (32, "32x32.png"), (48, "48x48.png"), (64, "64x64.png"), (128, "128x128.png"), (256, "128x128@2x.png"), (512, "icon.png")]:
    output = BytesIO()
    image.resize((size, size), Image.Resampling.LANCZOS).save(output, format="PNG")
    assets[filename] = output.getvalue()
for format, filename in [("ICO", "icon.ico"), ("ICNS", "icon.icns")]:
    output = BytesIO()
    options = {"sizes": [(size, size) for size in (16, 20, 24, 32, 40, 48, 64, 96, 128, 256)]} if format == "ICO" else {}
    image.save(output, format=format, **options)
    assets[filename] = output.getvalue()

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--check", action="store_true", help="Check generated files without changing them")
check = parser.parse_args().check
outdated = []
for filename, content in assets.items():
    path = root / filename
    if check:
        if not path.exists() or path.read_bytes() != content:
            outdated.append(filename)
    else:
        path.write_bytes(content)
if outdated:
    parser.exit(1, "Icons need regeneration: " + ", ".join(outdated) + "\n")
print(f"{'Verified' if check else 'Generated'} {len(assets)} LINK icons from icon.svg.")
