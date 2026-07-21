/**
 * Recon scout #4 — discover valid tenant data + observe value-help behavior:
 *  - open Material value help → list real materials
 *  - open Plant value help → list plants
 *  - set Account Assignment Category → check Cost Center field appears
 * Ends by discarding the draft (from the header page).
 */
import { login, snap } from './lib';

(async () => {
  const { browser, page } = await login();

  await page.getByText('Manage Purchase Requisitions - Professional').first().click();
  const createBtn = page.getByRole('button', { name: /^Create$/ }).first();
  await createBtn.waitFor({ timeout: 30000 });
  await createBtn.click();
  await page.waitForURL(/DraftUUID/, { timeout: 30000 });
  await page.getByRole('heading', { name: /New Purchase Requisition/ }).waitFor({ timeout: 30000 });

  // add material item (menu button)
  await page.locator('button:visible[aria-haspopup="menu"]').filter({ hasText: 'Create' }).first().click();
  await page.locator('[role="menu"]:visible').getByRole('menuitem', { name: 'Material' }).click();
  await page.waitForURL(/to_PurchaseReqnItem/, { timeout: 30000 });
  await page.waitForTimeout(2000);
  console.log('[ok] on item page');

  // ---- Material value help ----
  const materialInput = page.getByLabel(/^Material:?$/).locator("visible=true").first();
  await materialInput.click();
  await page.keyboard.press('F4'); // SAP value help key
  await page.waitForTimeout(4000);
  let dialog = page.locator('[role="dialog"]:visible').last();
  if (await dialog.count()) {
    console.log('\n[material value-help dialog opened]');
    // Try to trigger search to populate rows
    const go = dialog.getByRole('button', { name: /^(Go|Search)$/ });
    if (await go.count()) { await go.first().click(); await page.waitForTimeout(3000); }
    const cells = await dialog.locator('tr [role="gridcell"], tr td').allInnerTexts();
    console.log('[material rows sample]:', JSON.stringify(cells.slice(0, 30)));
    await snap(page, '30-material-vh');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1000);
  } else {
    console.log('no material VH dialog — F4 may not have worked');
    await snap(page, '30-material-vh-missing');
  }

  // ---- Plant value help ----
  const plantInput = page.getByLabel(/^Plant:?/).locator("visible=true").first();
  await plantInput.click();
  await page.keyboard.press('F4');
  await page.waitForTimeout(4000);
  dialog = page.locator('[role="dialog"]:visible').last();
  if (await dialog.count()) {
    const go = dialog.getByRole('button', { name: /^(Go|Search)$/ });
    if (await go.count()) { await go.first().click(); await page.waitForTimeout(3000); }
    const cells = await dialog.locator('tr [role="gridcell"], tr td').allInnerTexts();
    console.log('\n[plant rows sample]:', JSON.stringify(cells.slice(0, 20)));
    await snap(page, '31-plant-vh');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1000);
  }

  // ---- Account Assignment Category: what are the options? ----
  const aac = page.getByLabel(/Account Assignment Category/).locator("visible=true").first();
  await aac.click();
  await page.keyboard.press('F4');
  await page.waitForTimeout(3000);
  dialog = page.locator('[role="dialog"]:visible').last();
  const popover = page.locator('.sapMPopover:visible, [role="listbox"]:visible').last();
  if (await dialog.count()) {
    console.log('\n[AAC dialog]:', (await dialog.innerText()).slice(0, 500));
    await snap(page, '32-aac');
    await page.keyboard.press('Escape');
  } else if (await popover.count()) {
    console.log('\n[AAC popover options]:', JSON.stringify(await popover.locator('li').allInnerTexts()));
    await snap(page, '32-aac');
    await page.keyboard.press('Escape');
  } else {
    // maybe it's a plain input — type K (cost center) and commit
    await aac.fill('K');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(3000);
    console.log('\n[AAC] typed K + Enter');
  }

  // Does Cost Center field exist now / after setting K?
  await aac.fill('K');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(4000);
  const cc = page.getByLabel(/Cost Center/).locator("visible=true");
  console.log('\nCost Center fields visible after AAC=K:', await cc.count());
  await snap(page, '33-after-aac-k');

  // ---- cleanup: back to header, discard draft ----
  const backLink = page.locator('a').filter({ hasText: /^Purchase Requisition$/ }).first();
  if (await backLink.count()) await backLink.click();
  else await page.goBack();
  await page.waitForTimeout(3000);
  const discard = page.getByRole('button', { name: /Discard Draft/ }).first();
  if (await discard.count()) {
    await discard.click();
    await page.waitForTimeout(1000);
    const confirm = page.locator('[role="dialog"]:visible, .sapMPopover:visible').getByRole('button', { name: /^Discard$/ });
    if (await confirm.count()) await confirm.first().click();
    console.log('[cleanup] draft discarded');
    await page.waitForTimeout(2000);
  } else {
    console.log('[cleanup] discard button not found — draft left behind');
  }

  await browser.close();
})();
