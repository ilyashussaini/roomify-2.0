"""Frozen detector from the Milestone 2 commit 6091b97."""
import cv2
import numpy as np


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
