/**
 * Recon scout #3 — inside the draft PR: explore the Items table's Create,
 * find out if item entry is inline or dialog-based, enumerate all fields.
 * Ends by discarding the draft to keep the tenant clean.
 */
import { login, snap, busyState } from './lib';

(async () => {
  const { browser, page } = await login();

  // Into the app + create draft (validated in scout2)
  await page.getByText('Manage Purchase Requisitions - Professional').first().click();
  const createBtn = page.getByRole('button', { name: /^Create$/ }).first();
  await createBtn.waitFor({ timeout: 30000 });
  await createBtn.click();
  await page.waitForURL(/DraftUUID/, { timeout: 30000 });
  await page.getByRole('heading', { name: /New Purchase Requisition/ }).waitFor({ timeout: 30000 });
  console.log('[ok] on draft object page');

  // The Items section toolbar has a "Create" (with dropdown arrow). Enumerate toolbar first.
  const itemsToolbar = page.locator('[id*="Item"][id*="Toolbar"], .sapMTB').filter({ hasText: 'Items' }).first();
  console.log('\n[items toolbar buttons]');
  // Find the Create control near the Items table specifically
  const tableCreates = page.getByRole('button', { name: /Create/ });
  console.log('buttons named ~Create:', await tableCreates.count());
  for (const b of await tableCreates.all()) {
    console.log(' -', JSON.stringify({
      text: (await b.innerText().catch(() => '')).trim(),
      aria: await b.getAttribute('aria-label'),
      id: await b.getAttribute('id'),
      haspopup: await b.getAttribute('aria-haspopup'),
    }));
  }

  // Click the Items-table Create: it is a menu button ("iCreatebutton"). Use visible filter —
  // the hidden ListReport view keeps its own Create button cached in the DOM!
  const itemCreate = page.locator('button:visible[aria-haspopup="menu"]').filter({ hasText: 'Create' }).first();
  console.log('\n[step] clicking Items Create (menu button)');
  await itemCreate.click();
  await page.waitForTimeout(1500);

  // Dump the opened menu
  const menu = page.locator('[role="menu"]:visible');
  if (await menu.count()) {
    console.log('[menu items]:', JSON.stringify(await menu.getByRole('menuitem').allInnerTexts()));
    // Pick the first/default entry (likely "Material Item" or similar)
    await menu.getByRole('menuitem').first().click();
  } else {
    console.log('no menu appeared');
  }
  await page.waitForTimeout(3000);

  const dialogCount = await page.locator('[role="dialog"]:visible').count();
  console.log('visible dialogs after click:', dialogCount, 'busy:', JSON.stringify(await busyState(page)));
  await snap(page, '20-after-item-create');

  if (dialogCount) {
    console.log('\n[dialog aria snapshot]');
    console.log(await page.locator('[role="dialog"]:visible').first().ariaSnapshot());
  }

  // Enumerate ALL visible input-ish controls with their accessible context
  console.log('\n[all visible inputs/comboboxes on screen]');
  const inputs = page.locator('input:visible, textarea:visible');
  for (const inp of await inputs.all()) {
    const info = await inp.evaluate((el) => {
      const labelledBy = el.getAttribute('aria-labelledby');
      const labelText = labelledBy
        ? labelledBy.split(' ').map(id => document.getElementById(id)?.textContent?.trim()).filter(Boolean).join(' | ')
        : null;
      return {
        role: el.getAttribute('role'),
        ariaLabel: el.getAttribute('aria-label'),
        labelledByText: labelText,
        placeholder: (el as HTMLInputElement).placeholder || null,
        value: (el as HTMLInputElement).value || null,
        idTail: el.id?.split('--').pop(),
        required: el.getAttribute('aria-required'),
        hasValueHelp: !!el.closest('.sapMInputVH'),
      };
    });
    console.log(' -', JSON.stringify(info));
  }

  // Clean up: discard the draft
  console.log('\n[cleanup] discarding draft');
  await page.getByRole('button', { name: /Discard Draft/ }).click().catch(e => console.log('discard click failed:', e.message));
  await page.waitForTimeout(1500);
  // Discard usually confirms via a popover/dialog button
  const confirm = page.locator('[role="dialog"]:visible, .sapMPopover:visible').getByRole('button', { name: /Discard/ });
  if (await confirm.count()) { await confirm.first().click(); console.log('confirmed discard'); }
  await page.waitForTimeout(2000);
  console.log('final url:', page.url().split('#')[1]);

  await browser.close();
})();
