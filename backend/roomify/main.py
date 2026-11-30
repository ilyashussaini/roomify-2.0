from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import FastAPI, File, Form, HTTPException, Response, UploadFile
from fastapi.concurrency import run_in_threadpool
from PIL import Image
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select, update

from .storage import Base, Project, Session, engine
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
        rows = session.execute(select(Project.id, Project.name, Project.status).order_by(Project.name, Project.id))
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


@app.get("/api/projects/{project_id}/image")
def get_image(project_id: str):
    with Session() as session:
        return Response(require_project(session, project_id).image, media_type="image/png")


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
