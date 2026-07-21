/**
 * Recon scout #2 — open the Manage Purchase Requisitions app,
 * observe navigation/readiness, find + click Create, inspect what appears.
 */
import { login, snap, busyState } from './lib';

(async () => {
  const { browser, page } = await login();

  page.on('framenavigated', f => {
    if (f === page.mainFrame()) console.log('[nav]', f.url());
  });

  // --- Open the PR app from the launchpad tile ---
  console.log('\n[step] clicking PR tile');
  await page.getByText('Manage Purchase Requisitions - Professional', { exact: false }).first().click();

  // Watch how the app signals readiness: poll busy state + URL for a few seconds
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(1000); // recon-only polling, not for the real engine
    console.log(`t+${i + 1}s`, page.url().split('#')[1] ?? '', JSON.stringify(await busyState(page)));
  }
  await snap(page, '10-pr-app-list');

  // What buttons exist on this screen?
  const buttons = await page.getByRole('button').all();
  console.log(`\n[buttons] ${buttons.length} total; named ones:`);
  for (const b of buttons) {
    const name = (await b.getAttribute('aria-label')) ?? (await b.innerText().catch(() => ''));
    const id = await b.getAttribute('id');
    if (name?.trim()) console.log(` - "${name.trim().replace(/\s+/g, ' ')}"  id=${id}`);
  }

  // --- Find and click Create ---
  console.log('\n[step] clicking Create');
  const create = page.getByRole('button', { name: /^Create$/ }).first();
  console.log('Create button count:', await page.getByRole('button', { name: /^Create$/ }).count());
  await create.click();

  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(1000);
    const dialogs = await page.locator('[role="dialog"]:visible').count();
    console.log(`t+${i + 1}s`, page.url().split('#')[1] ?? '', 'dialogs:', dialogs, JSON.stringify(await busyState(page)));
  }
  await snap(page, '11-after-create');

  await browser.close();
})();
