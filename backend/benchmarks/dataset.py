"""Procedural dataset v1. All coordinates describe original wall centerlines."""
from dataclasses import dataclass
from io import BytesIO

import cv2
import numpy as np
from PIL import Image, ImageDraw


def rect(x1, y1, x2, y2):
    return ((x1, y1), (x2, y1), (x2, y2), (x1, y2))


@dataclass(frozen=True)
class Layout:
    name: str
    rooms: tuple
    # Door centers and the axis along which the supporting wall runs.
    doors: tuple


LAYOUTS = (
    Layout("duplex", (rect(30, 30, 245, 318), rect(245, 30, 480, 318)),
           ((245, 125, "v"), (120, 318, "h"))),
    Layout("offset-wing", (rect(42, 40, 234, 305), rect(234, 40, 468, 147),
                           rect(234, 147, 414, 305)),
           ((234, 105, "v"), (338, 147, "h"))),
    Layout("gallery", (rect(30, 40, 180, 172), rect(180, 40, 320, 172),
                       rect(320, 40, 475, 172), rect(30, 172, 475, 212),
                       rect(30, 212, 272, 316), rect(272, 212, 475, 316)),
           ((110, 172, "h"), (250, 172, "h"), (394, 172, "h"), (140, 212, "h"), (360, 212, "h"))),
    Layout("alcove", (((40, 38), (470, 38), (470, 120), (165, 120), (165, 310), (40, 310)),
                      rect(165, 120, 305, 310), rect(305, 120, 470, 310)),
           ((102, 38, "h"), (165, 204, "v"), (305, 207, "v"))),
    Layout("angled-studio", (((48, 85), (116, 32), (285, 32), (285, 210), (48, 210)),
                             rect(285, 32, 469, 210), rect(48, 210, 469, 311)),
           ((285, 114, "v"), (192, 210, "h"))),
)


@dataclass
class Case:
    name: str
    level: str
    png: bytes
    # Half-open pixel boxes in the exported raster.
    boxes: list


def render(layout, level, thickness, opening, scale, seed):
    size = (512, 352)
    ideal = Image.new("L", size, 255)
    draw = ImageDraw.Draw(ideal)
    for points in layout.rooms:
        draw.line([*points, points[0]], fill=0, width=thickness, joint="curve")
    closed = np.asarray(ideal)
    boxes = []
    for points in layout.rooms:
        interior = Image.new("L", size)
        ImageDraw.Draw(interior).polygon(points, fill=255)
        y, x = np.nonzero((np.asarray(interior) != 0) & (closed == 255))
        boxes.append(tuple(int(v) * scale for v in (x.min(), y.min(), x.max()+1, y.max()+1)))
    image = ideal.copy()
    draw = ImageDraw.Draw(image)
    if opening:
        for x, y, axis in layout.doors:
            dx, dy = (opening//2, thickness) if axis == "h" else (thickness, opening//2)
            draw.rectangle((x-dx, y-dy, x+dx, y+dy), fill=255)
        for i, (x, y, _, _) in enumerate(boxes, 1):
            # In the angled room place lettering below the clipped corner.
            offset = 58 if layout.name == "angled-studio" and i == 1 else 10
            draw.text((x//scale + offset, y//scale + 8), f"ROOM {i:02}", fill=45)
    raster = np.asarray(image)
    if level in ("hard", "stress"):
        rng = np.random.default_rng(seed)
        paper = np.linspace(215, 255, size[0])
        raster = np.clip(raster * (paper / 255) + rng.normal(0, 5, raster.shape), 0, 255).astype(np.uint8)
    if scale != 1:
        raster = cv2.resize(raster, None, fx=scale, fy=scale, interpolation=cv2.INTER_NEAREST)
    stream = BytesIO()
    Image.fromarray(raster).save(stream, format="PNG")
    return Case(layout.name + "-" + level, level, stream.getvalue(), boxes)


def cases():
    for index, layout in enumerate(LAYOUTS):
        for level, thickness, opening, scale in (
            ("easy", 3, 0, 1), ("medium", 5, 17, 1), ("hard", 11, 25, 2), ("stress", 7, 45, 1)
        ):
            yield render(layout, level, thickness, opening, scale, 720 + index)
