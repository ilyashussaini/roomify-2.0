from io import BytesIO

import cv2
import numpy as np
from PIL import Image, ImageOps

MAX_PIXELS = 8_000_000
MAX_SIDE = 4096


def normalize_image(data: bytes) -> tuple[bytes, int, int]:
    """Validate the raster and store a metadata-free PNG with white transparency."""
    with Image.open(BytesIO(data)) as source:
        if source.format not in {"PNG", "JPEG"}:
            raise ValueError("Choose a PNG or JPEG image.")
        width, height = source.size
        if min(width, height) < 32 or max(width, height) > MAX_SIDE or width * height > MAX_PIXELS:
            raise ValueError("Use an image between 32 and 4096 px per side and under 8 megapixels.")
        oriented = ImageOps.exif_transpose(source).convert("RGBA")
        background = Image.new("RGBA", oriented.size, "white")
        background.alpha_composite(oriented)
        output = BytesIO()
        background.convert("RGB").save(output, format="PNG")
        return output.getvalue(), *oriented.size


def detect_rooms(png: bytes) -> list[dict]:
    """Find enclosed white components and return normalized bounding boxes."""
    gray = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_GRAYSCALE)
    height, width = gray.shape
    walls = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)[1]
    walls = cv2.morphologyEx(walls, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    _, _, stats, _ = cv2.connectedComponentsWithStats(255 - walls, connectivity=4)
    boxes = []
    for x, y, w, h, area in stats[1:]:
        if x == 0 or y == 0 or x + w == width or y + h == height:
            continue
        if area < max(100, width * height * 0.005) or min(w, h) < 12 or area / (w * h) < 0.55:
            continue
        boxes.append((int(x), int(y), int(w), int(h)))
    boxes.sort(key=lambda box: (box[1], box[0]))
    return [
        dict(id=f"detected-{index}", name=f"Room {index}", x=x / width, y=y / height,
             width=w / width, height=h / height)
        for index, (x, y, w, h) in enumerate(boxes[:100], 1)
    ]
