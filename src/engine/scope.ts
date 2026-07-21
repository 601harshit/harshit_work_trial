/**
 * Search-root selection. Fiori mounts dialogs/popovers OUTSIDE the app's DOM
 * subtree and keeps previous views cached (hidden) in the DOM — so both
 * "where to search" and "visible only" are load-bearing decisions.
 */
import type { Locator, Page } from 'playwright';
import type { Target } from '../extract/flow-schema';

/** Topmost visible dialog wins; otherwise the whole page. */
export async function activeScope(page: Page): Promise<Locator> {
  const dialogs = page.locator('[role="dialog"]:visible, [role="alertdialog"]:visible');
  const n = await dialogs.count();
  if (n > 0) return dialogs.nth(n - 1); // last = topmost in Fiori's popup stack
  return page.locator('body');
}

/** Apply target-level narrowing hints (region/section) inside the active scope. */
export async function narrow(scope: Locator, target: Target): Promise<Locator> {
  let s = scope;
  if (target.region === 'footer') {
    s = s.locator('.sapMPageFooter, .sapUxAPObjectPageFooter, .sapMFooter-CTX, footer, .sapMIBar[class*="Footer"]');
  } else if (target.region === 'header') {
    s = s.locator('header, .sapUxAPObjectPageHeader, .sapMPageHeader, .sapFShellBar');
  } else if (target.region === 'dialog') {
    // caller wants a dialog even if activeScope already returned body
    s = s.page().locator('[role="dialog"]:visible').last();
  }
  if (target.section) {
    // Anchored: "Items" must not match "Limit Items" (invisible-char tolerant).
    const rx = anchored(target.section);
    // MEASURED Fiori reality: the a11y tree ("region Items" > toolbar > button)
    // does NOT mirror DOM containment — section content is reparented, and the
    // named toolbar is separate from the table toolbar that holds the buttons.
    // The reliable DOM ancestor is the SubSection/Section wrapper that contains
    // the section heading. Pick the INNERMOST such wrapper (matches are listed
    // outermost→innermost in DOM order).
    const wrappers = s
      .locator(
        '.sapUxAPObjectPageSubSection, .sapUxAPObjectPageSection, .sapUiForm, section, fieldset',
      )
      .filter({ has: s.page().getByRole('heading', { name: rx }) });
    const n = await wrappers.count();
    if (n > 0) return wrappers.nth(n - 1);
    // Fallbacks when no wrapper matched (e.g. dialogs, freeform layouts):
    const toolbar = s.getByRole('toolbar', { name: rx });
    if (await toolbar.count()) return toolbar.first();
    const region = s.getByRole('region', { name: rx });
    if (await region.count()) return region.first();
    // Last resort: leave scope unnarrowed — resolver uniqueness will catch ambiguity.
  }
  return s;
}

export function escapeRx(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Invisible padding Fiori sneaks into accessible names: <bdi> bidi isolates
 * (U+2066–U+2069), zero-width chars, NBSP variants — and, crucially, SAP
 * icon-font glyphs from the Private Use Area (U+E000–U+F8FF): the Items
 * "Create" menu-button's accessible name is literally "Create " (the
 * dropdown-arrow glyph). Measured with char-code probing after anchored
 * matching silently returned 0. Anchors must tolerate all of these — they are
 * imperceptible in a video AND in most logs.
 */
const PAD = '[\\s\\u200B-\\u200F\\u2028\\u2029\\u2060-\\u206F\\uFEFF\\uE000-\\uF8FF]';

/** Anchored, case-insensitive match on the human-visible text. */
export function anchored(text: string, allowSuffix = false): RegExp {
  const suffix = allowSuffix ? `${PAD}*[:*]?` : '';
  return new RegExp(`^${PAD}*${escapeRx(text)}${suffix}${PAD}*$`, 'i');
}
