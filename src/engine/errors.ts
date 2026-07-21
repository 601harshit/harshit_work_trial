/** Failure artifacts rich enough to diagnose a run without re-running it. */
import type { Page } from 'playwright';
import type { Step, Target } from '../extract/flow-schema';
import * as fs from 'fs';
import * as path from 'path';

export class ResolutionError extends Error {
  constructor(
    public readonly target: Target,
    public readonly attempts: { strategy: string; visibleMatches: number }[],
  ) {
    super(
      `No unique visible element for target ${JSON.stringify(target)}. ` +
        `Tried: ${attempts.map((a) => `${a.strategy}→${a.visibleMatches}`).join(', ')}`,
    );
  }
}

export class StepError extends Error {
  constructor(
    public readonly step: Step,
    public readonly cause: unknown,
    public readonly screenshotPath?: string,
  ) {
    super(`Step "${step.id}" (${step.action}) failed: ${(cause as Error)?.message ?? cause}`);
  }
}

/** Capture screenshot + aria snapshot for post-mortem; never throws. */
export async function captureFailure(page: Page, stepId: string, outDir: string): Promise<string | undefined> {
  try {
    fs.mkdirSync(outDir, { recursive: true });
    const file = path.join(outDir, `FAIL-${stepId}.png`);
    await page.screenshot({ path: file, fullPage: false });
    const aria = await page.locator('body').ariaSnapshot().catch(() => '');
    fs.writeFileSync(path.join(outDir, `FAIL-${stepId}.aria.yaml`), aria);
    return file;
  } catch {
    return undefined;
  }
}
