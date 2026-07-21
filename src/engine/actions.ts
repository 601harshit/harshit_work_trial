/**
 * The closed verb table: our six semantic actions → Playwright primitives.
 * Verbs mirror Playwright names where a 1:1 primitive exists (click/fill/press);
 * openApp and extract are composites Fiori requires. Scope derivation lives in
 * the resolver (re-derived per polling tick — transient dialogs must not poison it).
 */
import type { Page } from 'playwright';
import type { Step } from '../extract/flow-schema';
import { resolve } from './resolver';
import { fioriIdle } from './ready';

export type ActionResult = { captured?: Record<string, string> };
type ActionFn = (page: Page, step: Step, value?: string) => Promise<ActionResult | void>;

export const ACTION_TABLE: Record<string, ActionFn> = {
  /** Launchpad tile → app: click the tile, wait for hash navigation, idle.
   *  App-render readiness is the step's readyWhen (polled), not our concern here. */
  async openApp(page, step) {
    // Already in an app (deep-linked past the launchpad)? The tile won't exist.
    const hash = page.url().split('#')[1] ?? '';
    if (hash && !hash.startsWith('Shell-home') && /[A-Za-z]+-[A-Za-z]+/.test(hash)) {
      await fioriIdle(page);
      return;
    }
    const tile = await resolve(page, step.target!);
    const before = page.url();
    await tile.click();
    // Wait for FLP to route away from the home hash into the app.
    await page
      .waitForURL((u) => u.toString() !== before && !u.hash.includes('Shell-home'), { timeout: 30_000 })
      .catch(() => {}); // readyWhen is the real gate — don't fail here on hash timing
    await fioriIdle(page);
  },

  async click(page, step) {
    const el = await resolve(page, step.target!);
    await el.click();
    if (step.thenMenu) {
      const menu = page.locator('[role="menu"]:visible').last();
      await menu.waitFor({ timeout: 10_000 });
      const item = await resolve(page, { role: 'menuitem', name: step.thenMenu }, { scope: menu, timeoutMs: 10_000 });
      await item.click();
    }
  },

  /** Focus → fill → optional Enter-commit (value-help validation round-trip). */
  async fill(page, step, value) {
    const el = await resolve(page, step.target!);
    await el.click();
    await el.fill(value ?? '');
    if (step.commit === 'enter') {
      await el.press('Enter');
      await fioriIdle(page); // validation may re-render neighboring fields
    } else if (step.commit === 'blur') {
      await el.press('Tab');
      await fioriIdle(page);
    }
  },

  /** Fiori ComboBox/Select: open the control, pick the option from the popup list. */
  async select(page, step, value) {
    const el = await resolve(page, step.target!);
    await el.click();
    const list = page.locator('[role="listbox"]:visible, .sapMSelectList:visible').last();
    await list.waitFor({ timeout: 10_000 });
    await list
      .locator('[role="option"], li')
      .filter({ hasText: new RegExp(`^\\s*${escapeForRx(value ?? '')}`, 'i') })
      .first()
      .click();
    await fioriIdle(page);
  },

  async press(page, step, value) {
    if (step.target) {
      await (await resolve(page, step.target)).press(value ?? 'Enter');
    } else {
      await page.keyboard.press(value ?? 'Enter');
    }
  },

  /**
   * Read the created-document evidence. Watches the places Fiori surfaces
   * success (toast / dialog / alert / object-page title) for the pattern.
   */
  async extract(page, step) {
    const pattern = step.from?.pattern ?? '\\b\\d{8,10}\\b';
    const handle = await page.waitForFunction(
      (pat) => {
        const rx = new RegExp(pat);
        const surfaces = [
          ...document.querySelectorAll('.sapMMessageToast'),
          ...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="alert"]'),
          ...document.querySelectorAll('.sapUxAPObjectPageHeader, .sapMTitle, h1, h2'),
        ];
        for (const el of surfaces) {
          const visible = (el as HTMLElement).offsetParent !== null || el.classList.contains('sapMMessageToast');
          if (!visible) continue;
          const m = el.textContent?.match(rx);
          if (m) return m[0];
        }
        return null;
      },
      pattern,
      { timeout: 60_000 },
    );
    const value = (await handle.jsonValue()) as string;
    return { captured: { [step.capture ?? 'value']: value } };
  },
};

function escapeForRx(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
