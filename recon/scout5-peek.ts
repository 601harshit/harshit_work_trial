/** Peek: what does the PR app look like right now (leftover drafts?) */
import { login, snap } from './lib';

(async () => {
  const { browser, page } = await login();
  await page.getByText('Manage Purchase Requisitions - Professional').first().click();
  await page.waitForURL(/PurchaseRequisition-maintain/, { timeout: 30000 });
  await page.waitForTimeout(8000);
  await snap(page, '40-pr-app-now');
  const buttons = await page.locator('button:visible').allInnerTexts();
  console.log('[visible buttons]:', JSON.stringify(buttons.filter(Boolean).slice(0, 30)));
  const dialogs = page.locator('[role="dialog"]:visible');
  if (await dialogs.count()) console.log('[dialog present]:', (await dialogs.last().innerText()).slice(0, 400));
  await browser.close();
})();
