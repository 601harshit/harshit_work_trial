/** Shared recon helpers: login + artifact dumping. */
import { chromium, Page, Browser } from 'playwright';
import * as dotenv from 'dotenv';
import * as fs from 'fs';
dotenv.config();

export const OUT = 'recon/out';
fs.mkdirSync(OUT, { recursive: true });

export async function snap(page: Page, name: string) {
  await page.screenshot({ path: `${OUT}/${name}.png` });
  const aria = await page.locator('body').ariaSnapshot().catch(() => '(aria snapshot failed)');
  fs.writeFileSync(`${OUT}/${name}.aria.yaml`, aria);
  console.log(`\n=== ${name} ===  url: ${page.url()}`);
}

/** Login via the SAML IdP form and land on the launchpad. */
export async function login(): Promise<{ browser: Browser; page: Page }> {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(process.env.SAP_BASE_URL!, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const pass = page.locator('input[type="password"]:visible').first();
  await pass.waitFor({ timeout: 30000 }).catch(() => {});
  if (await pass.count()) {
    await page.locator('#j_username').fill(process.env.SAP_USERNAME!);
    await pass.fill(process.env.SAP_PASSWORD!);
    await page.locator('button[type="submit"], #logOnFormSubmit').first().click();
  }
  // Launchpad ready = the search shell control or an app tile is visible; networkidle never settles.
  await page.waitForURL(/#Shell-home/, { timeout: 60000 });
  await page.getByText('Manage Purchase Requisitions').first().waitFor({ timeout: 60000 });
  console.log('[login] launchpad ready:', page.url());
  return { browser, page };
}

/** Dump any visible busy indicators / blocked layers right now. */
export async function busyState(page: Page) {
  return page.evaluate(() => ({
    localBusy: document.querySelectorAll('.sapUiLocalBusyIndicator').length,
    blockLayer: document.querySelectorAll('.sapUiBlLy, .sapUiBLy').length,
    busyDialog: document.querySelectorAll('.sapMBusyDialog').length,
  }));
}
