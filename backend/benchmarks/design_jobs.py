"""Time sequential local mock jobs on a running, disposable Roomify deployment."""
import argparse
from collections import defaultdict
from math import ceil
from statistics import median
from time import monotonic, sleep

import httpx

from .dataset import LAYOUTS, render


def benchmark(base_url, count):
    samples = defaultdict(list)
    plan = render(LAYOUTS[2], "hard", 11, 25, 2, 722)
    with httpx.Client(base_url=base_url.rstrip("/") + "/api/", timeout=10) as client:
        project = client.post("projects", data={"name": "Mock job benchmark"},
                              files={"image": ("gallery.png", plan.png, "image/png")}).raise_for_status().json()
        path = f"projects/{project['id']}"
        deadline = monotonic() + 60
        while client.get(path).raise_for_status().json()["status"] == "queued":
            if monotonic() >= deadline:
                raise RuntimeError("Room detection did not finish")
            sleep(0.05)
        styles = ("Modern", "Scandinavian", "Minimalist", "Industrial")
        for index in range(count + 1):  # Exclude one warm-up job from all summaries.
            start = monotonic()
            job = client.post(path + "/designs", json={"provider": "mock", "style": styles[index % 4],
                              "lighting": "Warm evening", "floor_finish": "Natural oak"}).raise_for_status().json()
            submitted = monotonic()
            while monotonic() - start < 60:
                before_get = monotonic()
                history = client.get(path + "/designs").raise_for_status().json()
                observed = monotonic()
                if index:
                    samples["GET history"].append((observed - before_get) * 1000)
                result = next(d for d in history["designs"] if d["id"] == job["id"])
                if result["status"] == "failed":
                    raise RuntimeError(result["error"])
                if result["status"] == "ready":
                    break
                sleep(0.05)
            else:
                raise RuntimeError("Worker did not complete the mock job")
            before_get = monotonic()
            image = client.get(path + f"/designs/{job['id']}/image").raise_for_status()
            downloaded = monotonic()
            if not image.content.startswith(b"\x89PNG"):
                raise ValueError("Expected a saved PNG")
            if index:
                samples["POST design"].append((submitted - start) * 1000)
                samples["enqueue to observed ready"].append((observed - start) * 1000)
                samples["worker render"].append(result["render_ms"])
                samples["GET PNG"].append((downloaded - before_get) * 1000)
    for name, values in samples.items():
        p95 = sorted(values)[ceil(0.95 * len(values)) - 1]
        print(f"{name:26} n={len(values):4}  p50={median(values):8.2f} ms  p95={p95:8.2f} ms")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", required=True, help="Disposable deployment, e.g. http://localhost:8080")
    parser.add_argument("--jobs", type=int, default=24)
    args = parser.parse_args()
    if args.jobs < 1:
        parser.error("--jobs must be positive")
    benchmark(args.base_url, args.jobs)
