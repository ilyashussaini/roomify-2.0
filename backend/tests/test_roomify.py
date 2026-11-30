import os
from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from roomify import main, worker
from roomify.storage import Base
from roomify.vision import detect_rooms, normalize_image


def plan(divider=True, gap=False):
    image = Image.new("RGB", (400, 260), "white")
    draw = ImageDraw.Draw(image)
    draw.rectangle((20, 20, 380, 240), outline="black", width=7)
    if divider:
        draw.line((200, 20, 200, 240), fill="black", width=7)
    if gap:
        draw.rectangle((15, 100, 28, 134), fill="white")
    output = BytesIO()
    image.save(output, format="PNG")
    return output.getvalue()


@pytest.fixture
def client(tmp_path, monkeypatch):
    engine = create_engine(os.environ.get("TEST_DATABASE_URL", f"sqlite:///{tmp_path / 'test.db'}"))
    sessions = sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(main, "engine", engine)
    monkeypatch.setattr(main, "Session", sessions)
    monkeypatch.setattr(worker, "Session", sessions)
    try:
        with TestClient(main.app) as client:
            yield client
    finally:
        Base.metadata.drop_all(engine)
        engine.dispose()


def upload(client, data=None):
    return client.post("/api/projects", data={"name": "Test plan"},
                       files={"image": ("plan.png", plan() if data is None else data, "image/png")})


def test_detector_finds_enclosed_components_in_reading_order():
    rooms = detect_rooms(plan())
    assert len(rooms) == 2
    assert rooms[0]["x"] == pytest.approx(27 / 400)
    assert rooms[1]["x"] == pytest.approx(204 / 400)
    assert rooms[0]["height"] == pytest.approx(207 / 260)
    assert detect_rooms(plan(divider=False, gap=True)) == []


def test_normalization_flattens_transparency():
    raw = BytesIO()
    Image.new("RGBA", (40, 40), (0, 0, 0, 0)).save(raw, format="PNG")
    png, width, height = normalize_image(raw.getvalue())
    assert (width, height) == (40, 40)
    assert Image.open(BytesIO(png)).getpixel((0, 0)) == (255, 255, 255)


def test_project_lifecycle_and_stale_edit(client):
    created = upload(client)
    assert created.status_code == 201
    project = created.json()
    path = "/api/projects/" + project["id"]
    assert project["status"] == "queued"
    assert client.put(path + "/rooms", json={"rooms": [], "revision": 0}).status_code == 409
    assert worker.process_one()
    assert not worker.process_one()
    project = client.get(path).json()
    assert project["status"] == "ready"
    assert len(project["rooms"]) == 2
    assert client.get(path + "/image").headers["content-type"] == "image/png"
    rooms = project["rooms"]
    rooms[0]["name"] = "Study"
    edit = {"rooms": rooms, "revision": project["revision"]}
    saved = client.put(path + "/rooms", json=edit)
    assert saved.status_code == 200
    assert saved.json()["revision"] == 1
    assert client.put(path + "/rooms", json=edit).status_code == 409
    assert client.get(path).json()["rooms"][0]["name"] == "Study"
    assert client.get("/api/projects").json()[0]["id"] == project["id"]


def test_invalid_inputs(client):
    assert upload(client, b"invalid").status_code == 422
    assert upload(client, b"x" * (main.MAX_UPLOAD + 1)).status_code == 413
    assert client.get("/api/projects/missing").status_code == 404
    path = "/api/projects/" + upload(client).json()["id"] + "/rooms"
    worker.process_one()
    room = {"id": "a", "name": "Study", "x": 0.8, "y": 0, "width": 0.4, "height": 0.1}
    assert client.put(path, json={"rooms": [room], "revision": 0}).status_code == 422


def test_failed_detection_still_allows_manual_edits(client, monkeypatch):
    def fail(_):
        raise ValueError("simulated detector failure")

    monkeypatch.setattr(worker, "detect_rooms", fail)
    path = "/api/projects/" + upload(client).json()["id"]
    assert worker.process_one()
    assert client.get(path).json()["status"] == "failed"
    room = {"id": "manual", "name": "Study", "x": 0.1, "y": 0.1, "width": 0.4, "height": 0.4}
    assert client.put(path + "/rooms", json={"rooms": [room], "revision": 0}).status_code == 200
