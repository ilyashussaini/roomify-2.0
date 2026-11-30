"""Floor-plan reference rendering and durable worker claims."""
import asyncio
import base64
from io import BytesIO
import json
import os
import time
from typing import Literal

import cv2
import httpx
import numpy as np
from PIL import Image, ImageEnhance
from sqlalchemy import or_, select

from .storage import Design, DesignRun, Project

# RGB floor, wall face and wall cap.
STYLES = {
    "Modern": ("#c4ced4", "#52616d", "#edf2f4"),
    "Scandinavian": ("#dac3a3", "#847360", "#fff9ee"),
    "Minimalist": ("#dedbd4", "#8c8881", "#faf9f5"),
    "Industrial": ("#af9384", "#514d4d", "#c6bcb4"),
}

Lighting = Literal["Daylight", "Warm evening", "Overcast"]
FloorFinish = Literal["Style palette", "Natural oak", "Limestone"]
STYLE_BRIEFS = {
    "Modern": "Low-profile upholstered seating, walnut joinery, clean silhouettes and brushed metal accents.",
    "Scandinavian": "Pale birch, woven wool, soft ivory upholstery and practical, human-scale furnishings.",
    "Minimalist": "Restrained tonal plaster, concealed storage and a few precisely placed furniture pieces.",
    "Industrial": "Blackened steel, worn leather, brick and concrete finishes with visible material texture.",
}
FLOORS = {"Natural oak": "#cea674", "Limestone": "#cbc6b6"}
MAX_RESPONSE_BYTES = 16 * 1024 * 1024  # Includes base64 and JSON for one requested frame.
PROVIDER_DEADLINE = 240
STALE_AFTER = 900
MAX_ATTEMPTS = 2


def mock_image(source, style, lighting="Daylight", floor_finish="Style palette"):
    """Project the actual raster onto an oblique plane and extrude dark strokes."""
    floor, face, cap = STYLES[style]
    floor = FLOORS.get(floor_finish, floor)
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
    if lighting == "Warm evening":
        canvas = Image.blend(canvas, Image.new("RGB", size, "#bd814e"), 0.20)
    elif lighting == "Overcast":
        canvas = ImageEnhance.Color(canvas).enhance(0.55)
    out = BytesIO()
    canvas.save(out, "PNG")
    return out.getvalue()


class RenderError(Exception):
    """Message safe to display to the project user."""


class RetryableRenderError(RenderError):
    def __init__(self, message, delay=3):
        super().__init__(message)
        self.delay = delay


def design_prompt(style, lighting, floor_finish):
    return (
        "Use the supplied floor plan as the spatial reference for one realistic furnished 3D "
        "architectural concept. Show the entire footprint in a roof-off, gently oblique overhead "
        "view. Keep the drawing orientation, relative room sizes, circulation paths, partitions, "
        "doorways and windows in their indicated locations. Keep door swings and routes clear. "
        "Use low cutaway walls for visibility. Place appropriately scaled furniture according to "
        "room use. Leave ambiguous areas simple. Show believable materials, contact shadows and "
        "depth. Keep text labels, dimensions and legends out of the rendered scene. "
        f"Style: {style}. {STYLE_BRIEFS[style]} Lighting: {lighting}. "
        + ("Use floors consistent with the style." if floor_finish == "Style palette"
           else f"Use {floor_finish.lower()} flooring in primary living areas.")
    )


def _provider_error(code, headers, body):
    if code == 429:
        try:
            quota = json.loads(body)["error"]["code"] in ("insufficient_quota", "billing_hard_limit_reached")
        except (TypeError, KeyError, ValueError):
            quota = False
        if quota:
            return RenderError("Provider quota is exhausted. Check billing before generating again.")
        retry = headers.get("retry-after", "5")
        if retry.isascii() and retry.isdigit() and len(retry) <= 2 and int(retry) <= 60:
            return RetryableRenderError("Provider rate limit reached.", max(1, int(retry)))
        return RenderError("Provider rate limit reached. Wait before generating again.")
    if code in (401, 403, 404):
        return RenderError("Provider access denied or model unavailable. Check the worker key and model access.")
    if code in (400, 413, 422):
        return RenderError("The provider rejected the image or settings. Check the plan and configured model.")
    return RenderError(f"Provider returned HTTP {code}. Review provider usage before generating again.")


async def _request_image(source, fields, key):
    try:
        async with asyncio.timeout(PROVIDER_DEADLINE):
            async with httpx.AsyncClient(timeout=httpx.Timeout(180, connect=10, write=30, pool=10)) as client:
                async with client.stream(
                    "POST", "https://api.openai.com/v1/images/edits",
                    headers={"Authorization": f"Bearer {key}"},
                    files={"image": ("floor-plan.png", source, "image/png")}, data=fields,
                ) as response:
                    body = bytearray()
                    async for chunk in response.aiter_bytes(64 * 1024):
                        if len(body) + len(chunk) > MAX_RESPONSE_BYTES:
                            raise RenderError("Provider response was too large. Check usage before generating again.")
                        body.extend(chunk)
                    if not response.is_success:
                        raise _provider_error(response.status_code, response.headers, body)
    except (httpx.ConnectTimeout, httpx.ConnectError, httpx.PoolTimeout):
        raise RetryableRenderError("Could not establish a connection to the provider.") from None
    except (TimeoutError, httpx.TimeoutException):
        raise RenderError("Provider timed out. The request may have completed. Check usage before generating again.") from None
    except httpx.RequestError:
        raise RenderError("Provider connection interrupted. Check usage before generating again.") from None
    try:
        png = base64.b64decode(json.loads(body)["data"][0]["b64_json"], validate=True)
        with Image.open(BytesIO(png)) as image:
            if image.format != "PNG" or image.width * image.height > 8_294_400:
                raise ValueError("Unexpected image")
            image.load()
        return png
    except (ValueError, KeyError, IndexError, TypeError, OSError, Image.DecompressionBombError):
        raise RenderError("Provider returned an unreadable image. Check usage before generating again.") from None


def generate(source, style, provider, model, lighting="Daylight", floor_finish="Style palette"):
    if provider == "mock":
        return mock_image(source, style, lighting, floor_finish)
    if provider != "openai" or os.getenv("VISUALIZATION_PROVIDER") != "openai":
        raise RenderError("Live generation is disabled on this worker.")
    key = os.environ.get("OPENAI_API_KEY")
    if not key:
        raise RenderError("Set OPENAI_API_KEY on the worker and submit a new design.")
    with Image.open(BytesIO(source)) as plan:
        ratio = plan.width / plan.height
    size = "1024x1024"
    if ratio >= 1.25:
        size = "1536x1024"
    elif ratio <= 0.8:
        size = "1024x1536"
    fields = {"model": model, "size": size, "n": "1", "output_format": "png",
              "prompt": design_prompt(style, lighting, floor_finish)}
    return asyncio.run(_request_image(source, fields, key))


def process_design(sessions):
    now = int(time.time())
    with sessions.begin() as session:
        queued = (Design.status == "queued") & or_(DesignRun.retry_at.is_(None), DesignRun.retry_at <= now)
        stale = (Design.status == "running") & (Design.started_at < now - STALE_AFTER)
        job = session.scalars(select(Design).outerjoin(DesignRun).where(queued | stale)
                              .order_by(Design.created_at, Design.id).limit(1)
                              .with_for_update(of=Design, skip_locked=True)).first()
        if not job:
            return False
        if job.run is None:
            job.run = DesignRun(lighting="Daylight", floor_finish="Style palette",
                                attempts=int(job.status == "running"))
        run = job.run
        if job.status == "running" and (job.provider != "mock" or run.attempts >= MAX_ATTEMPTS):
            job.status = "failed"
            job.error = ("Worker interrupted. Review provider usage before resubmitting." if job.provider == "openai"
                         else "Local rendering was interrupted twice. Generate a new preview.")
            run.finished_at = now
            return True
        job.status, job.started_at, job.error = "running", now, None
        run.attempts += 1
        run.retry_at = run.render_ms = None
        job_id, attempt = job.id, run.attempts
        args = (session.get(Project, job.project_id).image, job.style, job.provider,
                job.model, run.lighting, run.floor_finish)

    started = time.perf_counter()
    image, error, retry_at = None, None, None
    try:
        image = generate(*args)
    except RetryableRenderError as exc:
        error = str(exc)
        if attempt < MAX_ATTEMPTS:
            retry_at = int(time.time()) + exc.delay
        else:
            error += " Retry limit reached. Try generating again later."
    except RenderError as exc:
        error = str(exc)
    except Exception:
        error = "Unable to render the supplied plan."

    elapsed_ms = round((time.perf_counter() - started) * 1000)
    with sessions.begin() as session:
        job = session.get(Design, job_id, with_for_update=True)
        # A stale worker must never overwrite a newer attempt or terminal state.
        if job.status == "running" and job.run.attempts == attempt:
            job.image, job.error = image, error
            job.run.retry_at = retry_at
            job.run.render_ms = elapsed_ms
            if retry_at is None:
                job.status = "failed" if error else "ready"
                job.run.finished_at = int(time.time())
            else:
                job.status = "queued"
    return True
