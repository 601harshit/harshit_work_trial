/** Probe: page state after AAC=K — did the Cost Center field appear? */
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
  const cut = full.steps.findIndex((s) => s.id === 'set-account-assignment');
  await executeFlow(page, { ...full, steps: full.steps.slice(0, cut + 1) }, full.data);
  await page.waitForTimeout(4000);
  await page.screenshot({ path: 'recon/out/70-after-aac.png', fullPage: false });

  // field states
  for (const label of ['Material', 'Plant', 'Quantity', 'Delivery Date', 'Account Assignment Category', 'Item Description', 'Unit of Measure']) {
    const inp = page.getByLabel(new RegExp(`^\\s*${label}`, 'i')).locator('visible=true').first();
    const val = await inp.inputValue().catch(() => '(n/a)');
    const invalid = await inp.getAttribute('aria-invalid').catch(() => null);
    console.log(`${label.padEnd(30)} value="${val}" invalid=${invalid}`);
  }
  // any label containing Cost?
  const costLabels = await page.locator('label:visible, .sapMLabel:visible').filter({ hasText: /cost/i }).allInnerTexts();
  console.log('labels containing "cost":', JSON.stringify(costLabels));
  // value-state error messages?
  const errs = await page.locator('.sapMValueStateMessage:visible, [id$="-message"]:visible').allInnerTexts().catch(() => []);
  console.log('value-state messages:', JSON.stringify(errs));
  await browser.close();
})();
