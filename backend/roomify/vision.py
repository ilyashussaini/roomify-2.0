from io import BytesIO

import cv2
import numpy as np
from PIL import Image, ImageOps

MAX_PIXELS = 8_000_000
MAX_SIDE = 4096


def normalize_image(data: bytes, formats=("PNG", "JPEG")) -> tuple[bytes, int, int]:
    """Validate the raster and store a metadata-free PNG with white transparency."""
    with Image.open(BytesIO(data)) as source:
        if source.format not in formats:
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


def _anchored_ink(ink, anchors):
    """Keep eight-connected ink components containing at least one anchor."""
    count, labels = cv2.connectedComponents(ink)
    keep = np.zeros(count, dtype=np.uint8)
    keep[labels[anchors != 0]] = 255
    keep[0] = 0
    return keep[labels]


def _thin_links(ink, structure, support):
    """Restore slender window or partition strokes attached near both ends."""
    thin = ink & ~structure
    count, labels, stats, _ = cv2.connectedComponentsWithStats(thin)
    y, x = np.nonzero(thin & cv2.dilate(structure, np.ones((3, 3), np.uint8)))
    contacts = labels[y, x]
    restore = np.zeros(count, dtype=np.uint8)
    for coordinates, length, breadth in ((x, stats[:, 2], stats[:, 3]),
                                         (y, stats[:, 3], stats[:, 2])):
        low = np.full(count, max(ink.shape), dtype=np.int32)
        high = np.full(count, -1, dtype=np.int32)
        np.minimum.at(low, contacts, coordinates)
        np.maximum.at(high, contacts, coordinates)
        linked = (high - low >= np.maximum(support, 0.75 * length))
        restore[linked & (breadth <= np.maximum(4, 0.30 * length))] = 255
    return restore[labels]


def _close_runs(strokes, kernel):
    # Union with the original mask at the call site. Constant padding avoids
    # inventing a continuation to the image border.
    return cv2.morphologyEx(strokes, cv2.MORPH_CLOSE, kernel,
                            borderType=cv2.BORDER_CONSTANT, borderValue=0)


def _repair_gaps(structure, directions, thick, line, diameter):
    short = min(structure.shape)
    gap = np.ones((1, max(5, round(short * 0.085) | 1)), np.uint8)
    walls = structure.copy()
    for strokes, kernel in zip(directions, (gap, gap.T)):
        walls |= _close_runs(strokes, kernel)

    # Wide repairs require a connected T or cross junction. An isolated open
    # outline has only corners and stays open across a large break.
    junctions = ((cv2.erode(directions[0], line) & directions[1]) |
                 (cv2.erode(directions[1], line.T) & directions[0]))
    network = _anchored_ink(walls, junctions)
    jamb = np.ones((1, max(5, 2 * diameter + 1, round(short * 0.025) | 1)), np.uint8)
    reach = np.ones((1, 2 * gap.size - 1), np.uint8)
    flank = np.ones((1, max(line.size, round(short * 0.070) | 1)), np.uint8)
    wide = np.ones((1, max(5, round(short * 0.16) | 1)), np.uint8)
    for axis, strokes in enumerate(directions):
        # Short jambs can terminate a normal doorway near a corner. A wide
        # doorway needs two longer uninterrupted flanks on the wall network.
        run, closing, search, backing, span = (k.T if axis else k for k in (jamb, gap, reach, flank, wide))
        stubs = cv2.morphologyEx(thick & network, cv2.MORPH_OPEN, run)
        # A crossing wall alone presents its full thickness as a false jamb.
        # Require some projection beyond that transverse stroke.
        stubs &= cv2.dilate(stubs & ~directions[1 - axis], run)
        walls |= _close_runs(stubs | strokes, closing) & cv2.dilate(strokes, search)
        backed = cv2.morphologyEx(strokes & network, cv2.MORPH_OPEN, backing)
        walls |= _close_runs(backed, span)
    return walls


def _wall_evidence(gray: np.ndarray):
    """Return the repaired barriers and the measured structural ink separately."""
    short = min(gray.shape)
    ink = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)[1]
    support = max(9, round(short * 0.055) | 1)
    line = np.ones((1, support), np.uint8)
    axes = [cv2.morphologyEx(ink, cv2.MORPH_OPEN, kernel) for kernel in (line, line.T)]
    long_ink = (axes[0] | axes[1]) != 0
    if not long_ink.any() or long_ink.all():
        uniform = ink if long_ink.all() else np.zeros_like(ink)
        return uniform, uniform

    # Estimate stroke weight on long runs. On bold plans an opening removes
    # lighter furniture and type. Thin-line plans retain their original ink.
    distances = cv2.distanceTransform(ink, cv2.DIST_C, 3)
    weight = int(np.percentile(distances[long_ink], 75))
    # Area resizing can give equal-width walls two or three ink pixels
    # depending on alignment. Rounding weight 2 up to 3 erases the narrower
    # run from measured evidence, even when it still encloses a room.
    diameter = min(weight, max(3, round(short * 0.012) | 1))
    kernel = np.ones((diameter, diameter), np.uint8)
    core = cv2.erode(ink, kernel)
    # Reflect the erosion anchor for dilation so an even kernel opens the
    # original ink in place. OpenCV centers both operations at diameter // 2.
    opposite = (diameter - 1) // 2
    thick = cv2.dilate(core, kernel, anchor=(opposite, opposite))
    directions = []
    for axis, kernel in zip(axes, (line, line.T)):
        anchors = cv2.morphologyEx(thick, cv2.MORPH_OPEN, kernel)
        directions.append(_anchored_ink(axis, anchors))
    supported = directions[0] | directions[1]
    measured = _anchored_ink(thick, supported)
    structure = measured | supported
    structure |= _thin_links(ink, structure, support)
    return _repair_gaps(structure, directions, thick, line, diameter), measured


def wall_mask(gray: np.ndarray) -> np.ndarray:
    return _wall_evidence(gray)[0]


def _supported_regions(labels, walls, measured, count):
    """Require physical wall ink along some boundary facing each direction."""
    supported = np.ones(count, dtype=bool)
    for axis in (0, 1):
        adjacent = labels if axis == 0 else labels.T
        barrier = walls if axis == 0 else walls.T
        physical = measured if axis == 0 else measured.T
        for floor, edge, ink in ((adjacent[1:], barrier[:-1], physical[:-1]),
                                 (adjacent[:-1], barrier[1:], physical[1:])):
            boundary = (floor != 0) & (edge != 0)
            total = np.bincount(floor[boundary], minlength=count)
            backed = np.bincount(floor[boundary & (ink != 0)], minlength=count)
            supported &= (total > 0) & (backed >= total * 0.10)
    return supported


def surrounding_region(labels, box, offset):
    """Look past a closed symbol's outline for the same floor on all four sides."""
    x, y, w, h = box
    left, top = max(0, x - offset), max(0, y - offset)
    right = min(labels.shape[1] - 1, x + w - 1 + offset)
    bottom = min(labels.shape[0] - 1, y + h - 1 + offset)
    sides = (labels[top, x:x+w], labels[bottom, x:x+w],
             labels[y:y+h, left], labels[y:y+h, right])
    # A strict majority on every side distinguishes an island from a room
    # beside an L-shaped neighbor, even when their bounding boxes nest.
    owner = int(np.median(sides[0]))
    if owner and all(np.count_nonzero(side == owner) > len(side) / 2 for side in sides):
        return owner
    return None


def near_duplicate(a, b):
    x, y, w, h = a
    bx, by, bw, bh = b
    intersection = max(0, min(x+w, bx+bw) - max(x, bx)) * max(0, min(y+h, by+bh) - max(y, by))
    return intersection > 0.88 * (w*h + bw*bh - intersection)


def detect_rooms(png: bytes) -> list[dict]:
    """Return editable boxes for enclosed regions with plausible room geometry."""
    gray = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_GRAYSCALE)
    # Limit the label/distance images used by the worker on large uploads.
    if gray.size > 2_000_000:
        scale = (2_000_000 / gray.size) ** 0.5
        gray = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    height, width = gray.shape
    short = min(gray.shape)
    walls, measured = _wall_evidence(gray)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(255 - walls, connectivity=4)
    supported = _supported_regions(labels, walls, measured, count)
    candidates = {}
    for region, row in enumerate(stats[1:], 1):
        if not supported[region]:
            continue
        x, y, w, h, area = map(int, row)
        if x == 0 or y == 0 or x + w == width or y + h == height:
            continue
        if area < max(80, width * height * 0.0025) or min(w, h) < max(6, short * 0.023):
            continue
        if area < 0.25 * w * h or max(w, h) > 18 * min(w, h):
            continue
        candidates[region] = ((x, y, w, h), area)

    boxes = []
    for box, _ in sorted(candidates.values(), key=lambda item: -item[1]):
        if surrounding_region(labels, box, max(3, round(short * 0.022))) in candidates:
            continue
        if any(near_duplicate(box, other) for other in boxes):
            continue
        boxes.append(box)
        if len(boxes) == 100:
            break
    boxes.sort(key=lambda box: (box[1], box[0]))
    return [
        dict(id=f"detected-{index}", name=f"Room {index}", x=x / width, y=y / height,
             width=w / width, height=h / height)
        for index, (x, y, w, h) in enumerate(boxes, 1)
    ]
