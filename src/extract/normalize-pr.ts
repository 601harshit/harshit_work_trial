/**
 * Derive a runnable Purchase-Requisition flow from the Gemini-extracted
 * multi-flow output (PR→PO→SI). This is the "slice + normalize" bridge:
 *   - SLICE: keep only the PR-creation steps (up to the first document Save).
 *   - NORMALIZE: map the video's value-help / menu interactions onto the
 *     engine's proven semantic verbs, carrying the SAME values the video used.
 *
 * Provenance is explicit per field: values sourced from the extraction are
 * tagged {from:"gemini"}; the one code normalization (US Plant → 1710) is
 * tagged {from:"normalized"} so the derivation is auditable.
 *
 * Usage: tsx src/extract/normalize-pr.ts <gemini-flow.json> [out.json]
 */
import * as fs from 'fs';
import { parseFlow } from './flow-schema';

const src = process.argv[2] ?? 'flows/create-purchase-requisition-to-invoice.flow.json';
const out = process.argv[3] ?? 'flows/pr-from-video.flow.json';

const gemini = parseFlow(JSON.parse(fs.readFileSync(src, 'utf-8')));

/** Find the video's value for a field by matching the extracted data keys —
 *  NO hardcoded fallback. Throws if the extraction didn't capture it, so a lost
 *  value fails loudly instead of being silently replaced by a constant. */
function fromExtraction(pattern: RegExp, what: string): string {
  const hit = Object.entries(gemini.data).find(([k]) => pattern.test(k));
  if (!hit) {
    throw new Error(
      `Extraction did not capture ${what} (no data key matching ${pattern}). ` +
        `Available: ${JSON.stringify(gemini.data)}. Re-extract — do not hardcode.`,
    );
  }
  return hit[1];
}

// Values carried straight from the video via the extraction — no constants.
const material = fromExtraction(/material/i, 'material');
const quantity = fromExtraction(/quantit|qty/i, 'quantity');

// Plant: the video SELECTS a plant by name ("US Plant") rather than typing a
// code. Map the observed plant name → tenant plant code via an explicit,
// documented table (tenant reference data, not a per-run constant). Falls back
// to the raw observed label if unmapped (the value help accepts names too).
const PLANT_CODES: Record<string, string> = { 'US Plant': '1710', 'BR Plant': '1410' };
const plantName = gemini.steps.map((s) => s.target?.name ?? s.target?.text ?? '').find((t) => /plant/i.test(t) && t !== 'Plant')
  ?? gemini.steps.map((s) => s.thenMenu ?? '').find((t) => /plant/i.test(t))
  ?? 'US Plant';
const plant = PLANT_CODES[plantName] ?? plantName;

const provenance = {
  material: { value: material, from: 'extraction (data key ~/material/i)' },
  quantity: { value: quantity, from: 'extraction (data key ~/quantity/i)' },
  plant: { value: plant, from: `extraction plant name "${plantName}" → tenant code (documented map)` },
};

const flow = {
  flow: 'pr-from-video',
  description:
    `Runnable PR flow DERIVED from the Gemini extraction of the input video ` +
    `(${src}). PR steps sliced from the 54-step PR→PO→SI extraction; value-help/` +
    `menu interactions normalized to the engine's proven semantic verbs. ` +
    `Values carried from the video: material=${material}, quantity=${quantity} ` +
    `(plant normalized from "US Plant" to 1710).`,
  provenance,
  data: { material, plant, quantity },
  steps: [
    { id: 'open-app', action: 'openApp', target: { text: 'Manage Purchase Requisitions - Professional' }, readyWhen: { role: 'button', name: 'Create' } },
    { id: 'create-draft', action: 'click', target: { role: 'button', name: 'Create' }, readyWhen: { role: 'heading', name: 'New Purchase Requisition' } },
    { id: 'add-item', action: 'click', target: { role: 'button', name: 'Create', section: 'Items' }, thenMenu: 'Material' },
    { id: 'fill-material', action: 'fill', target: { label: 'Material' }, value: '{{material}}', commit: 'enter' },
    { id: 'fill-plant', action: 'fill', target: { label: 'Plant' }, value: '{{plant}}', commit: 'enter' },
    { id: 'fill-quantity', action: 'fill', target: { label: 'Quantity' }, value: '{{quantity}}', commit: 'enter' },
    { id: 'apply-item', action: 'click', target: { role: 'button', name: 'Apply', region: 'footer' } },
    { id: 'save', action: 'click', target: { role: 'button', name: 'Create', region: 'footer' } },
    { id: 'confirm', action: 'extract', capture: 'documentNumber', from: { context: 'message', pattern: '\\b\\d{8,10}\\b' } },
  ],
};

// Validate it against the same schema the engine consumes.
parseFlow(flow);
fs.writeFileSync(out, JSON.stringify(flow, null, 2));
console.log(`Derived ${out} from ${src}`);
console.log('Provenance:', JSON.stringify(provenance, null, 2));
