from contextlib import asynccontextmanager
from io import BytesIO
import os
import time
from typing import Annotated, Literal, get_args
from uuid import uuid4

from fastapi import FastAPI, File, Form, Header, HTTPException, Query, Request, Response, UploadFile
from fastapi.concurrency import run_in_threadpool
from PIL import Image
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select, update

from .storage import Base, Design, DesignBrief, DesignRun, Project, PuterTicket, Session, engine
from .brief import DEFAULT_IMAGE_MODEL, design_prompt
from . import puter
from .render import FloorFinish, Lighting, STALE_AFTER, STYLES
from .vision import normalize_image

MAX_UPLOAD = 10 * 1024 * 1024


@asynccontextmanager
async def lifespan(app: FastAPI):
    await run_in_threadpool(Base.metadata.create_all, engine)
    yield


app = FastAPI(title="Roomify API", lifespan=lifespan)


class Room(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=80)
    x: float = Field(ge=0, lt=1)
    y: float = Field(ge=0, lt=1)
    width: float = Field(gt=0, le=1)
    height: float = Field(gt=0, le=1)

    @model_validator(mode="after")
    def inside_image(self):
        if self.x + self.width > 1.000000001 or self.y + self.height > 1.000000001:
            raise ValueError("Room boundaries must stay inside the image.")
        return self


class RoomEdit(BaseModel):
    rooms: list[Room] = Field(max_length=100)
    revision: int = Field(ge=0)

    @model_validator(mode="after")
    def unique_ids(self):
        if len({room.id for room in self.rooms}) != len(self.rooms):
            raise ValueError("Room IDs must be unique.")
        return self


def project_data(project: Project) -> dict:
    return {field: getattr(project, field) for field in
            ("id", "name", "width", "height", "status", "rooms", "revision")}


def require_project(session, project_id: str) -> Project:
    project = session.get(Project, project_id)
    if project is None:
        raise HTTPException(404, "Project not found.")
    return project


@app.get("/api/health")
def health():
    with Session() as session:
        session.execute(select(1))
    return {"status": "ok"}


@app.get("/api/projects")
def list_projects():
    with Session() as session:
        rows = session.execute(select(Project.id, Project.name, Project.status, Project.width, Project.height).order_by(Project.name, Project.id))
        return [dict(row) for row in rows.mappings()]


@app.post("/api/projects", status_code=201)
def create_project(
    name: str = Form(min_length=1, max_length=100),
    image: UploadFile = File(),
):
    name = name.strip()
    if not name:
        raise HTTPException(422, "Enter a project name.")
    data = image.file.read(MAX_UPLOAD + 1)
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, "Images must be 10 MB or smaller.")
    try:
        png, width, height = normalize_image(data)
    except (OSError, ValueError, Image.DecompressionBombError) as error:
        raise HTTPException(422, "Use a readable PNG or JPEG within the supported dimensions.") from error
    with Session.begin() as session:
        project = Project(id=str(uuid4()), name=name, image=png, width=width, height=height)
        session.add(project)
        session.flush()
        return project_data(project)


@app.get("/api/projects/{project_id}")
def get_project(project_id: str):
    with Session() as session:
        return project_data(require_project(session, project_id))


def image_response(png: bytes, thumbnail: bool):
    if thumbnail:
        with Image.open(BytesIO(png)) as image:
            image.thumbnail((560, 360), Image.Resampling.LANCZOS)
            out = BytesIO()
            image.convert("RGB").save(out, "WEBP", quality=85)
        return Response(out.getvalue(), media_type="image/webp", headers={"Cache-Control": "private, max-age=86400"})
    return Response(png, media_type="image/png")


@app.get("/api/projects/{project_id}/image")
def get_image(project_id: str, thumbnail: bool = False):
    with Session() as session:
        return image_response(require_project(session, project_id).image, thumbnail)


@app.put("/api/projects/{project_id}/rooms")
def save_rooms(project_id: str, edit: RoomEdit):
    with Session.begin() as session:
        result = session.execute(
            update(Project)
            .where(Project.id == project_id, Project.revision == edit.revision, Project.status != "queued")
            .values(rooms=[room.model_dump() for room in edit.rooms], revision=edit.revision + 1)
            .returning(Project)
        ).scalar_one_or_none()
        if result is None:
            require_project(session, project_id)
            raise HTTPException(409, "Project changed or detection is pending. Reopen it before saving.")
        return project_data(result)


class DesignRequest(BaseModel):
    style: Literal["Modern", "Scandinavian", "Minimalist", "Industrial"]
    provider: Literal["mock", "openai", "puter"]
    lighting: Lighting = "Daylight"
    floor_finish: FloorFinish = "Style palette"


def design_data(job):
    result = {key: getattr(job, key) for key in
              ("id", "style", "provider", "model", "status", "created_at", "started_at", "error")}
    run = job.run
    brief = job.brief
    return dict(result, source_revision=brief.revision if brief else None, quality=brief.quality if brief else None,
                lighting=run.lighting if run else "Daylight",
                floor_finish=run.floor_finish if run else "Style palette",
                attempts=run.attempts if run else 0, retry_at=run.retry_at if run else None,
                finished_at=run.finished_at if run else None, render_ms=run.render_ms if run else None)


@app.get("/api/projects/{project_id}/designs")
def list_designs(project_id: str):
    with Session() as session:
        require_project(session, project_id)
        jobs = session.scalars(select(Design).outerjoin(DesignRun).where(Design.project_id == project_id)
                               .order_by(Design.created_at.desc(), DesignRun.submitted_at.desc().nulls_last(),
                                         Design.id.desc()))
        return {"puter": bool(puter.publisher_key()), "live": os.getenv("VISUALIZATION_PROVIDER") == "openai",
                "styles": list(STYLES), "lighting": get_args(Lighting), "floor_finishes": get_args(FloorFinish),
                "designs": [design_data(job) for job in jobs]}


@app.post("/api/projects/{project_id}/designs", status_code=202)
def queue_design(project_id: str, body: DesignRequest, authorization: Annotated[str | None, Header()] = None):
    if body.provider == "puter":
        puter.authorize_publisher(authorization)
    if body.provider == "openai" and os.getenv("VISUALIZATION_PROVIDER") != "openai":
        raise HTTPException(422, "Live generation is disabled.")
    with Session.begin() as session:
        project = session.get(Project, project_id, with_for_update=True)
        if not project:
            raise HTTPException(404, "Project not found.")
        if session.scalar(select(Design.id).where(Design.project_id == project_id,
                          Design.status.in_(["running", "queued"])).limit(1)):
            raise HTTPException(409, "A design is already in progress.")
        job = Design(id=str(uuid4()), project_id=project_id, provider=body.provider,
                     style=body.style, created_at=int(time.time()),
                     model=os.getenv("OPENAI_IMAGE_MODEL", DEFAULT_IMAGE_MODEL) if body.provider == "openai" else "oblique-v2")
        job.run = DesignRun(lighting=body.lighting, floor_finish=body.floor_finish)
        if body.provider == "puter":
            job.model = puter.MODEL
            job.status = "running"
            job.started_at = job.created_at
            job.run.attempts = 1
        if body.provider in ("openai", "puter"):
            job.brief = DesignBrief(revision=project.revision, quality="medium" if body.provider == "openai" else "provider default",
                                    prompt=design_prompt(body.style, body.lighting, body.floor_finish, project.rooms))
        session.add(job)
        session.flush()
        result = design_data(job)
        if body.provider == "puter":
            aspect = project.width / project.height
            w, h = (3, 2) if aspect >= 1.25 else (2, 3) if aspect <= 0.8 else (1, 1)
            token, digest = puter.issue_ticket()
            session.add(PuterTicket(design_id=job.id, digest=digest))
            result.update(prompt=job.brief.prompt, ratio={"w": w, "h": h}, completion_token=token)
        return result


def browser_job(session, project_id, design_id, authorization):
    digest = session.scalar(select(PuterTicket.digest).join(Design).where(
        Design.id == design_id, Design.project_id == project_id, Design.provider == "puter"))
    puter.authorize_ticket(authorization, digest)
    job = session.get(Design, design_id, with_for_update=True)
    if not job or job.project_id != project_id or job.provider != "puter":
        raise HTTPException(404, "Puter study not found.")
    if int(time.time()) - job.started_at >= STALE_AFTER:
        raise HTTPException(409, "This browser study has expired.")
    return job


def finish_browser_job(project_id, design_id, authorization, *, image=None, reason=None):
    with Session.begin() as session:
        job = browser_job(session, project_id, design_id, authorization)
        if reason is not None and reason not in puter.FAILURES:
            raise HTTPException(422, "Unknown failure reason.")
        # A lost HTTP response can be retried without regenerating or replacing a saved image.
        if job.status == "ready" and image is not None:
            return design_data(job)
        now = int(time.time())
        if job.status != "running":
            raise HTTPException(409, "This browser study has ended.")
        job.status = "ready" if image is not None else "failed"
        job.image, job.error = image, puter.FAILURES.get(reason)
        job.run.finished_at = now
        job.run.render_ms = (now - job.started_at) * 1000
        return design_data(job)


def check_browser_upload(project_id, design_id, authorization):
    with Session.begin() as session:
        job = browser_job(session, project_id, design_id, authorization)
        if job.status == "ready":
            return design_data(job)
        if job.status != "running":
            raise HTTPException(409, "This browser study has ended.")


@app.put("/api/projects/{project_id}/designs/{design_id}/puter-result")
async def save_browser_result(project_id: str, design_id: str, request: Request,
                              authorization: Annotated[str | None, Header()] = None):
    saved = await run_in_threadpool(check_browser_upload, project_id, design_id, authorization)
    if saved:
        return saved
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_UPLOAD:
            raise HTTPException(413, "The render exceeds the 10 MiB image limit.")
        data.extend(chunk)
    try:
        png, _, _ = await run_in_threadpool(normalize_image, bytes(data), ("PNG", "JPEG", "WEBP"))
    except (OSError, ValueError, Image.DecompressionBombError) as exc:
        raise HTTPException(422, "Use a readable rendered image within the supported dimensions.") from exc
    return await run_in_threadpool(finish_browser_job, project_id, design_id, authorization, image=png)


@app.post("/api/projects/{project_id}/designs/{design_id}/puter-failure")
def fail_browser_job(project_id: str, design_id: str, reason: str, authorization: Annotated[str | None, Header()] = None):
    return finish_browser_job(project_id, design_id, authorization, reason=reason)


@app.get("/api/projects/{project_id}/designs/{design_id}/image")
def design_image(project_id: str, design_id: str, thumbnail: bool = False):
    with Session() as session:
        job = session.get(Design, design_id)
        if not job or job.project_id != project_id:
            raise HTTPException(404, "Design not found.")
        if job.status != "ready":
            raise HTTPException(409, "The design image is unavailable.")
        return image_response(job.image, thumbnail)

@app.get("/api/gallery")
def gallery(limit: int = Query(24, ge=1, le=60), offset: int = Query(0, ge=0)):
    with Session() as session:
        rows = session.execute(select(Design.id, Design.project_id, Project.name.label("project_name"),
                                      Design.style, Design.provider, Design.created_at)
                               .join(Project).outerjoin(DesignRun).where(Design.status == "ready")
                               .order_by(Design.created_at.desc(), DesignRun.submitted_at.desc().nulls_last(),
                                         Design.id.desc()).offset(offset).limit(limit + 1)).mappings().all()
        return {"designs": [dict(row) for row in rows[:limit]], "more": len(rows) > limit}
