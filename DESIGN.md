# Design Spec — Video → Deterministic SAP Fiori Automation (Option A)

**Architecture: two-stage.** A multimodal LLM (Gemini) watches the input video **once** and emits a
semantic `flow.json` (steps + example data). A deterministic **execution engine** interprets that JSON
at runtime against the live app via Playwright — resolving each semantic target against the current
DOM, waiting on observed Fiori readiness signals, and capturing the created document number.
No LLM in the runtime path (except the optional confidence fallback, off by default).

```
input/video.mov ──[1 extractor]──► flows/create-pr.flow.json ─┐
                                   data/default.json ─────────┤
                                                              ▼
                                        [2 engine] ── interpret step-by-step ──► live SAP (Browserbase)
                                                              │
                              [3 evidence] ◄── video, trace, doc number, per-step log
```

---

## Module map

```
src/
├── extract/                  # STAGE 1 — video → flow.json (runs once per video)
│   ├── extractor.ts          # Gemini call: video file + prompt + JSON schema → flow.json
│   ├── flow-schema.ts        # single source of truth: zod schema for Flow/Step/Target
│   └── prompts.ts            # extraction prompt (action vocabulary, labeling rules)
│
├── engine/                   # STAGE 2 — flow.json → live execution (no LLM)
│   ├── executor.ts           # top loop: for each step → idle → scope → resolve → act → verify
│   ├── resolver.ts           # semantic target → unique visible Locator (strategy cascade)
│   ├── actions.ts            # closed verb table: openApp/click/fill/select/press/extract
│   ├── ready.ts              # Fiori readiness: visible-busy-zero, UI5 idle probe, readyWhen
│   ├── scope.ts              # search-root selection: topmost dialog > section > body
│   └── errors.ts             # StepError with step id, strategies tried, screenshot path
│
├── sap/                      # SAP-specific glue (thin, isolated)
│   └── auth.ts               # SAML IdP login (j_username/j_password form)
│
├── infra/
│   ├── browser.ts            # local chromium OR Browserbase connectOverCDP (env switch)
│   └── config.ts             # env parsing, run options
│
└── run.ts                    # CLI: --video | --flow, --data, --local; orchestrates 1→2→3

flows/                        # extracted flow.json artifacts (committed — reviewable)
data/                         # datasets: default.json = values from the video; case-*.json = variants
input/                        # the input video
recon/                        # exploration scouts + captured aria snapshots (kept as evidence/fixtures)
tests/
├── resolver.spec.ts          # resolver unit tests against saved aria/DOM fixtures — no SAP needed
└── e2e.spec.ts               # full pipeline: flow.json → engine → doc number (the deliverable run)
```

**Dependency rule:** `extract/` and `engine/` never import each other; both depend only on
`flow-schema.ts`. The engine has zero SAP-flow-specific knowledge — nothing in `src/` mentions
"Purchase Requisition", materials, or any field name. All flow knowledge lives in `flows/*.json`.

---

## Contract: flow.json (the seam between stages)

```jsonc
{
  "flow": "create-purchase-requisition",
  "data": {                       // values observed in the video = default dataset
    "material": "TG0011", "quantity": "10", "deliveryDate": "12/31/2026",
    "plant": "1710", "costCenter": "17101101"
  },
  "steps": [
    { "id": "open-app",      "action": "openApp", "target": { "text": "Manage Purchase Requisitions" } },
    { "id": "create-draft",  "action": "click",   "target": { "role": "button", "name": "Create" },
                             "readyWhen": { "role": "heading", "name": "New Purchase Requisition" } },
    { "id": "add-item",      "action": "click",   "target": { "role": "button", "name": "Create", "section": "Items" },
                             "thenMenu": "Material" },
    { "id": "fill-material", "action": "fill",    "target": { "label": "Material" }, "value": "{{material}}", "commit": "enter" },
    { "id": "save",          "action": "click",   "target": { "role": "button", "name": "Create", "region": "footer" } },
    { "id": "confirm",       "action": "extract", "capture": "documentNumber",
                             "from": { "context": "message", "pattern": "\\b\\d{8,10}\\b" } }
  ]
}
```

### Step fields
| Field | Req | Meaning |
|---|---|---|
| `id` | ✔ | stable handle for logs/failures |
| `action` | ✔ | one of `openApp · click · fill · select · press · extract` (closed set) |
| `target` | ✔* | semantic description — see below (*not for `extract`) |
| `value` | fill/select | literal or `{{key}}` into the active dataset |
| `commit` | opt | `enter` = press Enter after fill + wait idle (value-help validation) |
| `thenMenu` | opt | menu-button idiom: after click, choose this `menuitem` |
| `readyWhen` | opt | post-condition target that must be visible before next step |
| `capture` / `from` | extract | name of captured value + `{ context, pattern }` |

### Target fields — semantic only, selectors are forbidden by schema
| Field | Meaning |
|---|---|
| `role` | ARIA role (`button`, `textbox`, `heading`, `menuitem`…) |
| `name` / `label` | accessible name / associated label, as seen on screen |
| `section` | narrow to the named object-page section (e.g. `"Items"`) |
| `region` | `footer` \| `header` \| `dialog` |
| `text` | visible text (openApp tiles, links) |

Schema is enforced twice: Gemini structured-output (API-level) **and** zod parse before execution.
A flow.json that validates cannot make the engine do anything outside the six verbs.

---

## Engine semantics (per step, in order)

1. **Idle** (`ready.ts`) — wait until zero *visible* `.sapUiLocalBusyIndicator | .sapMBusyDialog | .sapUiBLy`.
   Recon facts: `networkidle` never fires (launchpad polls forever); a *hidden* busy indicator lives
   permanently in the cached ListReport view → visibility filter is load-bearing. Best-effort
   `sap.ui.getCore().getUIDirty()` probe as a second signal.
2. **Scope** (`scope.ts`) — topmost visible `[role=dialog]` if any, else `region`/`section` narrowing,
   else body. Handles overlays mounted outside the app tree and duplicate names across sections.
3. **Resolve** (`resolver.ts`) — fixed strategy cascade; every strategy is filtered `:visible`:
   1. `getByRole(role, { name, exact: true })`
   2. `getByRole(role, { name: fuzzy })` (case/whitespace-tolerant, prefix match)
   3. `getByLabel(fuzzy)` — Fiori fields all carry `aria-labelledby` (recon-verified)
   4. `[aria-label*=name i]`
   5. `<label>` text → `for`/`aria-labelledby` walk (structural fallback)
   - Win condition: **exactly one** visible match. Multiple → deterministic tiebreak
     (aria-required, control-type fit, nearest section heading); still ambiguous → fail.
   - Zero across all strategies → `ResolutionError` (→ optional AI fallback hook, stretch).
4. **Act** (`actions.ts`) — the verb table. `fill` = click-to-focus → `fill()` → optional
   Enter-commit → idle (validation round-trip re-renders neighboring fields).
5. **Verify** — `readyWhen` if present (resolve until visible), else next step's idle suffices.

**Failure artifact:** `StepError{ stepId, target, strategiesTried[], candidateCounts, screenshot, ariaSnapshot }`
— enough to diagnose without re-running.

**No `sleep()` anywhere.** Only Playwright bounded auto-waits + the explicit signals above.
Recon scouts used polling loops for *observation*; none of that enters the engine.

---

## Stage 1: extractor

- One `models.generateContent` call: video file (Files API) + prompt + response schema.
- Prompt rules: transcribe **only what is visible** (labels as shown on screen, typed values as typed);
  one step per user interaction; put values in `data` and reference via `{{key}}`; never invent steps.
- Output written to `flows/<name>.flow.json` + `data/default.json`. Committed → reviewable, diffable,
  and the e2e test runs from the *saved* artifact (deterministic CI) while `--video` re-extracts on demand.
- Cross-check: extracted `data` values can be compared against the provided field-value list.

## Auth & infra

- `sap/auth.ts`: goto base URL → SAML IdP redirect → `#j_username`/`#j_password` → submit →
  wait `#Shell-home` + tile visible (recon-verified selectors; IdP form is stable SAP login markup).
- `infra/browser.ts`: `RUN_TARGET=browserbase` → create session via API, `connectOverCDP`;
  `RUN_TARGET=local` (default for dev) → `chromium.launch`. Same code path after connect.
- `playwright.config.ts`: `video: 'on'`, `trace: 'on'`, per-test timeout 180 s, workers: 1.

## Runbook

```
npm run e2e                      # full deliverable: saved flow.json → Browserbase → doc number + video
npm run e2e -- --local           # same against local chromium (debugging)
npm run extract -- input/pr.mov  # stage 1 only: (re)generate flow.json from video
npm run e2e -- --data data/case2.json   # same flow, different dataset
npm test                         # resolver unit tests on saved fixtures (no SAP, no LLM)
```

Single-command requirement: `npm run all` = extract (if flow.json missing) → e2e → print doc number
+ path to recording.

## Open questions (resolve during build)

1. **Doc number surface** — toast vs dialog vs list refresh after footer-Create: recon hasn't reached
   save yet; `extract.from.context` stays generic (`message`) until observed.
2. **Account Assignment → Cost Center reveal** — field appears only after category set (observed);
   ordering comes from the video, engine needs no special case — verify in first full run.
3. **Draft hygiene** — each run creates a draft; leftover drafts from failed runs may need a cleanup
   helper (list-page filter → discard) so re-runs stay clean.
4. **Date entry** — DatePicker may reformat typed input (`12/31/2026` placeholder observed);
   verify `fill` + Enter suffices, else add `commit: "blur"` variant.
5. **Fallback (stretch, only if time)** — `ResolutionError` hook → screenshot + aria snapshot to
   LLM → candidate locator → validated by the same uniqueness/visibility rules before use, logged
   as `resolvedBy: "ai-fallback"`.
```
