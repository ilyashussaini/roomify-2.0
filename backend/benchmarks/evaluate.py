"""Run from backend: python -m benchmarks.evaluate [--export DIRECTORY]."""
import argparse
from collections import defaultdict
from io import BytesIO
from itertools import chain
import json
from pathlib import Path

from PIL import Image

from roomify.vision import detect_rooms
from .baseline import detect_rooms as baseline
from .dataset import cases
from .challenge import challenge_cases, real_cases
from .milestone3 import detect_rooms as milestone3


def iou(a, b):
    overlap = max(0, min(a[2], b[2]) - max(a[0], b[0])) * max(0, min(a[3], b[3]) - max(a[1], b[1]))
    union = (a[2]-a[0]) * (a[3]-a[1]) + (b[2]-b[0]) * (b[3]-b[1]) - overlap
    return overlap / union if union else 0.0


def match(predictions, labels, threshold):
    pairs = sorted((-iou(a, b), i, j) for i, a in enumerate(predictions) for j, b in enumerate(labels))
    used_p, used_l, total = set(), set(), 0.0
    for negative_score, i, j in pairs:
        score = -negative_score
        if score < threshold:
            break
        if i not in used_p and j not in used_l:
            used_p.add(i)
            used_l.add(j)
            total += score
    tp = len(used_p)
    return tp, len(predictions) - tp, len(labels) - tp, total


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--export", type=Path)
    parser.add_argument("--threshold", type=float, default=0.5)
    args = parser.parse_args()
    if not 0 < args.threshold <= 1:
        parser.error("threshold must be in (0, 1]")
    if args.export:
        args.export.mkdir(parents=True, exist_ok=True)
    totals = defaultdict(lambda: [0, 0, 0, 0.0])
    for case in chain(cases(), challenge_cases(), real_cases()):
        with Image.open(BytesIO(case.png)) as image:
            w, h = image.size
        if args.export:
            (args.export / (case.name + ".png")).write_bytes(case.png)
            (args.export / (case.name + ".json")).write_text(json.dumps(
                {"level": case.level, "size": [w, h], "boxes_xyxy": case.boxes}, indent=2))
        for name, detector in (("original", baseline), ("M3", milestone3), ("M4", detect_rooms)):
            predictions = [(r["x"] * w, r["y"] * h, (r["x"] + r["width"]) * w,
                            (r["y"] + r["height"]) * h) for r in detector(case.png)]
            counts = match(predictions, case.boxes, args.threshold)
            source = "real" if case.level.startswith("real-") else "synthetic"
            for level in (case.level, source):
                key = (level, name)
                totals[key] = [a + b for a, b in zip(totals[key], counts)]
    print(f"IoU threshold = {args.threshold:g}")
    print("split        detector   TP  FP  FN  precision recall     F1 mean_IoU")
    for (level, name), (tp, fp, fn, total) in sorted(totals.items()):
        print(f"{level:12} {name:8} {tp:4} {fp:3} {fn:3} {tp/max(1,tp+fp):10.4f} "
              f"{tp/max(1,tp+fn):6.4f} {2*tp/max(1,2*tp+fp+fn):6.4f} {total/max(1,tp):8.4f}")


if __name__ == "__main__":
    main()
