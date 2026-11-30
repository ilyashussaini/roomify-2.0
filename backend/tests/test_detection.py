from io import BytesIO

import numpy as np
import pytest
from PIL import Image, ImageDraw

from benchmarks.challenge import challenge_cases, real_cases
from benchmarks.dataset import LAYOUTS, render
from benchmarks.evaluate import match
from roomify.vision import detect_rooms, near_duplicate, wall_mask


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


def score_case(case):
    with Image.open(BytesIO(case.png)) as image:
        w, h = image.size
    boxes = [(r["x"] * w, r["y"] * h, (r["x"] + r["width"]) * w,
              (r["y"] + r["height"]) * h) for r in detect_rooms(case.png)]
    return match(boxes, case.boxes, 0.50)


@pytest.mark.parametrize("layout", LAYOUTS, ids=lambda layout: layout.name)
def test_wide_openings_preserve_individual_interiors(layout):
    case = render(layout, "stress", 7, 45, 1, seed=211)
    assert score_case(case)[:3] == (len(case.boxes), 0, 0)


@pytest.mark.parametrize("case", challenge_cases(), ids=lambda case: case.name)
def test_furnished_layouts_keep_only_labeled_interiors(case):
    assert score_case(case)[:3] == (len(case.boxes), 0, 0)


def test_floor_surrounding_isolated_heavy_furniture():
    image = Image.new("L", (400, 300), 255)
    draw = ImageDraw.Draw(image)
    draw.rectangle((25, 25, 375, 275), outline=0, width=4)
    # The bed is as bold as the walls. Stroke weight alone cannot eliminate it.
    draw.rectangle((125, 114, 225, 192), outline=0, width=4)
    stream = BytesIO()
    image.save(stream, format="PNG")
    rooms = detect_rooms(stream.getvalue())
    assert len(rooms) == 1
    assert rooms[0]["width"] > 0.8


def test_duplicate_filter_tolerates_legitimate_box_overlap():
    assert near_duplicate((10, 10, 100, 80), (11, 10, 99, 80))
    assert not near_duplicate((10, 10, 100, 80), (45, 35, 65, 55))


def test_archival_plans_meet_precision_and_recall_regression_floors():
    tp = fp = fn = 0
    for case in real_cases():
        matched, extra, missed, _ = score_case(case)
        tp += matched
        fp += extra
        fn += missed
    # At least 2/3 recall and 3/4 precision on these fixed annotations.
    assert 3 * tp >= 2 * (tp + fn) > 0
    assert tp >= 3 * fp
