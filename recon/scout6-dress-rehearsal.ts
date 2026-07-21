/**
 * Recon scout #6 — FULL dress rehearsal with discovered tenant values:
 * create draft → material item → fill everything → AAC=K → cost center from VH
 * → Apply → footer Create → observe WHERE the document number appears.
 * Writes a running log to recon/out/rehearsal.log (no output piping!).
 */
import { login, snap } from './lib';
import * as fs from 'fs';

const LOG = 'recon/out/rehearsal.log';
const log = (m: string) => { console.log(m); fs.appendFileSync(LOG, m + '\n'); };
const vis = (l: import('playwright').Locator) => l.locator('visible=true');

(async () => {
  fs.writeFileSync(LOG, '');
  const { browser, page } = await login();

  await page.getByText('Manage Purchase Requisitions - Professional').first().click();
  const createBtn = vis(page.getByRole('button', { name: /^Create$/ })).first();
  await createBtn.waitFor({ timeout: 60000 });
  await createBtn.click();
  await page.waitForURL(/DraftUUID/, { timeout: 30000 });
  await page.getByRole('heading', { name: /New Purchase Requisition/ }).waitFor({ timeout: 30000 });
  log('[1] draft created');

  await page.locator('button:visible[aria-haspopup="menu"]').filter({ hasText: 'Create' }).first().click();
  await page.locator('[role="menu"]:visible').getByRole('menuitem', { name: 'Material' }).click();
  await page.waitForURL(/to_PurchaseReqnItem/, { timeout: 30000 });
  await page.waitForTimeout(2500);
  log('[2] on item page');

  // Material = 1, commit with Enter, observe autofill
  const material = vis(page.getByLabel(/^Material:?$/)).first();
  await material.click(); await material.fill('1'); await material.press('Enter');
  await page.waitForTimeout(4000);
  const desc = await vis(page.getByLabel(/Item Description/)).first().inputValue().catch(() => '?');
  const mg = await vis(page.getByLabel(/Material Group/)).first().inputValue().catch(() => '?');
  const uom = await vis(page.getByLabel(/Unit of Measure/)).first().inputValue().catch(() => '?');
  log(`[3] material=1 committed → autofill: desc="${desc}" matGroup="${mg}" uom="${uom}"`);

  const plant = vis(page.getByLabel(/^Plant:?/)).first();
  await plant.click(); await plant.fill('1710'); await plant.press('Enter');
  await page.waitForTimeout(3000);
  log('[4] plant=1710 committed');

  const qty = vis(page.getByLabel(/^Quantity:?/)).first();
  await qty.click(); await qty.fill('10'); await qty.press('Enter');
  await page.waitForTimeout(1500);

  const date = vis(page.getByLabel(/^Delivery Date:?/)).first();
  await date.click(); await date.fill('12/31/2026'); await date.press('Enter');
  await page.waitForTimeout(1500);
  log('[5] qty=10, deliveryDate=12/31/2026');
  await snap(page, '50-filled-basics');

  // AAC = K (Cost Center)
  const aac = vis(page.getByLabel(/Account Assignment Category/)).first();
  await aac.click(); await aac.fill('K'); await aac.press('Enter');
  await page.waitForTimeout(4000);
  const ccFields = vis(page.getByLabel(/Cost Center/));
  log(`[6] AAC=K committed → visible Cost Center fields: ${await ccFields.count()}`);
  await snap(page, '51-after-aac-k');

  if (await ccFields.count()) {
    // open VH to discover a valid cost center
    const cc = ccFields.first();
    await cc.click();
    await page.keyboard.press('F4');
    await page.waitForTimeout(4000);
    const dlg = page.locator('[role="dialog"]:visible').last();
    if (await dlg.count()) {
      const go = dlg.getByRole('button', { name: /^(Go|Search)$/ });
      if (await go.count()) { await go.first().click(); await page.waitForTimeout(3000); }
      const rows = await dlg.locator('tr td, tr [role="gridcell"]').allInnerTexts();
      log(`[7] cost center VH rows: ${JSON.stringify(rows.slice(0, 24))}`);
      await snap(page, '52-cc-vh');
      // pick the first row
      const firstRow = dlg.locator('tbody tr, tr.sapMListTblRow').first();
      await firstRow.click().catch(async () => { await page.keyboard.press('Escape'); });
      await page.waitForTimeout(2500);
    }
    log(`[7b] cost center value now: "${await cc.inputValue().catch(() => '?')}"`);
  }
  await snap(page, '53-item-complete');

  // Apply item → back to header
  const apply = vis(page.getByRole('button', { name: /^Apply$/ })).first();
  if (await apply.count()) { await apply.click(); log('[8] Apply clicked'); }
  await page.waitForTimeout(4000);
  await snap(page, '54-after-apply');

  // Footer Create (save)
  const save = vis(page.getByRole('button', { name: /^Create$/ })).last();
  await save.waitFor({ timeout: 15000 });
  await save.click();
  log('[9] footer Create clicked — watching for success…');

  // Watch all plausible surfaces for 30s and log what happens
  for (let i = 1; i <= 15; i++) {
    await page.waitForTimeout(2000);
    const toast = await page.locator('.sapMMessageToast').allInnerTexts().catch(() => []);
    const dialog = await page.locator('[role="dialog"]:visible').allInnerTexts().catch(() => []);
    const heading = await page.locator('h1:visible, .sapUxAPObjectPageHeader:visible .sapMTitle').allInnerTexts().catch(() => []);
    const hash = page.url().split('#')[1]?.slice(0, 90);
    if (toast.length || dialog.length) {
      log(`t+${i * 2}s toast=${JSON.stringify(toast)} dialog=${JSON.stringify(dialog.map(d => d.slice(0, 200)))}`);
    }
    if (i % 3 === 0) log(`t+${i * 2}s hash=${hash} headings=${JSON.stringify(heading.slice(0, 3))}`);
  }
  await snap(page, '55-after-save');
  log('[done] final url: ' + page.url());

  await browser.close();
})();
