/**
 * SAML login observed on this tenant:
 * base URL → redirect to accounts.cloud.sap IdP → j_username/j_password form
 * → SAML assertion POST back → launchpad at #Shell-home.
 */
import type { Page } from 'playwright';

export async function login(
  page: Page,
  opts: { baseUrl: string; username: string; password: string; landingHash?: string },
) {
  let outcome: 'login' | 'session' | 'timeout' = 'timeout';
  const password = page.locator('input[type="password"]:visible').first();

  // The tenant/IdP can be slow or transiently blank — two full attempts.
  for (let attempt = 1; attempt <= 3 && outcome === 'timeout'; attempt++) {
    if (attempt > 1) console.warn(`[auth] login attempt ${attempt - 1} timed out — retrying`);
    try {
      await page.goto(opts.baseUrl, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    } catch (e) {
      console.warn(`[auth] goto failed (${(e as Error).message.split('\n')[0]}) — will retry`);
      continue;
    }
    // Either we land on the IdP form, or an existing session skips straight to the launchpad.
    // NB: losing racers must not reject later — swallow their timeouts.
    outcome = await Promise.race([
      password
        .waitFor({ state: 'visible', timeout: 60_000 })
        .then(() => 'login' as const)
        .catch(() => 'timeout' as const),
      page
        .waitForURL(/#Shell-home/, { timeout: 60_000 })
        .then(() => 'session' as const)
        .catch(() => 'timeout' as const),
    ]);
  }
  if (outcome === 'timeout') throw new Error('Login page did not present a password field nor an active session');

  if (outcome === 'login') {
    await page.locator('#j_username').fill(opts.username);
    await password.fill(opts.password);
    await page.locator('button[type="submit"], #logOnFormSubmit').first().click();
  }

  // CRITICAL: the SAML assertion POST must complete before we navigate anywhere,
  // or hitting an app URL bounces us straight back to the IdP (measured: deep-link
  // landed on accounts.cloud.sap/saml2). Wait until we are back on the SAP tenant
  // origin (off the IdP) with the FLP shell present.
  const tenantHost = new URL(opts.baseUrl).host;
  await page
    .waitForURL((u) => u.host === tenantHost && u.pathname.includes('/ui'), { timeout: 120_000, waitUntil: 'commit' })
    .catch(() => {});
  await page.waitForFunction(() => !!(window as any).sap?.ushell?.Container, undefined, { timeout: 60_000 }).catch(() => {});

  // Deep-link bypass: navigate to the app INTENT via the FLP
  // CrossApplicationNavigation service. A raw `goto(url#intent)` only sets the
  // hash — it does NOT boot the app (measured: shell renders, content stays
  // blank). The FLP service triggers a proper app launch. Falls back to a hash
  // navigation if the service is unreachable.
  if (opts.landingHash) {
    const intent = opts.landingHash.replace(/^#/, '');
    for (let attempt = 1; attempt <= 3; attempt++) {
      const launched = await page
        .evaluate(async (shellHash) => {
          const C = (window as any).sap?.ushell?.Container;
          if (!C?.getServiceAsync) return false;
          const nav = await C.getServiceAsync('CrossApplicationNavigation');
          await Promise.resolve(nav.toExternal({ target: { shellHash } }));
          return true;
        }, intent)
        .catch(() => false);
      if (!launched) {
        // Fallback: hash navigation (older FLP or service unavailable).
        await page.evaluate((h) => { (window as any).location.hash = `#${h}`; }, intent).catch(() => {});
      }
      // App mounted = intent in hash AND a real app page container is visible
      // (NOT just the shell). This is the signal that was missing before.
      const mounted = await page
        .waitForFunction(
          (i) =>
            (window as any).location.hash.includes(i) &&
            !!document.querySelector('.sapFDynamicPage, .sapUxAPObjectPageLayout, .sapMPage:not(.sapUshellShell)'),
          intent,
          { timeout: 45_000 },
        )
        .then(() => true)
        .catch(() => false);
      if (mounted) {
        console.log(`[auth] launched app intent ${intent} (via ${launched ? 'FLP service' : 'hash fallback'})`);
        return;
      }
      console.warn(`[auth] app intent ${intent} did not mount (attempt ${attempt}) — retrying`);
    }
    throw new Error(`App intent ${intent} never mounted after 3 attempts`);
  }

  // We are logged in and on the launchpad. Do NOT reload — the page loads fine;
  // reloading only interrupts it. The FLP renderer signals readiness via the
  // ushell container; wait for that, plus a brief settle. The open-app step's
  // resolver then polls for the actual app tile — so we don't need to assert any
  // specific home content here.
  await page
    .waitForFunction(
      () => {
        const C = (window as any).sap?.ushell?.Container;
        return !!C && (typeof C.getRenderer !== 'function' || !!C.getRenderer());
      },
      undefined,
      { timeout: 90_000 },
    )
    .catch(() => {});
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  console.log('[auth] launchpad ready');
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The launchpad sometimes hangs on a blank shell (observed: header bar renders,
 * content area stays empty, no busy indicators). Wait for real content — any
 * app tile / list item — and reload once if it never arrives.
 */
async function launchpadContentReady(page: Page): Promise<void> {
  const content = page.locator('.sapMGT, .sapUshellTile, [role="listitem"]').first();
  try {
    await content.waitFor({ state: 'visible', timeout: 45_000 });
  } catch {
    console.warn('[auth] launchpad blank after 45s — reloading once');
    await page.reload({ waitUntil: 'commit' });
    await page.waitForURL(/#Shell-home/, { timeout: 60_000 }).catch(() => {});
    await content.waitFor({ state: 'visible', timeout: 60_000 });
  }
}
