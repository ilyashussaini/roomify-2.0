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


def wall_mask(gray: np.ndarray) -> np.ndarray:
    """Keep structural strokes and repair short breaks along their own axis."""
    short = min(gray.shape)
    ink = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)[1]
    support = max(9, round(short * 0.055) | 1)
    bridge = max(5, round(short * 0.085) | 1)
    # Isolate long strokes before closing. Closing the whole raster can turn
    # lettering into walls and can seal narrow corridors across their width.
    axes = np.zeros_like(ink)
    repaired = np.zeros_like(ink)
    for horizontal in (True, False):
        line = np.ones((1, support), np.uint8)
        gap = np.ones((1, bridge), np.uint8)
        if not horizontal:
            line, gap = line.T, gap.T
        strokes = cv2.morphologyEx(ink, cv2.MORPH_OPEN, line, borderType=cv2.BORDER_REPLICATE)
        axes |= strokes
        repaired |= cv2.morphologyEx(strokes, cv2.MORPH_CLOSE, gap, borderType=cv2.BORDER_REPLICATE)
    # Restore original corners, curves and angled edges connected to a long
    # stroke. Detached short lettering and scan speckles have no such support.
    count, components = cv2.connectedComponents(ink, connectivity=8)
    structural = np.zeros(count, dtype=np.uint8)
    structural[components[axes != 0]] = 255
    return repaired | structural[components]


def detect_rooms(png: bytes) -> list[dict]:
    """Find enclosed interiors and return editable normalized bounding boxes."""
    gray = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_GRAYSCALE)
    height, width = gray.shape
    walls = wall_mask(gray)
    _, _, stats, _ = cv2.connectedComponentsWithStats(255 - walls, connectivity=4)
    boxes = []
    for x, y, w, h, area in stats[1:]:
        if x == 0 or y == 0 or x + w == width or y + h == height:
            continue
        if area < max(80, width * height * 0.0025) or min(w, h) < max(6, min(gray.shape) * 0.018):
            continue
        if area / (w * h) < 0.30:
            continue
        boxes.append((int(x), int(y), int(w), int(h)))
    boxes.sort(key=lambda box: (box[1], box[0]))
    return [
        dict(id=f"detected-{index}", name=f"Room {index}", x=x / width, y=y / height,
             width=w / width, height=h / height)
        for index, (x, y, w, h) in enumerate(boxes[:100], 1)
    ]
