/** Probe v3: dump the real DOM ancestry of the Items-create button. */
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

  // all visible buttons whose text ~ Create
  const report = await page.evaluate(() => {
    const out: any[] = [];
    for (const b of Array.from(document.querySelectorAll('button, [role="button"]'))) {
      const el = b as HTMLElement;
      if (el.offsetParent === null) continue;
      const txt = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (!/^Create$/i.test(txt)) continue;
      const chain: string[] = [];
      let cur: HTMLElement | null = el;
      while (cur && chain.length < 14) {
        chain.push(
          `${cur.tagName.toLowerCase()}` +
            (cur.getAttribute('role') ? `[role=${cur.getAttribute('role')}]` : '') +
            (cur.getAttribute('aria-label') ? `[aria-label=${cur.getAttribute('aria-label')}]` : '') +
            (cur.className && typeof cur.className === 'string'
              ? `.${cur.className.split(/\s+/).slice(0, 2).join('.')}`
              : ''),
        );
        cur = cur.parentElement;
      }
      out.push({ id: el.id.split('--').pop(), ariaLabelledBy: el.getAttribute('aria-labelledby'), chain });
    }
    return out;
  });
  for (const r of report) {
    console.log(`\nBUTTON idTail=${r.id} labelledby=${r.ariaLabelledBy}`);
    r.chain.forEach((c: string, i: number) => console.log('  '.repeat(1) + '↑'.repeat(Math.min(i, 1)) + c));
  }
  await browser.close();
})();
