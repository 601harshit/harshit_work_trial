/**
 * One switch, two targets:
 *  - local:       chromium.launch() + context with video recording (dev loop)
 *  - browserbase: create session via API → connectOverCDP (official runs).
 *    Browserbase records the session server-side; we also attempt Playwright
 *    video on the context and keep whichever succeeds.
 */
import { chromium, Browser, BrowserContext, Page } from 'playwright';
import { config } from './config';

export interface Session {
  page: Page;
  meta: { target: 'local' | 'browserbase'; replayUrl?: string; videoDir: string };
  /** Close everything and flush the video to disk. Returns video path if any. */
  close(): Promise<string | undefined>;
}

export async function openBrowser(target: 'local' | 'browserbase'): Promise<Session> {
  const videoDir = `${config.outputDir}/videos`;

  if (target === 'browserbase') {
    const res = await fetch('https://api.browserbase.com/v1/sessions', {
      method: 'POST',
      headers: { 'x-bb-api-key': config.browserbase.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: config.browserbase.projectId }),
    });
    if (!res.ok) throw new Error(`Browserbase session create failed: ${res.status} ${await res.text()}`);
    const session = (await res.json()) as { id: string; connectUrl: string };
    const browser = await chromium.connectOverCDP(session.connectUrl);
    const context = browser.contexts()[0] ?? (await browser.newContext());
    const page = context.pages()[0] ?? (await context.newPage());
    page.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
    const replayUrl = `https://www.browserbase.com/sessions/${session.id}`;
    console.log(`[browserbase] session ${session.id} — live view/replay: ${replayUrl}`);
    return {
      page,
      meta: { target, replayUrl, videoDir },
      close: async () => {
        await browser.close().catch(() => {});
        return undefined; // recording lives in Browserbase replay
      },
    };
  }

  // HEADED=1 opens a visible Chromium window so you can watch the run live.
  const headed = process.env.HEADED === '1' || process.env.HEADED === 'true';
  const browser: Browser = await chromium.launch({ headless: !headed, slowMo: headed ? 250 : 0 });
  const context: BrowserContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    recordVideo: { dir: videoDir, size: { width: 1440, height: 900 } },
  });
  const page = await context.newPage();
  return {
    page,
    meta: { target, videoDir },
    close: async () => {
      const video = page.video();
      await context.close(); // flushes the video file
      await browser.close();
      return video ? await video.path() : undefined;
    },
  };
}
