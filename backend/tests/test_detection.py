from io import BytesIO

import numpy as np
import pytest
from PIL import Image, ImageDraw

from benchmarks.dataset import LAYOUTS, render
from benchmarks.evaluate import match
from roomify.vision import detect_rooms, wall_mask


@pytest.mark.parametrize("layout", LAYOUTS, ids=lambda layout: layout.name)
def test_rooms_with_doors_and_labels_across_scales(layout):
    for scale, thickness in ((1, 3), (2, 11)):
        case = render(layout, "hard", thickness, 21, scale, seed=101)
        w, h = 512 * scale, 352 * scale
        rooms = detect_rooms(case.png)
        boxes = [(r["x"] * w, r["y"] * h, (r["x"] + r["width"]) * w,
                  (r["y"] + r["height"]) * h) for r in rooms]
        tp, fp, fn, _ = match(boxes, case.boxes, 0.95)
        assert (tp, fp, fn) == (len(layout.rooms), 0, 0)
        assert len({r["id"] for r in rooms}) == len(rooms)


def test_letters_and_isolated_ink_do_not_form_walls():
    image = Image.new("L", (256, 256), 255)
    draw = ImageDraw.Draw(image)
    draw.text((80, 110), "ROOM 08", fill=0)
    draw.rectangle((10, 10, 16, 16), outline=0)
    assert not wall_mask(np.asarray(image)).any()


@pytest.mark.parametrize("color", [0, 255])
def test_uniform_raster_has_no_rooms(color):
    out = BytesIO()
    Image.new("L", (320, 180), color).save(out, "PNG")
    assert detect_rooms(out.getvalue()) == []


def test_match_is_one_to_one_and_threshold_is_inclusive():
    room = (0, 0, 20, 20)
    half = (0, 0, 10, 20)
    assert match([room, half], [room], 0.50) == (1, 1, 0, 1.0)
    assert match([half], [room, room], 0.50) == (1, 0, 1, 0.5)
    assert match([half], [room], 0.51) == (0, 1, 1, 0.0)
