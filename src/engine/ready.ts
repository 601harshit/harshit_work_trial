/**
 * Fiori readiness signals — measured during recon, not assumed:
 *  - `networkidle` NEVER fires (launchpad tiles poll forever)  → unusable.
 *  - A busy indicator lives PERMANENTLY in the hidden cached ListReport view
 *    → only *visible* busy elements may count.
 * Readiness = zero visible busy indicators + (best-effort) UI5 core not dirty.
 * No arbitrary sleeps: bounded polling on explicit conditions only.
 */
import type { Page } from 'playwright';

const BUSY_SELECTORS = [
  '.sapUiLocalBusyIndicator',
  '.sapMBusyDialog',
  '.sapUiBLy',
  '.sapUiBlLy',
].join(', ');

export async function fioriIdle(page: Page, timeout = 20_000): Promise<void> {
  // 1. No visible busy indicator (offsetParent check ≈ :visible, cheap in-page).
  //    BEST-EFFORT: idle is a readiness *optimization*, never a correctness gate —
  //    the real gates are resolver uniqueness + Playwright actionability + readyWhen.
  //    A list page can hold a busy indicator open indefinitely (awaiting a Go/filter),
  //    so a timeout here must let the step proceed, not fail the whole run.
  await page
    .waitForFunction(
      (sel) =>
        !Array.from(document.querySelectorAll(sel)).some(
          (el) => (el as HTMLElement).offsetParent !== null,
        ),
      BUSY_SELECTORS,
      { timeout },
    )
    .catch(() => {
      /* proceed — downstream resolution/actionability will wait as needed */
    });

  // 2. Best-effort: ask UI5 itself whether a re-render is pending.
  //    Not all tenants expose this — failure here is not a readiness failure.
  await page
    .waitForFunction(
      () => {
        const core = (window as any).sap?.ui?.getCore?.();
        return !core || typeof core.getUIDirty !== 'function' || !core.getUIDirty();
      },
      undefined,
      { timeout: 5_000 },
    )
    .catch(() => {});
}
