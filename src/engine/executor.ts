/**
 * Top-level interpreter: deliberately boring.
 * For each step: idle → scope → interpolate → dispatch → verify postcondition.
 * All intelligence lives in the named modules this loop calls.
 */
import type { Page } from 'playwright';
import type { Flow, Step } from '../extract/flow-schema';
import { ACTION_TABLE } from './actions';
import { fioriIdle } from './ready';
import { resolve } from './resolver';
import { StepError, captureFailure } from './errors';

export interface StepResult {
  id: string;
  action: string;
  ok: boolean;
  ms: number;
}

export interface RunResult {
  steps: StepResult[];
  captured: Record<string, string>;
}

export async function executeFlow(
  page: Page,
  flow: Flow,
  data: Record<string, string>,
  opts: { failureDir?: string; log?: (msg: string) => void } = {},
): Promise<RunResult> {
  const log = opts.log ?? ((m) => console.log(m));
  const results: StepResult[] = [];
  const captured: Record<string, string> = {};

  for (const step of flow.steps) {
    const started = Date.now();
    log(`▶ [${step.id}] ${step.action} ${step.target ? JSON.stringify(step.target) : ''}`);
    try {
      await fioriIdle(page);
      const value = interpolate(step.value, data);

      const out = await ACTION_TABLE[step.action](page, step, value);
      if (out?.captured) Object.assign(captured, out.captured);

      if (step.readyWhen) {
        await fioriIdle(page);
        // 60s: measured — first app render after openApp can exceed 30s on
        // this tenant (a prior passing run cleared it with <2s to spare).
        const post = await resolve(page, step.readyWhen, { timeoutMs: 60_000 });
        await post.waitFor({ state: 'visible', timeout: 30_000 });
      }

      const ms = Date.now() - started;
      results.push({ id: step.id, action: step.action, ok: true, ms });
      log(`  ✓ ${ms}ms`);
    } catch (cause) {
      const shot = opts.failureDir ? await captureFailure(page, step.id, opts.failureDir) : undefined;
      results.push({ id: step.id, action: step.action, ok: false, ms: Date.now() - started });
      throw new StepError(step, cause, shot);
    }
  }
  return { steps: results, captured };
}

/** {{key}} → data[key]; missing keys fail BEFORE touching the page. */
export function interpolate(value: string | undefined, data: Record<string, string>): string | undefined {
  if (value === undefined) return undefined;
  return value.replace(/\{\{(\w+)\}\}/g, (_, k) => {
    if (!(k in data)) throw new Error(`Dataset is missing value for {{${k}}}`);
    return data[k];
  });
}
