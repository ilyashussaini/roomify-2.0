import asyncio
import hashlib
from base64 import b64encode
from email import policy
from email.parser import BytesParser
import os
import time
from io import BytesIO

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from roomify import main, render
from roomify.brief import DEFAULT_IMAGE_MODEL, STYLE_BRIEFS
from roomify.storage import Base, Design, DesignBrief, Project, PuterTicket


@pytest.fixture
def store(tmp_path, monkeypatch):
    engine = create_engine(os.getenv("TEST_DATABASE_URL", f"sqlite:///{tmp_path / 'designs.db'}"))
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(main, "Session", sessions)
    monkeypatch.setattr(main, "engine", engine)
    monkeypatch.delenv("VISUALIZATION_PROVIDER", raising=False)
    data = BytesIO()
    image = Image.new("RGB", (128, 96), "white")
    image.paste("black", (20, 20, 108, 25))
    image.save(data, "PNG")
    with sessions.begin() as session:
        session.add(Project(id="p", name="Plan", width=128, height=96, image=data.getvalue()))
    yield sessions
    Base.metadata.drop_all(engine)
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


@pytest.fixture
def provider(monkeypatch):
    """All provider calls in these tests use an in-memory HTTP transport."""
    client_class = httpx.AsyncClient
    monkeypatch.setenv("OPENAI_API_KEY", "fixture-only")
    monkeypatch.setenv("VISUALIZATION_PROVIDER", "openai")

    def install(handler):
        transport = httpx.MockTransport(handler)
        monkeypatch.setattr(render.httpx, "AsyncClient",
                            lambda **opts: client_class(transport=transport, **opts))
    return install


def live_job():
    return main.queue_design("p", main.DesignRequest(provider="openai", style="Industrial",
                             lighting="Warm evening", floor_finish="Natural oak"))


def output_png(dimensions=(1536, 1024)):
    data = BytesIO()
    Image.new("RGB", dimensions, "ivory").save(data, "PNG")
    return data.getvalue()


def edit_parts(request):
    assert request.method == "POST"
    assert str(request.url) == "https://api.openai.com/v1/images/edits"
    assert request.headers["Authorization"] == "Bearer fixture-only"
    message = BytesParser(policy=policy.default).parsebytes(
        b"Content-Type: " + request.headers["Content-Type"].encode() + b"\r\n\r\n" + request.content)
    return {part.get_param("name", header="Content-Disposition"): part for part in message.iter_parts()}


@pytest.mark.parametrize("style", STYLE_BRIEFS)
def test_provider_contract(store, provider, style):
    source = main.get_image("p").body
    output = output_png()

    def respond(request):
        fields = edit_parts(request)
        image = fields.pop("image")
        assert image.get_filename() == "floor-plan.png" and image.get_content_type() == "image/png"
        assert image.get_payload(decode=True) == source
        prompt = fields.pop("prompt").get_payload(decode=True).decode()
        assert all(text in prompt for text in (STYLE_BRIEFS[style], "room sizes", "Warm evening", "natural oak"))
        assert {k: v.get_payload(decode=True).decode() for k, v in fields.items()} == {
            "model": DEFAULT_IMAGE_MODEL, "size": "1536x1024", "quality": "medium", "output_format": "png", "n": "1"}
        return httpx.Response(200, json={"data": [{"b64_json": b64encode(output).decode()}]})

    provider(respond)
    queued = main.queue_design("p", main.DesignRequest(provider="openai", style=style,
                                                       lighting="Warm evening", floor_finish="Natural oak"))
    assert render.process_design(store)
    assert main.design_image("p", queued["id"]).body == output


@pytest.mark.parametrize("dimensions, size", [((32, 32), (1024, 1024)), ((32, 64), (1024, 1536))])
def test_edit_framing(provider, dimensions, size):
    output = output_png(size)
    def respond(request):
        assert edit_parts(request)["size"].get_content() == f"{size[0]}x{size[1]}"
        return httpx.Response(200, json={"data": [{"b64_json": b64encode(output).decode()}]})
    provider(respond)
    assert render.generate(output_png(dimensions), "Modern", "openai", DEFAULT_IMAGE_MODEL) == output


def test_room_guidance_is_frozen_across_edits_and_retry(store, provider):
    with store.begin() as session:
        p = session.get(Project, "p")
        p.status = "ready"
    room = main.Room(id="r", name="Bedroom private notes", x=.1, y=.25, width=.4, height=.5)
    main.save_rooms("p", main.RoomEdit(revision=0, rooms=[room]))
    prompts = []
    output = output_png()
    def respond(request):
        prompts.append(edit_parts(request)["prompt"].get_payload(decode=True).decode())
        if len(prompts) == 1:
            return httpx.Response(429, headers={"Retry-After": "5"})
        return httpx.Response(200, json={"data": [{"b64_json": b64encode(output).decode()}]})
    provider(respond)
    job = live_job()
    assert (job["source_revision"], job["quality"]) == (1, "medium")
    main.save_rooms("p", main.RoomEdit(revision=1, rooms=[]))
    assert render.process_design(store)
    with store.begin() as session:
        brief = session.get(DesignBrief, job["id"])
        assert brief.revision == 1 and brief.prompt == prompts[0]
        session.get(Design, job["id"]).run.retry_at = 1
    assert render.process_design(store)
    assert prompts[0] == prompts[1]
    assert "bedroom [10.0, 25.0, 50.0, 75.0]" in prompts[1] and "private notes" not in prompts[1]
    second = live_job()
    with store() as session:
        assert "room extents" not in session.get(DesignBrief, second["id"]).prompt


@pytest.mark.parametrize("failure, expected", [
    (httpx.ReadTimeout("secret text"), "timed out"),
    (httpx.WriteError("secret text"), "interrupted"),
    (httpx.Response(400, json={"error": {"code": "moderation_blocked"}}), "declined"),
    (httpx.Response(200, json={"data": [{"b64_json": b64encode(output_png((16, 16))).decode()}]}), "unexpected image dimensions"),
    (httpx.Response(403, text="secret text"), "access denied"),
    (httpx.Response(500, text="secret text"), "HTTP 500"),
    (httpx.Response(429, json={"error": {"code": "insufficient_quota"}}), "quota"),
    (httpx.Response(429, headers={"Retry-After": "120"}), "Wait"),
    (httpx.Response(200, json={"data": [{"b64_json": "AAAA"}]}), "unreadable"),
])
def test_failed_requests_are_safe_and_terminal(store, provider, failure, expected):
    def respond(request):
        if isinstance(failure, Exception):
            raise failure
        return failure
    provider(respond)
    live_job()
    assert render.process_design(store)
    job, = main.list_designs("p")["designs"]
    assert job["status"] == "failed" and job["attempts"] == 1 and job["finished_at"]
    assert expected in job["error"] and "secret text" not in job["error"]
    assert not render.process_design(store)


def test_wall_clock_deadline(store, provider, monkeypatch):
    async def slow(request):
        await asyncio.sleep(10)
    provider(slow)
    monkeypatch.setattr(render, "PROVIDER_DEADLINE", 0.02)
    live_job()
    assert render.process_design(store)
    job, = main.list_designs("p")["designs"]
    assert job["status"] == "failed" and "timed out" in job["error"]
    assert not render.process_design(store)


def test_rate_limit_retry_survives_new_session(store, provider):
    source = output_png()
    responses = iter([httpx.Response(429, headers={"Retry-After": "30"}),
                      httpx.Response(200, json={"data": [{"b64_json": b64encode(source).decode()}]})])
    provider(lambda request: next(responses))
    queued = live_job()
    assert render.process_design(store)
    pending, = main.list_designs("p")["designs"]
    assert pending["status"] == "queued" and pending["retry_at"] >= int(time.time()) + 28
    assert not render.process_design(store)
    with store.begin() as session:
        session.get(Design, queued["id"]).run.retry_at = 1
    assert render.process_design(store)
    done, = main.list_designs("p")["designs"]
    assert (done["status"], done["attempts"], done["error"], done["retry_at"]) == ("ready", 2, None, None)
    assert main.design_image("p", done["id"]).body == source


def test_connect_failure_exhausts_retry_budget(store, provider):
    def refuse(request):
        raise httpx.ConnectTimeout("fixture")
    provider(refuse)
    job = live_job()
    assert render.process_design(store)
    with store.begin() as session:
        session.get(Design, job["id"]).run.retry_at = 0
    assert render.process_design(store)
    done, = main.list_designs("p")["designs"]
    assert done["attempts"] == 2 and "Retry limit" in done["error"]
    assert not render.process_design(store)


@pytest.mark.parametrize("provider_name, expected", [("mock", "ready"), ("openai", "failed")])
def test_interrupted_legacy_job_recovery(store, provider_name, expected):
    with store.begin() as session:
        session.add(Design(id="old", project_id="p", style="Modern", provider=provider_name,
                           model="old-model", status="running", started_at=1, created_at=1))
    assert render.process_design(store)
    job, = main.list_designs("p")["designs"]
    assert job["status"] == expected and job["finished_at"]
    assert job["attempts"] == (2 if provider_name == "mock" else 1)
    assert job["floor_finish"] == "Style palette"


def test_late_worker_cannot_overwrite_recovered_mock(store, monkeypatch):
    job = main.queue_design("p", main.DesignRequest(style="Modern", provider="mock"))
    def interrupted(*args):
        with store.begin() as session:
            session.get(Design, job["id"]).started_at = 1
        monkeypatch.setattr(render, "generate", lambda *args: b"replacement")
        assert render.process_design(store)
        return b"late"
    monkeypatch.setattr(render, "generate", interrupted)
    assert render.process_design(store)
    assert main.design_image("p", job["id"]).body == b"replacement"


def test_preferences_regeneration_and_legacy_image_persist(store):
    path = "/api/projects/p/designs"
    old = main.get_image("p").body
    with store.begin() as session:
        session.add(Design(id="legacy", project_id="p", style="Modern", provider="mock",
                           model="oblique-v1", status="ready", image=old, created_at=1))
    with TestClient(main.app) as client:
        defaults = {"style": "Modern", "provider": "mock"}
        assert client.post(path, json={**defaults, "lighting": "unknown"}).status_code == 422
        images = []
        for options in ({}, {"floor_finish": "Limestone"}, {"lighting": "Overcast"}):
            reply = client.post(path, json={**defaults, **options})
            assert reply.status_code == 202
            job = reply.json()
            assert all(job[k] == v for k, v in options.items())
            assert render.process_design(store)
            images.append(client.get(f"{path}/{job['id']}/image").content)
        assert len(set(images)) == 3
    with TestClient(main.app) as reopened:
        jobs = reopened.get(path).json()["designs"]
        assert len(jobs) == 4 and all(job["status"] == "ready" for job in jobs)
        assert reopened.get(path + "/legacy/image").content == old
        assert any(j["lighting"] == "Overcast" for j in jobs)
        assert any(j["floor_finish"] == "Limestone" for j in jobs)


def test_provider_response_size_limit(store, provider, monkeypatch):
    monkeypatch.setattr(render, "MAX_RESPONSE_BYTES", 256)
    provider(lambda request: httpx.Response(200, content=b"x" * 257))
    live_job()
    render.process_design(store)
    job, = main.list_designs("p")["designs"]
    assert job["status"] == "failed" and "too large" in job["error"]


def test_live_disabled_after_enqueue(store, provider, monkeypatch):
    def unexpected(request):
        pytest.fail("Provider was contacted after disabling live generation")
    provider(unexpected)
    live_job()
    monkeypatch.setenv("VISUALIZATION_PROVIDER", "mock")
    render.process_design(store)
    job, = main.list_designs("p")["designs"]
    assert job["status"] == "failed" and "disabled" in job["error"]


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="requires PostgreSQL row locks")
def test_concurrent_postgres_submissions_and_claims(store, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier, Event

    together = Barrier(2)
    def submit():
        together.wait(timeout=10)
        try:
            main.queue_design("p", main.DesignRequest(style="Modern", provider="mock"))
            return 202
        except HTTPException as exc:
            return exc.status_code

    rendering, release = Event(), Event()
    def pause(*args):
        rendering.set()
        assert release.wait(timeout=10)
        return args[0]

    monkeypatch.setattr(render, "generate", pause)
    with ThreadPoolExecutor(max_workers=2) as pool:
        first, second = pool.submit(submit), pool.submit(submit)
        assert sorted([first.result(), second.result()]) == [202, 409]
        claimed = pool.submit(render.process_design, store)
        try:
            assert rendering.wait(timeout=10)
            assert not render.process_design(store)
        finally:
            release.set()
        assert claimed.result()
    job, = main.list_designs("p")["designs"]
    assert job["status"] == "ready" and job["attempts"] == 1


def test_gallery_pages_and_thumbnails(store):
    with TestClient(main.app) as client:
        for _ in range(3):
            main.queue_design("p", main.DesignRequest(style="Modern", provider="mock"))
            assert render.process_design(store)
        main.queue_design("p", main.DesignRequest(style="Modern", provider="mock"))
        first = client.get("/api/gallery?limit=2").json()
        second = client.get("/api/gallery?limit=2&offset=2").json()
        assert first["more"] and not second["more"]
        rows = first["designs"] + second["designs"]
        assert len({r["id"] for r in rows}) == 3
        assert all(r["project_name"] == "Plan" and r["provider"] == "mock" for r in rows)
        for path in ("/api/projects/p/image", f"/api/projects/p/designs/{rows[0]['id']}/image"):
            thumb = client.get(path, params={"thumbnail": True})
            assert thumb.headers["content-type"] == "image/webp"
            with Image.open(BytesIO(thumb.content)) as image:
                assert image.width <= 560 and image.height <= 360
            assert client.get(path).headers["content-type"] == "image/png"


@pytest.fixture
def publisher(monkeypatch):
    key = "authorized-local-test-publisher-key"
    monkeypatch.setenv("PUTER_STUDIO_KEY", key)
    return {"Authorization": f"Bearer {key}"}


def puter_study(client, headers):
    return client.post("/api/projects/p/designs", headers=headers,
                       json={"provider": "puter", "style": "Industrial", "lighting": "Overcast"})


def test_puter_requires_authorized_publisher(store, monkeypatch, publisher):
    with TestClient(main.app) as client:
        assert puter_study(client, {}).status_code == 403
        assert puter_study(client, {"Authorization": "Bearer unknown"}).status_code == 403
        monkeypatch.delenv("PUTER_STUDIO_KEY")
        assert not client.get("/api/projects/p/designs").json()["puter"]
        assert puter_study(client, publisher).status_code == 403
        assert not main.list_designs("p")["designs"]


def test_puter_saved_image_and_capability_scope(store, publisher):
    with TestClient(main.app) as client:
        room = dict(id="1", name="Kitchen", x=.1, y=.2, width=.3, height=.4)
        with store.begin() as session:
            session.get(Project, "p").status = "ready"
        assert client.put("/api/projects/p/rooms", json={"rooms": [room], "revision": 0}).status_code == 200
        first = puter_study(client, publisher)
        assert first.status_code == 202
        job = first.json()
        assert job["model"] == "gemini-3.1-flash-image" and job["ratio"] == {"w": 3, "h": 2}
        assert "kitchen [10.0, 20.0, 40.0, 60.0]" in job["prompt"]
        assert job["source_revision"] == 1
        assert puter_study(client, publisher).status_code == 409
        assert not render.process_design(store)
        base = "/api/projects/p/designs/" + job["id"]
        path = base + "/puter-result"
        ticket = {"Authorization": "Bearer " + job["completion_token"]}
        assert client.put(path, content=b"image").status_code == 403
        assert client.put(path, headers=publisher, content=b"image").status_code == 403
        assert client.put(path.replace("/p/", "/other/"), headers=ticket).status_code == 403
        assert client.put(path, headers=ticket, content=b"not a raster").status_code == 422
        assert client.put(path, headers=ticket, content=b"0" * (main.MAX_UPLOAD + 1)).status_code == 413
        result = client.put(path, content=output_png((128, 96)), headers=ticket)
        assert result.status_code == 200 and result.json()["status"] == "ready"
        stored = client.get(base + "/image").content
        assert Image.open(BytesIO(stored)).getpixel((2, 2)) == (255, 255, 240)
        assert client.put(path, headers=ticket, content=b"duplicate").status_code == 200
        assert client.post(base + "/puter-failure?reason=timeout", headers=ticket).status_code == 409
        assert client.get(base + "/image").content == stored
        history, = client.get("/api/projects/p/designs").json()["designs"]
        assert history["source_revision"] == 1
        assert "completion_token" not in history and "prompt" not in history
        assert client.get("/api/gallery").json()["designs"][0]["provider"] == "puter"


def test_two_publishers_can_only_finish_their_own_jobs(store, publisher, monkeypatch):
    with TestClient(main.app) as client:
        second = client.post("/api/projects", data={"name": "Second project"},
                             files={"image": ("plan.png", output_png((64, 64)), "image/png")})
        assert second.status_code == 201
        projects = ["p", second.json()["id"]]
        jobs = []
        for project in projects:
            response = client.post(f"/api/projects/{project}/designs", headers=publisher,
                                   json={"provider": "puter", "style": "Modern"})
            assert response.status_code == 202
            jobs.append(response.json())

        for i, (project, job) in enumerate(zip(projects, jobs)):
            base = f"/api/projects/{project}/designs/{job['id']}"
            other = {"Authorization": "Bearer " + jobs[1 - i]["completion_token"]}
            with store() as session:
                digest = session.get(PuterTicket, job["id"]).digest
                assert digest == hashlib.sha256(job["completion_token"].encode()).digest()
            for invalid in (other, publisher, {"Authorization": "Bearer " + digest.hex()}):
                assert client.put(base + "/puter-result", headers=invalid,
                                  content=output_png((64, 64))).status_code == 403
                assert client.post(base + "/puter-failure?reason=provider", headers=invalid).status_code == 403
            assert client.get(f"/api/projects/{project}/designs").json()["designs"][0]["status"] == "running"
            assert client.get(base + "/image").status_code == 409

        # Rotating the shared start key must leave both independent completion tickets usable.
        monkeypatch.setenv("PUTER_STUDIO_KEY", "replacement-fixture-key-for-starting-jobs")
        for i, (project, job) in enumerate(zip(projects, jobs)):
            base = f"/api/projects/{project}/designs/{job['id']}"
            own = {"Authorization": "Bearer " + job["completion_token"]}
            if i == 0:
                assert client.put(base + "/puter-result", headers=own,
                                  content=output_png((64, 64))).json()["status"] == "ready"
            else:
                assert client.post(base + "/puter-failure?reason=provider", headers=own).json()["status"] == "failed"


def test_puter_failure_and_abandoned_tab(store, publisher, monkeypatch):
    with TestClient(main.app) as client:
        first = puter_study(client, publisher).json()
        endpoint = "/api/projects/p/designs/" + first["id"] + "/puter-failure?reason=allowance"
        assert client.post(endpoint).status_code == 403
        first_ticket = {"Authorization": "Bearer " + first["completion_token"]}
        assert client.post(endpoint, headers=first_ticket).json()["status"] == "failed"
        second = puter_study(client, publisher).json()
        path = "/api/projects/p/designs/" + second["id"] + "/puter-result"
        assert client.put(path, headers=first_ticket).status_code == 403
        with store.begin() as session:
            session.get(Design, second["id"]).started_at -= render.STALE_AFTER + 1
        assert client.put(path, headers={"Authorization": "Bearer " + second["completion_token"]}).status_code == 409
        monkeypatch.setattr(render, "generate", lambda *a: pytest.fail("Worker attempted a browser render"))
        assert render.process_design(store)
        jobs = main.list_designs("p")["designs"]
        assert all(j["status"] == "failed" and j["attempts"] == 1 for j in jobs)
        assert any("browser" in j["error"] for j in jobs)
        assert not client.get("/api/gallery").json()["designs"]
