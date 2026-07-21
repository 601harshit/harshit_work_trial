/**
 * Recon scout #7 — first real ENGINE run (dogfood): execute the provisional flow
 * through set-account-assignment via the actual executor, then ad-hoc: open the
 * Cost Center value help to discover valid values.
 */
import { chromium } from 'playwright';
import * as fs from 'fs';
import { parseFlow } from '../src/extract/flow-schema';
import { executeFlow } from '../src/engine/executor';
import { login } from '../src/sap/auth';
import { config } from '../src/infra/config';

const LOG = 'recon/out/scout7.log';
const log = (m: string) => { console.log(m); fs.appendFileSync(LOG, m + '\n'); };

(async () => {
  fs.writeFileSync(LOG, '');
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  await login(page, config.sap);
  log('[auth] ok');

  const full = parseFlow(JSON.parse(fs.readFileSync('flows/create-purchase-requisition.flow.json', 'utf-8')));
  // truncate: run only up to set-account-assignment
  const cut = full.steps.findIndex((s) => s.id === 'set-account-assignment');
  const flow = { ...full, steps: full.steps.slice(0, cut + 1) };

  const result = await executeFlow(page, flow, full.data, { failureDir: 'recon/out', log });
  log('[engine] partial flow OK: ' + JSON.stringify(result.steps.map((s) => `${s.id}:${s.ms}ms`)));

  // ---- ad-hoc: discover Cost Center values via value help ----
  // Resolve through the ENGINE resolver so the lazy-render scroll-sweep gets dogfooded.
  const { resolve } = await import('../src/engine/resolver');
  const cc = await resolve(page, { label: 'Cost Center' }, { timeoutMs: 45_000 });
  log('[cc] resolved via engine resolver (scroll-sweep path)');
  await cc.click();
  await page.keyboard.press('F4');
  await page.waitForTimeout(4000);
  const dlg = page.locator('[role="dialog"]:visible').last();
  if (await dlg.count()) {
    const go = dlg.getByRole('button', { name: /^(Go|Search)$/ });
    if (await go.count()) { await go.first().click(); await page.waitForTimeout(3000); }
    const rows = await dlg.locator('tr td, tr [role="gridcell"]').allInnerTexts();
    log('[cc-vh rows] ' + JSON.stringify(rows.slice(0, 30)));
    await page.screenshot({ path: 'recon/out/60-cc-vh.png' });
  } else {
    log('[cc-vh] no dialog opened');
    await page.screenshot({ path: 'recon/out/60-cc-vh-missing.png' });
  }

  await browser.close();
})();
