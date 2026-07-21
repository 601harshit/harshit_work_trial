/** Probe v2: test every arm of the section-narrowing chain on the draft page. */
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
  console.log('[ok] on draft page — probing v2');

  const rx = /^\s*Items\s*$/i;
  const t = async (label: string, c: Promise<number>) => console.log(label.padEnd(64), await c);

  await t('heading rx anchored', page.getByRole('heading', { name: rx }).count());
  const wrapper = page.locator('.sapUxAPObjectPageSection, .sapUiForm, section, fieldset')
    .filter({ has: page.getByRole('heading', { name: rx }) });
  await t('wrapper (.sapUxAPObjectPageSection…) w/ anchored heading', wrapper.count());
  await t('  wrapper → button fuzzy Create', wrapper.first().getByRole('button', { name: /^\s*Create\s*$/ }).count());
  const toolbar = page.getByRole('toolbar', { name: rx });
  await t('toolbar name=Items', toolbar.count());
  await t('  toolbar → button fuzzy Create', toolbar.first().getByRole('button', { name: /^\s*Create\s*$/ }).count());
  const region = page.getByRole('region', { name: rx });
  await t('region name=Items', region.count());

  const chain = wrapper.or(toolbar).or(region).first();
  await t('chain .first() self', chain.count());
  await t('  chain → button fuzzy Create', chain.getByRole('button', { name: /^\s*Create\s*$/ }).count());

  // what IS chain.first()? dump its tag+class
  const info = await chain.evaluate((el) => ({ tag: el.tagName, cls: el.className.slice(0, 120), aria: el.getAttribute('aria-label') })).catch((e) => String(e));
  console.log('chain first =', JSON.stringify(info));

  // and section-related classes present on the page at all:
  const classes = await page.evaluate(() =>
    Array.from(new Set(Array.from(document.querySelectorAll('[class*="Section"], [class*="section"]')).flatMap((e) =>
      Array.from(e.classList).filter((c) => /section/i.test(c))))).slice(0, 20),
  );
  console.log('section-ish classes on page:', JSON.stringify(classes));

  await browser.close();
})();
