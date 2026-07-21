/**
 * STAGE 1: input video → flow.json. One Gemini call, schema-enforced output.
 * Runs once per video; the saved artifact is what execution consumes.
 */
import { GoogleGenAI } from '@google/genai';
import * as fs from 'fs';
import * as path from 'path';
import { parseFlow, Flow, ACTIONS } from './flow-schema';
import { EXTRACTION_PROMPT } from './prompts';
import { config } from '../infra/config';

/**
 * Deterministic parameterization: hoist any inline literal value on a
 * fill/select step into the `data` map, replacing it with a {{key}} reference.
 *
 * WHY deterministic, not prompt-driven: the model reliably TRANSCRIBES the
 * value (that's a perception task it's good at) but unreliably PARAMETERIZES it
 * (splitting value→data+placeholder is a formatting contract it drifts on —
 * observed: it inlined "TG11"/"10"/"15.49" instead of populating data). The
 * value/data split is the one property we can guarantee in code, so we do —
 * making the dataset-swap feature independent of model compliance.
 */
export function hoistValuesToData(flow: Flow): Flow {
  const data: Record<string, string> = { ...flow.data };
  const used = new Set(Object.keys(data));

  const keyFor = (stepId: string): string => {
    // step id "fill-material-search" → "materialSearch"
    const base =
      stepId
        .replace(/^(fill|select|set|enter|type)[-_]?/i, '')
        .replace(/[-_](step|field|input)$/i, '')
        .replace(/[-_](\w)/g, (_, c) => c.toUpperCase())
        .replace(/[^a-zA-Z0-9]/g, '') || 'value';
    let key = base;
    for (let i = 2; used.has(key); i++) key = `${base}${i}`;
    used.add(key);
    return key;
  };

  const steps = flow.steps.map((s) => {
    if ((s.action !== 'fill' && s.action !== 'select') || s.value === undefined) return s;
    if (/^\{\{\w+\}\}$/.test(s.value)) return s; // already a reference
    const key = keyFor(s.id);
    data[key] = s.value;
    return { ...s, value: `{{${key}}}` };
  });

  return { ...flow, data, steps };
}

/**
 * Semantic lint beyond the schema: things a *correct* transcription can't do.
 * Violations are fed back to the model for one repair round. Runs AFTER
 * hoisting, so value/data-split issues are already resolved deterministically —
 * what remains here are genuine transcription errors the model must fix.
 */
export function validateSemantics(flow: Flow): string[] {
  const problems: string[] = [];
  for (const s of flow.steps) {
    if (s.action === 'click' && s.value) problems.push(`step "${s.id}": click must not carry a value`);
    if (s.action === 'fill' && !s.value) problems.push(`step "${s.id}": fill must have a value`);
    if (s.action === 'fill' && !s.target) problems.push(`step "${s.id}": fill must have a target`);
    const refs = (s.value?.match(/\{\{(\w+)\}\}/g) ?? []).map((m) => m.slice(2, -2));
    for (const r of refs) if (!(r in flow.data)) problems.push(`step "${s.id}": {{${r}}} missing from data`);
  }
  const last = flow.steps[flow.steps.length - 1];
  if (last.action !== 'extract') problems.push('the final step must be an extract capturing the document number');
  const extraExtracts = flow.steps.slice(0, -1).filter((s) => s.action === 'extract');
  // mid-flow extracts are allowed (e.g. noting the PR number when it first appears) but flag orphans:
  for (const e of extraExtracts) if (!e.capture) problems.push(`step "${e.id}": extract without capture name`);
  return problems;
}

/** JSON Schema mirror of flow-schema.ts (Gemini structured output). */
const TARGET_SCHEMA = {
  type: 'object',
  properties: {
    role: { type: 'string' },
    name: { type: 'string' },
    label: { type: 'string' },
    text: { type: 'string' },
    section: { type: 'string' },
    region: { type: 'string', enum: ['footer', 'header', 'dialog'] },
  },
} as const;

const RESPONSE_SCHEMA = {
  type: 'object',
  required: ['flow', 'data', 'steps'],
  properties: {
    flow: { type: 'string' },
    description: { type: 'string' },
    data: { type: 'object', additionalProperties: { type: 'string' } },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'action'],
        properties: {
          id: { type: 'string' },
          action: { type: 'string', enum: [...ACTIONS] },
          target: TARGET_SCHEMA,
          value: { type: 'string' },
          commit: { type: 'string', enum: ['enter', 'blur'] },
          thenMenu: { type: 'string' },
          readyWhen: TARGET_SCHEMA,
          capture: { type: 'string' },
          from: {
            type: 'object',
            properties: {
              context: { type: 'string', enum: ['message', 'title', 'page'] },
              pattern: { type: 'string' },
            },
          },
        },
      },
    },
  },
} as const;

export async function extractFlow(videoPath: string): Promise<Flow> {
  const ai = new GoogleGenAI({ apiKey: config.gemini.apiKey });

  console.log(`[extract] uploading ${videoPath} …`);
  const MIME: Record<string, string> = {
    '.mov': 'video/quicktime', '.mp4': 'video/mp4', '.webm': 'video/webm', '.avi': 'video/x-msvideo',
  };
  const ext = path.extname(videoPath).toLowerCase();
  let file = await ai.files.upload({
    file: videoPath,
    config: { mimeType: MIME[ext] ?? 'video/mp4' },
  });
  while (file.state === 'PROCESSING') {
    await new Promise((r) => setTimeout(r, 3_000));
    file = await ai.files.get({ name: file.name! });
  }
  if (file.state !== 'ACTIVE') throw new Error(`Video upload failed: state=${file.state}`);

  // SINGLE Gemini call. The model does perception only; everything structural
  // is fixed deterministically afterwards (no second model round-trip).
  console.log(`[extract] asking ${config.gemini.model} …`);
  const res = await ai.models.generateContent({
    model: config.gemini.model,
    contents: [
      { fileData: { fileUri: file.uri!, mimeType: file.mimeType! } },
      { text: EXTRACTION_PROMPT },
    ],
    config: { responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA as any, temperature: 0 },
  });

  let flow = parseFlow(JSON.parse(res.text!)); // zod: schema-level validation
  flow = sanitizeFlow(flow); // deterministic structural cleanup
  flow = hoistValuesToData(flow); // deterministic value→data parameterization

  const problems = validateSemantics(flow);
  if (problems.length) console.warn(`[extract] residual notes (non-fatal):\n - ${problems.join('\n - ')}`);
  return flow;
}

/**
 * Deterministic structural cleanup of the model's output — the kind of fixes a
 * repair round would make, done in code so we need only ONE Gemini call:
 *   - a `click`/`openApp` must not carry a value (only fill/select type text) → drop it
 *   - a `fill` with no value is not a real fill → coerce to a `click`
 */
export function sanitizeFlow(flow: Flow): Flow {
  const steps = flow.steps.map((s) => {
    if ((s.action === 'click' || s.action === 'openApp' || s.action === 'press') && s.value !== undefined) {
      const { value, ...rest } = s;
      return rest;
    }
    if (s.action === 'fill' && (s.value === undefined || s.value === '')) {
      return { ...s, action: 'click' as const, value: undefined };
    }
    return s;
  });
  return { ...flow, steps };
}

/**
 * Save with a STABLE filename (default "extracted.flow.json") so downstream
 * steps and reviewers always know where the output is — Gemini's chosen flow
 * name varies per run and must not drive the path. The model's name is kept
 * inside the JSON (`flow` field) for reference.
 */
export function saveFlow(flow: Flow, dir = 'flows', basename = 'extracted'): { flowPath: string; dataPath: string } {
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync('data', { recursive: true });
  const flowPath = path.join(dir, `${basename}.flow.json`);
  const dataPath = path.join('data', 'default.json');
  fs.writeFileSync(flowPath, JSON.stringify(flow, null, 2));
  fs.writeFileSync(dataPath, JSON.stringify(flow.data, null, 2));
  return { flowPath, dataPath };
}
