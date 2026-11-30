"""Hand-drafted wall runs and interior labels, independent of the polygon generator."""
from io import BytesIO
import json
from pathlib import Path

from PIL import Image, ImageDraw

from .dataset import Case


def drawing(name, walls, furniture, labels, boxes, swings=()):
    plan = Image.new("L", (600, 400), 250)
    pen = ImageDraw.Draw(plan)
    for points, thickness in walls:
        pen.line(points, fill=20, width=thickness)
    for bounds, start, end in swings:
        pen.arc(bounds, start, end, fill=125, width=1)
    for bounds in furniture:
        pen.rectangle(bounds, outline=40, width=2)
    for position, title in labels:
        pen.text(position, title, fill=30)
    stream = BytesIO()
    plan.save(stream, format="PNG")
    return Case(name, "challenge", stream.getvalue(), boxes)


def challenge_cases():
    # An outer window, a swinging door and wall-mounted counters. The small
    # closed rectangles are furnishings. Only the three spaces are labeled.
    yield drawing("furnished-flat", [
        ([(140, 40), (34, 40), (34, 355), (562, 355), (562, 40), (205, 40)], 9),
        ([(140, 38), (205, 38)], 1), ([(140, 42), (205, 42)], 1),
        ([(256, 40), (256, 157)], 6), ([(256, 211), (256, 355)], 6),
        ([(256, 157), (298, 185)], 2),
        ([(256, 210), (374, 210)], 5), ([(425, 210), (562, 210)], 5)
    ], [(57, 67, 124, 137), (54, 230, 198, 300), (284, 70, 363, 129),
        (480, 214, 557, 244), (496, 245, 557, 296)],
        [((156, 79), "LOUNGE"), ((365, 110), "BED 1"), ((325, 287), "KITCHEN")],
        [(39, 45, 254, 351), (260, 45, 558, 208), (260, 213, 558, 351)],
        swings=[((206, 107, 306, 207), 34, 90)])

    # The studio wraps around the workshop. Their editable boxes legitimately
    # overlap, despite their floor areas being disjoint.
    yield drawing("workshop-return", [
        ([(45, 38), (555, 38), (555, 360), (45, 360), (45, 38)], 6),
        ([(230, 360), (230, 152), (340, 152)], 5),
        ([(392, 152), (555, 152)], 5), ([(340, 152), (340, 196)], 2)
    ], [(65, 70, 130, 137), (75, 255, 168, 320), (304, 241, 431, 305)],
        [((70, 182), "STUDIO"), ((371, 207), "WORKSHOP")],
        [(49, 42, 553, 358), (233, 155, 553, 358)],
        swings=[((296, 108, 384, 196), 0, 90)])

    # A deep open counter projects from one wall. There is no aligned
    # partition opposite its tip. The end room uses a thin interior wall.
    yield drawing("open-counter", [
        ([(36, 46), (569, 46), (569, 350), (36, 350), (36, 46)], 8),
        ([(394, 46), (394, 178)], 3), ([(394, 218), (394, 350)], 3),
        ([(36, 205), (190, 205)], 5), ([(190, 205), (190, 258)], 5)
    ], [(60, 75, 118, 137), (201, 79, 277, 139), (423, 231, 520, 293)],
        [((113, 166), "CAFE"), ((456, 98), "OFFICE")],
        [(41, 51, 393, 347), (396, 51, 566, 347)])


def real_cases():
    root = Path(__file__).with_name("real")
    for name, rooms in json.loads((root / "rooms.json").read_text()).items():
        level = "real-holdout" if name == "fenton-ground" else "real-dev"
        yield Case(name, level, (root / f"{name}.png").read_bytes(), list(rooms.values()))
