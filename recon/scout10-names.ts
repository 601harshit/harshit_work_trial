/** Probe v4: ground truth on accessible names + wrapper containment. */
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
  console.log('--- probing v4 ---');

  // 1. What buttons does Playwright see globally with /Create/i?
  const anyCreate = page.getByRole('button', { name: /Create/i }).locator('visible=true');
  const n = await anyCreate.count();
  console.log(`global visible buttons matching /Create/i: ${n}`);
  for (let i = 0; i < n; i++) {
    const b = anyCreate.nth(i);
    console.log(`  [${i}]`, JSON.stringify({
      idTail: (await b.getAttribute('id'))?.split('--').pop(),
      text: (await b.innerText()).trim(),
    }));
  }

  // 2. Wrapper containment: innermost wrapper w/ 'Items' heading
  const rx = /^\s*Items\s*$/i;
  const wrappers = page
    .locator('.sapUxAPObjectPageSubSection, .sapUxAPObjectPageSection, .sapUiForm, section, fieldset')
    .filter({ has: page.getByRole('heading', { name: rx }) });
  const wn = await wrappers.count();
  console.log(`wrappers containing anchored 'Items' heading: ${wn}`);
  for (let i = 0; i < wn; i++) {
    const w = wrappers.nth(i);
    console.log(`  [${i}]`, JSON.stringify(await w.evaluate((el) => ({ tag: el.tagName, cls: el.className.toString().slice(0, 80) }))),
      'createBtns:', await w.getByRole('button', { name: /Create/i }).locator('visible=true').count());
  }

  // 3. Heading 'Items' — where does it live?
  const h = page.getByRole('heading', { name: rx }).first();
  console.log('heading ancestry:', JSON.stringify(await h.evaluate((el) => {
    const chain: string[] = [];
    let cur: HTMLElement | null = el as HTMLElement;
    while (cur && chain.length < 10) {
      chain.push(cur.tagName.toLowerCase() + (cur.className && typeof cur.className === 'string' ? '.' + cur.className.split(/\s+/).slice(0, 2).join('.') : ''));
      cur = cur.parentElement;
    }
    return chain;
  })));

  await browser.close();
})();
