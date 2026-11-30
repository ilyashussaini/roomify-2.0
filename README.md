# Roomify 2.0

Roomify turns a raster floor plan into an editable set of room rectangles. Upload a PNG or JPEG, review the candidate rooms, correct their names and boundaries, and reopen the project later. The built-in Courtyard sample is generated from original geometry and can be used without supplying an image.

## Run locally

Install Docker with the Compose plugin. Copy `.env.example` to `.env` and set a private database password. For an existing volume use its current password. Changing this file alone does not rotate the PostgreSQL role password. Then run from the repository root.

```sh
docker compose up --build
```

Open [Roomify on localhost](http://localhost:8080), choose **Try a sample plan**, and wait for three room overlays. Select a room, rename it, change its bounds in the inspector, and save. Reselect the project or refresh and reopen it to confirm the changes persisted. You can draw a custom rectangle on the plan or add one from the keyboard using **Add centered room**.

`docker compose down` stops the services and preserves projects in the PostgreSQL volume.

## Design

```mermaid
flowchart LR
    Browser["React room editor"] --> Nginx["Nginx"]
    Nginx --> API["FastAPI"]
    API --> DB[("PostgreSQL")]
    Worker["OpenCV worker"] --> DB
```

- The API validates uploads, strips metadata, flattens transparency, and stores a normalized PNG plus the project record. It accepts PNG and JPEG up to 10 MiB, 4096 px per side, and 8 megapixels.
- The worker claims a queued record using PostgreSQL row locks with `SKIP LOCKED`. The claim and result commit together. A worker crash leaves the project queued. A detector exception marks it failed and the editor still supports manual entry.
- The detector uses Otsu thresholding, a 5 × 5 morphological close, and connected components. It drops exterior and small regions and returns axis-aligned boxes. It works best on dark, closed walls on a light background. Open door gaps can merge rooms or leak into the exterior. Labels, furniture, and irregular rooms can produce poor bounds. The upload retains its aspect ratio, and stored coordinates are normalized to the raster.
- The editor polls while detection is queued. A revision check rejects stale saves. Multiple open projects persist independently.

## Test and build

```sh
cd backend
python -m pip install -r requirements-dev.txt
python -m pytest -q
```

The backend tests default to temporary SQLite databases. Set `TEST_DATABASE_URL` to an **empty, disposable PostgreSQL database** to exercise PostgreSQL. Tests drop the Roomify tables during teardown. CI uses a disposable PostgreSQL service and also compiles TypeScript and builds the Vite frontend.

```sh
cd frontend
pnpm install --frozen-lockfile
pnpm run build
```

Use Node.js 24 and pnpm 11.25.0 for the standalone frontend build.

## Deployment plan and milestones

1. **Private demo.** Deploy the frontend, API, and continuously running worker with a managed PostgreSQL instance on a private network. Configure TLS, inject the database URL through the host secret manager, enable backups, set ingress upload limits, and monitor failed and long-queued projects. Put the demo behind access control or use synthetic data only within a private deployment. The local MVP has a shared project library and no user authentication.
2. **Multi-user release.** Add authentication and project ownership, Alembic migrations, object storage with private image access, deletion and retention controls, and browser tests covering upload, drawing, saving, and reopening. Add worker timeouts and operational retry controls.
3. **Measure detection quality.** Build a small, licensed, labeled fixture set with varied wall widths, openings, and annotations. Report detection precision and recall at a stated box overlap threshold before tuning the baseline.
4. **Optional concept rendering.** Add a user-triggered generation job with server-only credentials from a secret manager, request limits, cost controls, and clear consent before a third-party provider receives uploaded content. Store generated concepts separately from the source plan and room geometry.

## Origin and credits

Roomify 2.0 was independently implemented in a fresh repository. The sample layout and tests use original synthetic geometry. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
