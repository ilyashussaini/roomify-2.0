"""Floor-plan reference rendering and durable worker claims."""
import base64
from io import BytesIO
import os
import time

import cv2
import httpx
import numpy as np
from PIL import Image
from sqlalchemy import select, update

from .storage import Design, Project

# RGB floor, wall face and wall cap.
STYLES = {
    "Modern": ("#c4ced4", "#52616d", "#edf2f4"),
    "Scandinavian": ("#dac3a3", "#847360", "#fff9ee"),
    "Minimalist": ("#dedbd4", "#8c8881", "#faf9f5"),
    "Industrial": ("#af9384", "#514d4d", "#c6bcb4"),
}


def mock_image(source, style):
    """Project the actual raster onto an oblique plane and extrude dark strokes."""
    floor, face, cap = STYLES[style]
    with Image.open(BytesIO(source)) as original:
        gray = original.convert("L")
        gray.thumbnail((640, 640))
    w, h = gray.size
    transform = np.float32([[0.85, -0.65, 40 + h * 0.65], [0.38, 0.50, 48]])
    size = (int(80 + 0.85*w + 0.65*h), int(85 + 0.38*w + 0.50*h))
    def warp(mask):
        return Image.fromarray(cv2.warpAffine(mask, transform, size))

    canvas = Image.new("RGB", size, "#eef0eb")
    canvas.paste(floor, mask=warp(np.full((h, w), 255, np.uint8)))
    walls = warp(np.where(np.asarray(gray) < 145, 255, 0).astype(np.uint8))
    for depth in range(19):
        canvas.paste(face if depth < 18 else cap, (0, -depth), walls)
    out = BytesIO()
    canvas.save(out, "PNG")
    return out.getvalue()


class RenderError(Exception):
    """Message safe to display to the project user."""


def generate(source, style, provider, model):
    if provider == "mock":
        return mock_image(source, style)
    key = os.environ.get("OPENAI_API_KEY")
    if not key:
        raise RenderError("Set OPENAI_API_KEY on the worker and submit a new design.")
    try:
        response = httpx.post(
            "https://api.openai.com/v1/images/edits",
            headers={"Authorization": f"Bearer {key}"},
            files={"image": ("floor-plan.png", source, "image/png")},
            data={"model": model, "size": "1024x1024", "n": "1", "output_format": "png",
                  "prompt": f"Create a {style} furnished isometric architectural cutaway from this floor plan. "
                            "Follow its footprint and room arrangement. Show materials, low walls and soft shadows."},
            timeout=180,
        )
        response.raise_for_status()
        png = base64.b64decode(response.json()["data"][0]["b64_json"], validate=True)
        with Image.open(BytesIO(png)) as image:
            if image.format != "PNG":
                raise ValueError("Unexpected format")
            image.verify()
        return png
    except httpx.HTTPStatusError as exc:
        raise RenderError(f"Provider returned HTTP {exc.response.status_code}. Check model access, billing and quota.") from None
    except httpx.RequestError:
        raise RenderError("Provider request timed out or could not connect. Check the provider before resubmitting.") from None
    except (ValueError, KeyError, IndexError, TypeError, OSError):
        raise RenderError("Provider returned an unreadable image.") from None


def process_design(sessions):
    now = int(time.time())
    with sessions.begin() as session:
        session.execute(update(Design).where(Design.status == "running", Design.started_at < now - 900)
                        .values(status="failed", error="Worker interrupted. Review provider usage before resubmitting."))
        job = session.scalars(select(Design).where(Design.status == "queued")
                              .order_by(Design.created_at, Design.id).limit(1)
                              .with_for_update(skip_locked=True)).first()
        if not job:
            return False
        job.status, job.started_at = "running", now
        job_id = job.id
        source = session.get(Project, job.project_id).image
        args = source, job.style, job.provider, job.model
    try:
        result = dict(status="ready", image=generate(*args))
    except RenderError as exc:
        result = dict(status="failed", error=str(exc))
    except Exception:
        result = dict(status="failed", error="Unable to render the supplied plan.")
    with sessions.begin() as session:
        session.execute(update(Design).where(Design.id == job_id, Design.status == "running").values(**result))
    return True
