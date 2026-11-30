# Architectural visualization evaluation

## Provider audit

Milestone 6 already submitted one normalized plan PNG to OpenAI's image-edit endpoint on a background worker. It stored the returned image, renderer, model and preferences. The worker sent a general furnishing prompt and selected a frame by aspect ratio. Saved room edits did not reach the model, and output quality used the provider default. Earlier CI exercised in-memory HTTP responses. The published performance measurements used the local mock. Live generation requires separate authorization and private credentials.

The November 30, 2026 documentation lists both the earlier Roomify default, `gpt-image-2`, and the new default, `gpt-image-2.6-sunburst`, for image editing. OpenAI recommends Sunburst for detailed compositions and layout-sensitive edits. Existing explicit model settings take precedence. Account access and output quality still require a live test. [Image edit reference](https://developers.openai.com/api/reference/resources/images/methods/edit) · [Model card](https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst) · [Prompting guide](https://developers.openai.com/api/docs/guides/image-prompting)

| Contract | Roomify behavior |
|---|---|
| Request | Worker sends multipart `POST /v1/images/edits` with bearer authentication, one `image` file, model, prompt, size, medium quality, PNG output and `n=1`. |
| Reference | The edit API accepts PNG, JPEG and WebP references below 50 MB each. Roomify accepts PNG/JPEG uploads up to 10 MiB, 4096 px per edge and 8 MP. Its existing normalization applies EXIF orientation, flattens transparency onto white and preserves the complete raster. |
| Output frame | Width/height ≥ 1.25 requests 1536 × 1024. Ratios ≤ 0.8 request 1024 × 1536. Other plans request 1024 × 1024. These are supported output frames. Source dimensions remain independent. |
| Result | Decode the base64 image returned in JSON and verify PNG format, requested dimensions and decodability before storing it. Unexpected output and ambiguous transport errors terminate the job. |
| Geometry | The brief captures room bounds and recognized uses at submission. Coordinates refer to percentages of the entire source raster, so adjoining and overlapping regions can be interpreted relative to the visible walls. Unknown names become “space.” The original linework carries opening and partition evidence. |

A project lock makes the saved revision and prompt a single snapshot. A new live job persists that snapshot in the additive `design_briefs` table. Retries reuse it. Later room edits apply to future submissions. Legacy jobs with no snapshot use their stored model and preferences, with image-only guidance and automatic quality. Local mock rendering keeps its existing contract. [Image generation guide](https://developers.openai.com/api/docs/guides/image-generation)

## Repeatable review set

From `backend/` with the project's Python dependencies installed, run:

```sh
python -m benchmarks.visual_quality /tmp/roomify-quality
```

The offline command writes a normalized upload PNG and a reviewed room list per case and prints the dimensions, SHA-256 and actual detector count. The three synthetic cases reuse the project's annotated geometry. The historical case uses the credited public-domain drawing. Synthetic functional labels in the angled case specify the review brief. [Archival drawing credits](../THIRD_PARTY_NOTICES.md#archival-floor-plans)

| Case | PNG | Reference / detected regions observed | Structural checkpoint | Style for a later four-case study |
|---|---|---:|---|---|
| furnished-flat | 600 × 400 | 3 / 3 | Living area on the left, bedroom above kitchen on the right. Keep the kitchen opening and the outer window. | Modern |
| workshop-return | 600 × 400 | 2 / 2 | Studio wraps around a workshop. Their boxes overlap. Keep the return and the passage through the workshop wall. | Industrial |
| angled-studio-medium | 512 × 352 | 3 / 3 | Retain the clipped upper-left corner, three spaces and circulation through the interior openings. | Minimalist |
| marple-ground | 719 × 541 | 6 / 6 | Preserve the large hall and the cluster of pantry, scullery and kitchen. Preserve the drawn openings despite lettering and period symbols. | Scandinavian |

Counts describe the input detector only. The irregular studio illustrates why drawing new walls around detection boxes would be misleading. A second model, segmentation pass or generated depth map would add cost before we have evidence it improves the result.

## Visual review sheet

Use one row per actual saved OpenAI output. Record plan hash, design ID, model, plan revision, style, lighting, floor, quality, date, actual usage and reviewer. View the complete concept first, then compare it with the source side by side. For each criterion record **pass**, **partial**, **fail** or **unclear**, with a room or location as evidence.

| Criterion | What to record |
|---|---|
| Realism | Material response, contact shadows, plausible scale and a consistent light direction. |
| Furniture completeness | Room-by-room inventory of appropriate furniture and fixtures, missing essentials and blocked paths. |
| Style adherence | Concrete material, furniture and lighting choices consistent with the selected brief. |
| Room arrangement | Count visible rooms and list missing, merged, added or mirrored spaces. Check the case-specific relationships above. |
| Walls and openings | Compare the footprint, internal partitions, windows, door gaps and passage continuity. Flag a severed route even if the image looks attractive. |
| Artifacts | Locate floating fixtures, intersecting furniture, duplicated objects, broken stairs or impossible wall joins. |

**Status:** No live images were generated for this milestone. All six visual criteria are awaiting review. The mock provides a free schematic and contract fixtures exercise data flow. Neither provides a visual quality score for the AI model. A perspective image cannot establish dimensions for CAD, BIM or construction.

## Proposed pilot, pending approval

Request **at most two generated images and a US$0.50 pilot budget** on the standard global API. Use one dedicated local deployment with a fresh database or two newly created test projects. Keep existing user projects out of this experiment.

1. Upload the exported furnished-flat PNG. In this new test project, clear and save the detected rooms to create a raster-only reference. Select Modern, Daylight and Style palette. Submit one Real AI design only after budget approval.
2. Inspect the first image and check actual project usage. Stop if the request is ambiguous, billing is unclear, or the remaining budget is insufficient. For the second image, save the three reviewed rooms from the packet and regenerate the same settings on the same PNG. This changes the room guidance while keeping the raster and design preferences constant. To apply exact bounds, send the exported array in the existing project rooms PUT with its current revision.
3. Compare the two saved studies in Gallery and complete the six criteria. Keep only two submissions, each requesting one output. The worker retains its existing single retry for pre-connection failures and temporary rate limits. An ambiguous timeout or provider interruption ends the job. Further samples, styles or manual retries require a separate decision. A single pair can show failure modes; it cannot establish a general quality gain.

The standard rates are $5 per million text-input tokens, $8 per million image-input tokens and $30 per million image-output tokens. As a planning example, 600 text-input, 2,000 image-input and 2,000 output tokens cost **$0.079 per edit**, or **about $0.16 for two**. These token counts are assumptions. Dimensions, quality and input processing affect usage. Recheck the official calculator for Sunburst, medium, 1536 × 1024 before the pilot. The proposed $0.50 is a spending decision, not an API-enforced billing ceiling. [OpenAI pricing](https://developers.openai.com/api/docs/pricing) · [Model token rates](https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst) · [Output cost calculator](https://developers.openai.com/api/docs/guides/image-generation#calculating-costs)

**Private configuration after approval.** Use the ignored root `.env` or your deployment secret store. Keep the existing `POSTGRES_PASSWORD` for an existing volume. Set `VISUALIZATION_PROVIDER=openai`, `OPENAI_IMAGE_MODEL=gpt-image-2.6-sunburst` and `OPENAI_API_KEY` to an image-enabled project key. Compose passes the provider choice and model to the API and worker, and the key only to the worker. Recreate the services with `docker compose up -d --build` in the isolated deployment. Check that the queue is clear before enabling the worker. The Studio still defaults to Local mock. Select **Real AI · OpenAI (paid)** explicitly for each pilot session. Return the provider to `mock`, remove the key from that environment, and recreate the services after the test.
