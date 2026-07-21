# Video → Deterministic SAP Fiori Automation

Turns a screen recording of a human performing an SAP Fiori workflow into a **deterministic,
re-runnable Playwright automation** — validated on the Create Purchase Requisition flow against a
live S/4HANA Cloud tenant, executed through Browserbase.

## Architecture (Option A — two-stage)

```
input video ──[extract: 1 Gemini call, once]──► flows/<name>.flow.json  +  data/default.json
                                                          │
                          datasets are swappable ─────────┤   data/case-*.json
                                                          ▼
                     [engine: deterministic, no LLM] ── interprets steps at runtime ──► live SAP
                                                          │
                                          output/: run video, result.json, doc number
```

- **Extract** (`src/extract/`): a multimodal model watches the video once and emits semantic steps —
  *what a human saw* (labels, button text, sections), never selectors. Schema-enforced twice
  (Gemini structured output + zod).
- **Engine** (`src/engine/`): interprets steps against the live DOM **each run**: readiness →
  scoping → resolution (5-strategy cascade, visible-only, uniqueness-required) → action → verify.
  Nothing in the engine mentions any specific flow: a new video = new JSON, same engine.

Why two-stage over direct video→execution or LLM-generated scripts: binding intent→element happens
at *run time* by deterministic rules, so runs survive Fiori re-renders, data-dependent UI changes
(e.g. the Cost Center field only exists after Account Assignment = K), and run-to-run variance —
with zero model calls (and zero nondeterminism) in the execution path. See [DESIGN.md](DESIGN.md).

## Run it

```bash
npm install
cp .env.example .env   # fill in credentials

# Full pipeline: video → flow.json → live execution via Browserbase, recording produced
npm run all

# Execute the saved flow.json (no LLM involved)
npm run e2e            # via Browserbase
npm run e2e:local      # via local Chromium (debug loop; records video to output/videos/)

# Same flow, different dataset — no re-extraction, no code changes
npx tsx src/run.ts --flow flows/create-purchase-requisition.flow.json --data data/case2.json
```

Outputs: `output/result.json` (per-step timings + captured **documentNumber**), `output/videos/`
(local runs) or the printed Browserbase replay URL (cloud runs), `output/failures/` (screenshot +
aria snapshot per failed step).

## SAP Fiori quirks — observed, then handled

Everything below was *measured* during recon (`recon/` scouts, artifacts in `recon/out/`),
not defensively assumed:

| Observation | Engine consequence |
|---|---|
| `networkidle` never fires (launchpad tiles poll forever) | readiness = zero **visible** busy indicators + UI5 `getUIDirty()` probe (`ready.ts`) |
| A busy indicator lives permanently in the *hidden cached* view | busy checks count only visible elements |
| Old views stay in the DOM, hidden (`ListReport` behind the object page); a hidden "Create" button and a hidden "Material" menu item both shadow real targets | every resolution strategy filters `visible=true`; uniqueness required |
| 3 visible buttons named "Create" on one page (Items, Limit Items, footer save) | `section` / `region` hints narrow scope before matching |
| Hash-based navigation with draft state (`DraftUUID=…`) | `openApp`/navigation waits are URL-hash based, not load-event based |
| Value-help fields (Material, Plant) validate on Enter with an async re-render that autofills siblings | `commit: "enter"` flag → press Enter + wait idle |
| Cost Center field **does not exist** until Account Assignment Category = K | resolution is per-step at runtime — the field is found when it exists |
| Save is multi-step: draft → item sub-page → Apply → footer Create (`--activate`) | plain steps; no special casing needed |

## Repo layout

```
src/extract/    video → flow.json (Gemini, runs once per video)
src/engine/     executor · resolver · actions · ready · scope · errors
src/sap/        SAML login glue
src/infra/      browser switch (local ⇄ Browserbase CDP), config
flows/          extracted flow definitions (committed, reviewable)
data/           datasets: default.json = video values; case-*.json = variants
recon/          DOM exploration scouts + captured evidence (kept as documentation)
input/          the input video
```

HEADED=1 npx tsx src/pipeline.ts "input/J45 PR -_ PO -_ SI.mp4" --local
