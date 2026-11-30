from base64 import b64encode
from io import BytesIO

import httpx
import pytest
from fastapi import HTTPException
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from roomify import main, render
from roomify.storage import Base, Project


@pytest.fixture
def store(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'designs.db'}")
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(main, "Session", sessions)
    monkeypatch.delenv("VISUALIZATION_PROVIDER", raising=False)
    data = BytesIO()
    image = Image.new("RGB", (128, 96), "white")
    image.paste("black", (20, 20, 108, 25))
    image.save(data, "PNG")
    with sessions.begin() as session:
        session.add(Project(id="p", name="Plan", width=128, height=96, image=data.getvalue()))
    yield sessions
    engine.dispose()


def test_mock_history_and_project_isolation(store):
    images = []
    for style in render.STYLES:
        job = main.queue_design("p", main.DesignRequest(provider="mock", style=style))
        assert job["status"] == "queued"
        with pytest.raises(HTTPException) as conflict:
            main.queue_design("p", main.DesignRequest(provider="mock", style=style))
        assert conflict.value.status_code == 409
        assert render.process_design(store)
        png = main.design_image("p", job["id"]).body
        Image.open(BytesIO(png)).verify()
        images.append(png)
        with pytest.raises(HTTPException) as wrong_project:
            main.design_image("other", job["id"])
        assert wrong_project.value.status_code == 404
    assert len(set(images)) == 4
    assert all(d["status"] == "ready" for d in main.list_designs("p")["designs"])
    assert len(main.list_designs("p")["designs"]) == 4


def test_live_opt_in_and_missing_key(store, monkeypatch):
    request = main.DesignRequest(provider="openai", style="Modern")
    with pytest.raises(HTTPException):
        main.queue_design("p", request)
    monkeypatch.setenv("VISUALIZATION_PROVIDER", "openai")
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    main.queue_design("p", request)
    render.process_design(store)
    job, = main.list_designs("p")["designs"]
    assert job["status"] == "failed"
    assert "OPENAI_API_KEY" in job["error"]


def test_provider_contract(store, monkeypatch):
    source = main.get_image("p").body
    monkeypatch.setenv("OPENAI_API_KEY", "fixture")
    def respond(url, *, headers, files, data, timeout):
        assert url.endswith("/images/edits")
        assert files["image"][1] == source
        assert "Industrial" in data["prompt"]
        return httpx.Response(200, request=httpx.Request("POST", url),
                              json={"data": [{"b64_json": b64encode(source).decode()}]})
    monkeypatch.setattr(render.httpx, "post", respond)
    assert render.generate(source, "Industrial", "openai", "image-model") == source
