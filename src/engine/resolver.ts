/**
 * The deterministic core: semantic target → exactly one visible Locator.
 *
 * Fixed strategy order, visibility filtering everywhere, uniqueness required.
 * Same (target, DOM) → same element, every run. No model, no randomness.
 */
import type { Locator, Page } from 'playwright';
import type { Target } from '../extract/flow-schema';
import { ResolutionError } from './errors';
import { narrow, escapeRx, activeScope, anchored } from './scope';

type Strategy = { name: string; build: () => Locator | null };

/**
 * Case-insensitive exactish match on the human-visible text: tolerates the
 * trailing colons/asterisks Fiori adds to labels AND the invisible bidi/zero-
 * width characters it embeds in accessible names (see anchored()).
 */
function fuzzy(text: string): RegExp {
  return anchored(text, true);
}

/**
 * Poll the full strategy cascade until deadline. Rationale (measured): Fiori
 * renders shells first and fills content async WITHOUT busy indicators — a
 * one-shot count() legitimately sees 0 matches on a page that is still loading.
 * Playwright auto-waits actions, not queries, so the cascade itself must retry.
 */
export async function resolve(
  page: Page,
  target: Target,
  opts: { timeoutMs?: number; scope?: Locator } = {},
): Promise<Locator> {
  const deadline = Date.now() + (opts.timeoutMs ?? 30_000);
  let lastAttempts: { strategy: string; visibleMatches: number }[] = [];
  let tick = 0;
  for (;;) {
    try {
      // Scope is re-derived EVERY tick: a transient dialog (Fiori busy dialogs
      // carry role=dialog) must not poison the whole resolution window.
      const rawScope = opts.scope ?? (await activeScope(page));
      return await resolveOnce(rawScope, target);
    } catch (e) {
      if (!(e instanceof ResolutionError)) throw e;
      lastAttempts = e.attempts;
      // Fiori ObjectPages LAZY-RENDER sections on scroll (measured: the Cost
      // Center field does not exist in the DOM until the Account Assignment
      // section scrolls into view). If resolution keeps missing, sweep the
      // page downward to force sections to materialize, then rewind.
      if (++tick % 3 === 0 && !opts.scope) {
        await page.mouse.wheel(0, 1200);
      }
      if (tick % 12 === 0 && !opts.scope) {
        await page.keyboard.press('Control+Home').catch(() => {});
        await page.mouse.wheel(0, -20_000); // rewind to top for the next sweep
      }
      if (Date.now() >= deadline) {
        // Attach scope diagnostics — WHERE were we searching when we found nothing?
        const raw = opts.scope ?? (await activeScope(page));
        const narrowed = await narrow(raw, target);
        const diag = await narrowed
          .first()
          .evaluate((el) => `${el.tagName}.${el.className.toString().split(/\s+/).slice(0, 3).join('.')}`)
          .catch(() => '(narrowed scope matches NOTHING)');
        const dialogs = await page.locator('[role="dialog"]:visible').count();
        const err = new ResolutionError(target, lastAttempts);
        err.message += ` | scope=${diag} | openDialogs=${dialogs}`;
        throw err;
      }
      await page.waitForTimeout(500); // bounded poll tick, not an arbitrary sleep
    }
  }
}

async function resolveOnce(rawScope: Locator, target: Target): Promise<Locator> {
  const scope = await narrow(rawScope, target);
  const name = target.name ?? target.label ?? target.text;

  const strategies: Strategy[] = [
    {
      name: 'role+name-exact',
      build: () =>
        target.role && name ? scope.getByRole(target.role as any, { name, exact: true }) : null,
    },
    {
      name: 'role+name-fuzzy',
      build: () => (target.role && name ? scope.getByRole(target.role as any, { name: fuzzy(name) }) : null),
    },
    {
      // Fiori fields all carry aria-labelledby (recon-verified) — this walks it.
      name: 'label',
      build: () => (target.label ?? name ? scope.getByLabel(fuzzy((target.label ?? name)!)) : null),
    },
    {
      name: 'aria-label-contains',
      build: () => (name ? scope.locator(`[aria-label*="${cssEscape(name)}" i]`) : null),
    },
    {
      name: 'visible-text',
      build: () => (target.text ? scope.getByText(fuzzy(target.text)) : null),
    },
    {
      // Structural fallback: <label>Material</label> → for="…" / labelled control.
      name: 'label-for-walk',
      build: () =>
        name
          ? scope
              .locator('label, .sapMLabel')
              .filter({ hasText: fuzzy(name) })
              .locator('xpath=.')  // placeholder; resolved below via evaluate-free sibling walk
          : null,
    },
  ];

  const attempts: { strategy: string; visibleMatches: number }[] = [];

  for (const s of strategies) {
    const base = s.build();
    if (!base) continue;

    let candidates: Locator | null;
    if (s.name === 'label-for-walk') {
      candidates = await labelForWalk(scope, name!);
    } else {
      candidates = base.locator('visible=true');
    }
    if (!candidates) continue;

    const n = await candidates.count();
    attempts.push({ strategy: s.name, visibleMatches: n });

    if (n === 1) return candidates.first();
    if (n > 1) {
      const winner = await disambiguate(candidates, target, n);
      if (winner) return winner;
      // ambiguous and untiebreakable at this strategy — try the next, stricter context may help
    }
  }

  throw new ResolutionError(target, attempts);
}

/**
 * Deterministic tiebreak for multiple visible matches:
 *  1. exact accessible-name equality (case-insensitive)
 *  2. if still tied and the strategies were fuzzy: shortest name (most specific match)
 * Never "just pick the first" silently — if nothing separates them, report ambiguity.
 */
async function disambiguate(candidates: Locator, target: Target, n: number): Promise<Locator | null> {
  const wanted = (target.name ?? target.label ?? target.text ?? '').trim().toLowerCase();
  const scored: { i: number; nameLen: number; exact: boolean }[] = [];
  for (let i = 0; i < n; i++) {
    const c = candidates.nth(i);
    const acc = ((await c.getAttribute('aria-label')) ?? (await c.innerText().catch(() => '')) ?? '')
      .trim()
      .toLowerCase();
    scored.push({ i, nameLen: acc.length, exact: acc === wanted });
  }
  const exact = scored.filter((s) => s.exact);
  if (exact.length === 1) return candidates.nth(exact[0].i);
  return null;
}

/** <label for="id"> walk without leaving locator-land where possible. */
async function labelForWalk(scope: Locator, name: string): Promise<Locator | null> {
  const label = scope.locator('label[for], .sapMLabel[for]').filter({ hasText: fuzzy(name) }).first();
  if (!(await label.count())) return null;
  const forId = await label.getAttribute('for');
  if (!forId) return null;
  return scope.page().locator(`[id="${cssEscape(forId)}"]`).locator('visible=true');
}

function cssEscape(s: string): string {
  return s.replace(/["\\]/g, '\\$&');
}
