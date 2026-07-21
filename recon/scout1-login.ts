/**
 * Recon scout #1 — login + landing page discovery.
 * Loads SAP_BASE_URL, attempts login, reports what it sees at each stage.
 * Artifacts (screenshots, aria snapshots) go to recon/out/.
 */
import { chromium } from 'playwright';
import * as dotenv from 'dotenv';
import * as fs from 'fs';
dotenv.config();

const OUT = 'recon/out';
fs.mkdirSync(OUT, { recursive: true });

async function snap(page: import('playwright').Page, name: string) {
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
  const aria = await page.locator('body').ariaSnapshot().catch(() => '(aria snapshot failed)');
  fs.writeFileSync(`${OUT}/${name}.aria.yaml`, aria);
  console.log(`\n=== ${name} ===`);
  console.log('URL:', page.url());
  console.log('Title:', await page.title().catch(() => '?'));
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  // Log all main-frame navigations to observe redirects / hash routing
  page.on('framenavigated', f => {
    if (f === page.mainFrame()) console.log('[nav]', f.url());
  });

  console.log('Loading', process.env.SAP_BASE_URL);
  await page.goto(process.env.SAP_BASE_URL!, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => console.log('(networkidle timeout — page still busy)'));
  await snap(page, '01-initial');

  // Generic login attempt: find visible user/password fields
  const user = page.locator('input[type="text"]:visible, input[type="email"]:visible, input[name*="user" i]:visible').first();
  const pass = page.locator('input[type="password"]:visible').first();

  if (await pass.count()) {
    console.log('\nLogin form detected. Field attributes:');
    for (const [label, loc] of [['username', user], ['password', pass]] as const) {
      const attrs = await loc.evaluate(el => ({
        id: el.id, name: (el as HTMLInputElement).name,
        placeholder: (el as HTMLInputElement).placeholder,
        ariaLabel: el.getAttribute('aria-label'),
      })).catch(() => null);
      console.log(` ${label}:`, JSON.stringify(attrs));
    }
    await user.fill(process.env.SAP_USERNAME!);
    await pass.fill(process.env.SAP_PASSWORD!);
    await snap(page, '02-login-filled');

    const submit = page.locator('button[type="submit"]:visible, input[type="submit"]:visible, button:has-text("Log"), button:has-text("Sign"), #LOGIN_LINK').first();
    console.log('Submit control found:', await submit.count() > 0);
    await submit.click();
    await page.waitForLoadState('networkidle', { timeout: 45000 }).catch(() => console.log('(networkidle timeout after login)'));
    await snap(page, '03-after-login');
  } else {
    console.log('No password field visible — maybe already authenticated or different auth flow.');
  }

  // Report visible tiles/apps if we reached a launchpad
  const tiles = await page.locator('[role="listitem"], .sapMGT').allInnerTexts().catch(() => []);
  if (tiles.length) {
    console.log('\nVisible tiles/items (first 30):');
    tiles.slice(0, 30).forEach(t => console.log(' -', t.replace(/\s+/g, ' ').trim().slice(0, 80)));
  }

  await browser.close();
})();
