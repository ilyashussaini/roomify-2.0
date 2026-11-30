"""Export repeatable reference plans and reviewer inputs. Runs entirely offline."""
import argparse
from hashlib import sha256
import json
from pathlib import Path

from roomify.vision import detect_rooms, normalize_image
from .challenge import challenge_cases, real_cases
from .dataset import cases

# Labels follow the ground-truth box order in the existing independently drawn benchmarks.
PLANS = {
    "furnished-flat": ("Living room", "Bedroom", "Kitchen"),
    "workshop-return": ("Studio", "Workshop"),
    "angled-studio-medium": ("Studio", "Office", "Storage"),
    "marple-ground": ("Pantry", "Scullery", "Kitchen", "Dining room", "Vestibule", "Hall"),
}


def export(directory):
    for case in (*challenge_cases(), *cases(), *real_cases()):
        if case.name not in PLANS:
            continue
        png, w, h = normalize_image(case.png)
        folder = directory / case.name
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "plan.png").write_bytes(png)
        rooms = [
            dict(id=f"review-{i}", name=name, x=x/w, y=y/h, width=(r-x)/w, height=(b-y)/h)
            for i, (name, (x, y, r, b)) in enumerate(zip(PLANS[case.name], case.boxes, strict=True), 1)
        ]
        (folder / "reviewed-rooms.json").write_text(json.dumps(rooms, indent=2) + "\n")
        print(f"{case.name}: {w}x{h}, {len(rooms)} reference regions, "
              f"{len(detect_rooms(png))} detected, sha256 {sha256(png).hexdigest()}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    export(parser.parse_args().directory)
