# Roomify 2.0

Roomify turns a raster floor plan into an editable set of room rectangles. Upload a PNG or JPEG, review the candidate rooms, correct their names and boundaries, and reopen the project later. The built-in Courtyard sample is generated from original geometry and can be used without supplying an image.

![Roomify workspace with floor-plan thumbnails and saved mock studies](docs/screenshots/overview.webp)

## Explore the workspace

- **Overview and Projects** show thumbnails of uploaded plans. Choose **New project** to upload, or **Try sample plan** for a three-room starting point. Recently opened projects are ordered per browser.
- **Floor plan** opens the canvas and inspector. Select a numbered overlay, zoom, draw a room, or edit its bounds and save. The project URL reopens the editor after a refresh.
- **Design studio** offers four illustrated style references, material and lighting controls, job status, and saved studies. Drag the comparison handle or use the arrow keys. The side-by-side view shows both complete images.
- **Gallery** shows completed studies across the shared workspace. Open a card to revisit that exact design, or choose **Compare designs** and select two.

The architectural model and style references are original illustrations rendered locally in Blender. The screenshots show the sample and archival plans with their actual schematic mock outputs. The gallery displays the renderer used for each saved study.

[Editor](docs/screenshots/editor.webp) · [Design studio](docs/screenshots/studio.webp) · [Gallery](docs/screenshots/gallery.webp) · [Compare saved designs](docs/screenshots/gallery-comparison.webp) · [Tablet overview](docs/screenshots/tablet-overview.webp) · [Phone overview](docs/screenshots/mobile-overview.webp) · [Phone editor](docs/screenshots/mobile-editor.webp) · [Phone studio](docs/screenshots/mobile-studio.webp) · [Phone gallery](docs/screenshots/mobile-gallery.webp)

## Run locally

Install Docker with the Compose plugin. Copy `.env.example` to `.env` and set a private database password. For an existing volume use its current password. Changing this file alone does not rotate the PostgreSQL role password. Then run from the repository root.

```sh
docker compose up --build
```

Open [Roomify on localhost](http://localhost:8080), choose **Try sample plan**, and wait for three room overlays. Select a room, rename it, change its bounds in the inspector, and save. Reselect the project or refresh and reopen it to confirm the changes persisted. You can draw a custom rectangle on the plan or add one from the keyboard using **Add centered room**.

`docker compose down` stops the services and preserves projects in the PostgreSQL volume.

## Design

```mermaid
flowchart LR
    Browser["React room editor"] --> Nginx["Nginx"]
    Nginx --> API["FastAPI"]
    API --> DB[("PostgreSQL")]
    Worker["OpenCV worker"] --> DB
    Browser -->|Signed-in image edit| Puter["Puter AI"]
```

- The API validates uploads, strips metadata, flattens transparency, and stores a normalized PNG plus the project record. It accepts PNG and JPEG up to 10 MiB, 4096 px per side, and 8 megapixels.
- The worker claims a queued record using PostgreSQL row locks with `SKIP LOCKED`. The claim and result commit together. A worker crash leaves the project queued. A detector exception marks it failed and the editor still supports manual entry.
- The OpenCV worker estimates wall thickness, repairs supported breaks, and scores enclosed regions against the original wall ink. The editor receives normalized rectangles in reading order. Detection runs on queued projects. Reopening a project reads its saved room edits and design history.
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
pnpm test
python -m pip install -r ../backend/requirements.txt
pnpm exec playwright install --with-deps chromium
pnpm run test:browser
```

Use Node.js 24 and pnpm 11.25.0 for the standalone frontend build. Browser tests also start FastAPI with a temporary SQLite database and a stubbed Puter SDK.

## Deployment plan and milestones

1. **Private demo.** Deploy the frontend, API, and continuously running worker with a managed PostgreSQL instance on a private network. Configure TLS, inject the database URL through the host secret manager, enable backups, set ingress upload limits, and monitor failed and long-queued projects. Put the demo behind access control or use synthetic data only within a private deployment. The local MVP has a shared project library and no user authentication.
2. **Multi-user release.** Add authentication and project ownership, Alembic migrations, object storage with private image access, deletion and retention controls, and browser tests covering upload, drawing, saving, and reopening. Add worker timeouts and operational retry controls.
3. **Validate on scans.** Expand the archival benchmark with permissioned modern scans and independently reviewed annotations, including rotated walls and furnished open-plan spaces.

## Room detection benchmark

### Milestone 4 results

All detectors received identical PNGs. At box IoU ≥ 0.50 the Milestone 4 detector found 21 of 31 labeled rooms on four archival floor images. False positives fell from 43 to 5 compared with Milestone 3. The 20 legacy synthetic images and three newly drafted synthetic layouts form a separate evaluation.

| Images | Detector | TP | FP | FN | Precision | Recall | F1 | Matched mean IoU |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Synthetic (23) | Milestone 3 | 55 | 14 | 20 | 0.7971 | 0.7333 | 0.7639 | 0.9822 |
| Synthetic (23) | Milestone 4 | 75 | 0 | 0 | 1.0000 | 1.0000 | 1.0000 | 0.9997 |
| Real (4) | Milestone 3 | 14 | 43 | 17 | 0.2456 | 0.4516 | 0.3182 | 0.8827 |
| Real (4) | Milestone 4 | 21 | 5 | 10 | 0.8077 | 0.6774 | 0.7368 | 0.9248 |

The unchanged Milestone 3 detector is frozen from `46b01b9`. The evaluator also runs the original detector from `6091b97`. On the five legacy stress images, Milestone 4 recovered all 17 rooms across 45 px openings, compared with zero for Milestone 3. On the three new furnished layouts the counts improved from 4 matches and 11 false positives to 7 matches and zero false positives.

**Real-image splits.** The three Northwood and Marple images (20 labels) informed development. The Fenton House plan (11 labels) was annotated and scored after freezing the detector. It is a single drawing from a second publication. At the stricter IoU threshold of 0.75, Milestone 4 matched 19/31 across all four images, with 7 false positives, F1 0.6667 and matched mean IoU 0.9567.

| Real subset at IoU ≥ 0.50 | Detector | TP | FP | FN | Precision | Recall | F1 | Matched mean IoU |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Development (3) | Milestone 3 | 9 | 40 | 11 | 0.1837 | 0.4500 | 0.2609 | 0.8880 |
| Development (3) | Milestone 4 | 11 | 2 | 9 | 0.8462 | 0.5500 | 0.6667 | 0.8914 |
| Fenton (1) | Milestone 3 | 5 | 3 | 6 | 0.6250 | 0.4545 | 0.5263 | 0.8732 |
| Fenton (1) | Milestone 4 | 10 | 3 | 1 | 0.7692 | 0.9091 | 0.8333 | 0.9614 |

### Dataset and scoring

- **Legacy synthetic.** Five polygon layouts each have clean, labeled, noisy/enlarged and wide-opening variants. Their 68 interior boxes come from the closed-wall geometry before doors or lettering are added.
- **New synthetic.** A furnished flat, an L-shaped workshop/studio and an open café use independently specified wall runs and interior boxes. They include windows, door leaves and arcs, a counter attached to a wall, closed furniture outlines and partitions of different thicknesses.
- **Archival drawings.** Four floor images depict three houses. Labels are hand-estimated half-open pixel boxes around room interiors, including circulation spaces and enclosed service compartments. Continuous landings and stairs share a box. Furniture, roof space, the void over the hall and outdoor balconies are excluded. The Marple sheet is split into one image per floor. The drawings and named boxes ship with the benchmark. [Images and annotations](backend/benchmarks/real/) · [Sources, rights and crop details](THIRD_PARTY_NOTICES.md#archival-floor-plans)
- **Scoring.** Within each image, prediction/label pairs are sorted by decreasing box IoU, with ties resolved by prediction and label index. Each box can participate in one accepted match. Precision, recall and F1 use pooled TP, FP and FN. Mean IoU includes only matched pairs. A missed room contributes to FN. A merged box can match at most one label. Box IoU measures the rectangle shown in the editor.

### Detector decisions and limitations

1. **Separate structural ink from lighter detail.** Estimate stroke weight on long horizontal and vertical runs. Retain thick connected corners, aligned window lines and slender links anchored near both ends. This discards many text and furniture outlines. A thin partition sharing a drawing with bold exterior walls can disappear. Detection downsamples inputs above two megapixels to bound working memory. The thickness filter uses the estimated kernel width directly, with complementary erosion and dilation anchors for even widths. This preserves two-pixel wall evidence when resampling a uniform stroke produces a mix of two- and three-pixel runs. The stored image stays at upload resolution.
2. **Repair gaps along walls.** Short repairs span about 8.5% of the shorter image side. A short jamb near a long wall can complete a corner doorway if it projects beyond a crossing stroke. Wider repairs, up to about 16%, require aligned flanks of about 7% on a wall network with a T or cross junction. These checks preserve narrow corridors and leave an isolated outline with a large exterior break open. Aligned open-plan spaces can still be divided, and unsupported or diagonal door gaps can leave rooms joined.
3. **Filter and suppress candidates.** Four-connected interiors must clear the edge, area, minimum width, aspect ratio (18:1) and box occupancy (25%) filters. At least 10% of the boundary facing each cardinal direction must touch measured structural ink. This permits concave interiors while rejecting regions enclosed largely by inferred lines. A closed island surrounded on all four sides by another candidate usually represents furniture. Near-identical boxes (IoU > 0.88) favor the larger floor area. Adjacent rooms can retain overlapping boxes around concave boundaries. Small closets or genuinely nested rooms are vulnerable to suppression.
4. **Keep suggestions editable.** Axis-aligned boxes extend beyond angled and irregular interiors. Dark hatching, off-axis drawings, faint scans and open-plan boundaries remain difficult. The archival set contains four historical drawings and has a single set of manual labels. Accuracy on modern CAD exports, phone photos and other drawing conventions still needs measurement. The inspector and drawing tools can correct or replace suggestions.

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

Choose a style, lighting and floor finish, then generate a design. **Local mock** is the default. It projects the uploaded raster into a schematic oblique view and applies the chosen materials and lighting locally. **Real AI · OpenAI (paid)** uses the normalized PNG as an image-edit reference for a furnished cutaway concept. Square, landscape and portrait plans request corresponding output frames. The style briefs distinguish Modern walnut and brushed metal, Scandinavian birch and textiles, Minimalist tonal finishes, and Industrial steel, leather and brick.

The prompt asks the model to follow the footprint, relative room sizes, doors, windows and circulation. Compare the result with the original drawing before using it. Furnishings, proportions, openings and boundaries can differ. For new live jobs, the worker also receives a snapshot of the saved room extents and recognized room uses. A completed AI study opens full-frame, with slider and side-by-side controls. Treat it as a visual concept. CAD/BIM dimensions require separate verification.

**Regenerate** creates a separate history entry using the current controls. Select an earlier entry in **Saved designs** to compare its image with the plan. **Reuse selected design settings** copies that entry's style, lighting and floor finish into the controls. The selected renderer stays visible, including the cost notice for OpenAI.

See the [provider audit, evaluation set, review rubric and proposed live budget](docs/visualization-evaluation.md). Photorealism and layout fidelity await an approved live trial.

### Use Puter AI

Puter AI uses the signed-in browser and saves each completed concept to the same PostgreSQL gallery. The installation operator supplies a private Roomify publishing key. Users sign in to Puter and authorize one image at a time. The Studio checks the account allowance before sending the floor plan. Local mock remains the default. See the [setup, usage limits, reference audit and two-image comparison plan](docs/puter-rendering.md).

### Enable direct OpenAI generation

Set `VISUALIZATION_PROVIDER=openai` in the private root `.env`, supply an image-enabled `OPENAI_API_KEY` and choose an accessible `OPENAI_IMAGE_MODEL` (default `gpt-image-2.6-sunburst`). Apply the configuration with `docker compose up -d --build`. Select **Real AI · OpenAI (paid)** in the studio to submit a live request. Only the worker container receives the key. Each accepted request can incur a charge. Keep deployments behind access control while using the shared project library. [OpenAI image edits API](https://developers.openai.com/api/reference/resources/images/methods/edit)

### Job lifecycle and storage

- The API locks the project during enqueue and returns HTTP 202. PostgreSQL row locks allow workers to claim different jobs. A running claim commits before the provider call, and a completed image and its terminal status commit together.
- A failed connection or a temporary HTTP 429 can schedule one durable retry. The worker honors numeric `Retry-After` delays up to 60 seconds. Quota exhaustion, longer waits, invalid credentials and rejected inputs surface an actionable error. Read/write failures, ambiguous server failures and the four-minute total HTTP deadline end the job. Review provider usage before manually regenerating an ambiguous live request.
- Worker polling recovers running claims older than 15 minutes. An interrupted local render can run a second time. An interrupted live claim is marked failed because the provider may have accepted it. Attempt numbers prevent a late result from replacing a newer outcome.
- The additive `design_runs` table records preferences, attempt count, retry time, completion time and the latest render duration. Startup creates it alongside existing projects and designs. Historical PNGs and edited rooms retain their original records. Older designs display Daylight and Style palette as reusable defaults.

### Generation and API benchmark

One cloud Docker deployment ran a production Nginx frontend, FastAPI, PostgreSQL 16 and a single worker. The client sent real HTTP requests over loopback. It uploaded the 1024 × 704 gallery plan, waited for detection, then generated one warm-up and 24 sequential **mock** jobs across all four styles with warm evening lighting and oak floors. All 24 completed. The history grew throughout the run.

| Operation | Samples | Median | p95 |
|---|---:|---:|---:|
| Submit design (HTTP 202) | 24 | 11.27 ms | 16.27 ms |
| Worker render | 24 | 145.50 ms | 231.00 ms |
| Submit to observed ready | 24 | 1166.60 ms | 1343.02 ms |
| Read design history | 436 | 14.83 ms | 26.83 ms |
| Download saved PNG | 24 | 9.65 ms | 13.54 ms |

Worker render time measures the renderer call. Submit-to-ready also includes HTTP, the worker's idle polling interval (up to one second), commits and the client's 50 ms polling interval. p95 uses nearest rank. These measurements characterize one local deployment under sequential load. Live OpenAI latency, cost, image quality and layout fidelity remain unmeasured.

To reproduce, start a disposable deployment with a worker. From `backend/`, run the following command. It creates one project and saves the generated history in that deployment.

```sh
python -m benchmarks.design_jobs --base-url http://localhost:8080 --jobs 24
```

### Local Docker verification

1. Copy `.env.example` to `.env` (PowerShell: `Copy-Item .env.example .env`). Set the database password as described above. Leave mock mode enabled and the provider key empty.
2. Run `docker compose up -d --build` and `docker compose ps`. Open [the editor](http://localhost:8080), load the sample, save a room edit, and generate two styles. Use **Saved designs** to compare them.
3. Run `docker compose down`, then `docker compose up -d`. Reopen the project and confirm the room edit and both design images persisted.
4. Run the test and build commands below from the repository root. Backend tests use disposable SQLite files by default. CI exercises the API lifecycle, visualization jobs and concurrent claims against disposable PostgreSQL.

```sh
docker build --target test -t roomify-backend-tests ./backend
docker run --rm roomify-backend-tests
docker build --target build -t roomify-frontend-tests ./frontend
docker run --rm roomify-frontend-tests pnpm test
```

The frontend image build type-checks and produces the production bundle. The tests cover ready, pending and failed comparison views. Backend tests exercise style-dependent mock output, persistence, project isolation, duplicate pending jobs, missing credentials, and the image-edit request with a stubbed provider.

## Origin and credits

Roomify 2.0 was independently implemented in a fresh repository. The sample layout and tests use original synthetic geometry. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
