/** Probe v5: THE exact accessible name of the Items Create button, char by char. */
import { chromium } from 'playwright';
import * as fs from 'fs';
import { parseFlow } from '../src/extract/flow-schema';
import { executeFlow } from '../src/engine/executor';
import { login } from '../src/sap/auth';
import { config } from '../src/infra/config';

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await login(page, config.sap);
  const full = parseFlow(JSON.parse(fs.readFileSync('flows/create-purchase-requisition.flow.json', 'utf-8')));
  const cut = full.steps.findIndex((s) => s.id === 'create-draft');
  await executeFlow(page, { ...full, steps: full.steps.slice(0, cut + 1) }, full.data);

  const sub = page
    .locator('.sapUxAPObjectPageSubSection')
    .filter({ has: page.getByRole('heading', { name: /Items/ }) })
    .first();
  const btn = sub.getByRole('button', { name: /Create/i }).locator('visible=true').first();
  console.log('aria snapshot of button:');
  const snap = await btn.ariaSnapshot();
  console.log(JSON.stringify(snap));
  const m = snap.match(/"(.*)"/);
  if (m) {
    console.log('name char codes:', [...m[1]].map((c) => c.codePointAt(0)!.toString(16).padStart(4, '0')).join(' '));
  }
  console.log('outerHTML head:', (await btn.evaluate((el) => el.outerHTML.slice(0, 400))));
  await browser.close();
})();
