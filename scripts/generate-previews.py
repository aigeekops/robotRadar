"""Generate WebP previews for the machine strip and catalog with Pillow."""

import json
from pathlib import Path

from PIL import Image

PUBLIC = Path(__file__).resolve().parents[1] / "public"
PREVIEWS = PUBLIC / "previews"

for robot in json.loads((PUBLIC / "robots/manifest.json").read_text()):
    robot_id = robot["id"]
    with Image.open(PREVIEWS / f"{robot_id}.png") as image:
        for width in (256, 640):
            height = round(image.height * width / image.width)
            thumb = image.resize((width, height), Image.Resampling.LANCZOS)
            thumb.save(
                PREVIEWS / f"{robot_id}-{width}.webp",
                format="WEBP",
                quality=80,
                method=6,
            )
