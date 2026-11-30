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
- The detection worker thresholds the raster and looks for long horizontal and vertical strokes. It repairs short gaps along each wall direction, restores connected corner and diagonal strokes, and finds enclosed regions. It returns normalized rectangular bounds to the editor. Detection runs when a project is queued, so reopening an existing project preserves its saved edits.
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
3. **Validate on scans.** Collect permissioned, independently annotated real plans and evaluate them as a held-out set, including rotated walls, door arcs and furniture.

## Room detection benchmark

The original detector from commit `6091b97` is frozen in `backend/benchmarks/baseline.py`. Its fixed 5 × 5 close leaves typical door gaps open. A room can then join its neighbor or the exterior. Its 55% minimum filled-box fraction also rejects some L-shaped interiors.

The new detector derives its line support length (5.5%) and maximum closing span (8.5%) from the shorter image dimension, rounded to odd pixel lengths with minima of 9 and 5 pixels. A directional opening selects long strokes. A directional close bridges aligned fragments. Original ink components touching those strokes restore their wall thickness and angled corners. Disconnected short text strokes drop out. Four-connected flood regions touching the image edge are exterior. Filters exclude very small or thin regions and require at least 30% occupancy of the enclosing box. The room list remains useful for selecting overlapping bounds on concave plans.

### Dataset and scoring

Dataset v1 generates 20 original PNGs from five layouts: a duplex, an offset wing, a gallery corridor, an L-shaped alcove and a clipped-corner studio. Each layout has four variants, for 68 labeled room instances across the set. Geometry is specified in a 512 × 352 frame. Before adding openings and labels, the generator rasterizes each room polygon and computes its interior bounding box excluding ideal wall ink. Exported JSON uses half-open pixel coordinates `[left, top, right, bottom]`. All artwork and annotations are generated from the repository source under its MIT license.

| Level | Wall width | Door gap | Other changes |
|---|---:|---:|---|
| Easy | 3 px | Closed | Clean raster |
| Medium | 5 px | 17 px | Room labels |
| Hard | 11 px | 25 px | Labels, paper gradient, seeded noise, then 2× enlargement |
| Stress | 7 px | 45 px | Labels, paper gradient and seeded noise |

For each image both detectors receive identical PNG bytes. The evaluator sorts prediction/label pairs by decreasing box IoU, breaking ties by prediction then label index. Each pair with IoU ≥ 0.50 counts as one true positive if both boxes are still unmatched. Leftover predictions and labels count as false positives and false negatives. Precision, recall and F1 pool counts across images. Mean IoU averages only accepted pairs. The script reports zero for an empty denominator.

| Detector | TP | FP | FN | Precision | Recall | F1 | Matched mean IoU |
|---|---:|---:|---:|---:|---:|---:|---:|
| Original | 16 | 9 | 52 | 0.6400 | 0.2353 | 0.3441 | 1.0000 |
| Improved | 51 | 3 | 17 | 0.9444 | 0.7500 | 0.8361 | 1.0000 |

The improved detector matched all 17 interiors in each of the easy, medium and hard groups. Both detectors missed all 17 stress-group rooms. Their wide openings exceed the repair span. A perfect IoU on accepted boxes reflects idealized synthetic room bounds and excludes missed rooms. These variants reuse the same five geometries and measure regression behavior. Accuracy on independent real drawings is unknown. Wide openings, diagonal door gaps, severe shadows and furniture with long connected strokes can still produce missing or spurious rooms. Axis-aligned rectangles also include extra floor area around concave or angled boundaries. Use the room inspector to correct the candidates.

### Reproduce locally

From `backend/`, install `requirements-dev.txt` and run `python -m benchmarks.evaluate`. Add `--threshold 0.75` for stricter matching, or `--export PATH` to write all paired PNGs and annotations to a directory of your choice.

With Docker Desktop running, these commands build and test from the repository root. They operate on images and disposable containers, without mounting the application database.

```sh
docker compose build
docker build --target test -t roomify-backend-tests ./backend
docker run --rm roomify-backend-tests
docker run --rm roomify-backend-tests python -m benchmarks.evaluate
docker build --target build -t roomify-frontend-tests ./frontend
docker run --rm roomify-frontend-tests pnpm test
```

To try the detector in the editor, run `docker compose up -d` after building, then upload a new plan. The project library and design history use the existing PostgreSQL volume.

## Design studio

Open a saved project, choose Modern, Scandinavian, Minimalist, or Industrial, leave the renderer on **Local mock**, and select **Generate mock preview**. The local renderer extrudes dark strokes from the uploaded raster into a colored oblique view. The OpenAI renderer uses the normalized plan image as the reference for a furnished 3D-style concept. Room annotations remain separate from the reference image. AI output can deviate from the floor plan.

The comparison shows the source and result side by side on desktop and stacked on mobile. Generate a second style, switch between entries under **Saved designs**, refresh, and reopen the project. PostgreSQL stores each output PNG with its project, timestamp, style, provider, model and job status. Existing databases get the new designs table at API startup.

### Enable live generation

Set `VISUALIZATION_PROVIDER=openai` in your private root `.env`, supply a billed, image-enabled `OPENAI_API_KEY`, and choose an accessible `OPENAI_IMAGE_MODEL` (default `gpt-image-2`). Run `docker compose up -d --build` to apply the configuration. Select **OpenAI** and **Generate with OpenAI** in the studio. Only the worker container receives the key. Each live request uploads the plan to OpenAI and can incur a charge. [OpenAI image edits API](https://developers.openai.com/api/reference/resources/images/methods/edit)

The API permits one active design per project. A worker commits the running state before contacting the provider and saves the result in a separate transaction. Interrupted jobs older than 15 minutes are marked failed during worker polling. Submitting another live job requires a new action. Use `docker compose logs worker api` when investigating a failure.

### Local Docker verification

1. Copy `.env.example` to `.env` (PowerShell: `Copy-Item .env.example .env`). Set the database password as described above. Leave mock mode enabled and the provider key empty.
2. Run `docker compose up -d --build` and `docker compose ps`. Open [the editor](http://localhost:8080), load the sample, save a room edit, and generate two styles. Use **Saved designs** to compare them.
3. Run `docker compose down`, then `docker compose up -d`. Reopen the project and confirm the room edit and both design images persisted.
4. Run the test and build commands below from the repository root. Backend tests use disposable SQLite files by default. CI also exercises the original API lifecycle against PostgreSQL.

```sh
docker build --target test -t roomify-backend-tests ./backend
docker run --rm roomify-backend-tests
docker build --target build -t roomify-frontend-tests ./frontend
docker run --rm roomify-frontend-tests pnpm test
```

The frontend image build type-checks and produces the production bundle. The tests cover ready, pending and failed comparison views. Backend tests exercise style-dependent mock output, persistence, project isolation, duplicate pending jobs, missing credentials, and the image-edit request with a stubbed provider.

## Origin and credits

Roomify 2.0 was independently implemented in a fresh repository. The sample layout and tests use original synthetic geometry. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
