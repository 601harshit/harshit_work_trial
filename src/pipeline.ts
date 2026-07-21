/**
 * Single-command end-to-end pipeline:  input video → document number + recording.
 *
 *   1. EXTRACT   video → Gemini → semantic flow.json (+ deterministic value hoist + lint)
 *   2. NORMALIZE slice PR steps + map to the engine's proven verbs → runnable flow
 *   3. EXECUTE   drive the live SAP tenant → capture document number → record video
 *
 * Usage: tsx src/pipeline.ts [video] [--browserbase|--local]
 * Default video: the PR→PO→SI recording in input/.
 */
import * as fs from 'fs';
import { execFileSync } from 'child_process';
import { extractFlow, saveFlow } from './extract/extractor';
import { parseFlow } from './extract/flow-schema';
import { executeFlow } from './engine/executor';
import { login } from './sap/auth';
import { openBrowser } from './infra/browser';
import { config } from './infra/config';

function pickVideo(): string {
  // Explicit input only — the video path must be given on the command line.
  const arg = process.argv.slice(2).find((a) => /\.(mov|mp4|webm|avi)$/i.test(a));
  if (!arg) {
    const avail = fs.existsSync('input')
      ? fs.readdirSync('input').filter((f) => /\.(mov|mp4|webm|avi)$/i.test(f))
      : [];
    throw new Error(
      `No input video specified.\n` +
        `  Usage: npx tsx src/pipeline.ts <video> [--local|--browserbase]\n` +
        (avail.length ? `  Available in input/: ${avail.map((v) => `"input/${v}"`).join(', ')}` : `  (input/ has no videos)`),
    );
  }
  if (!fs.existsSync(arg)) throw new Error(`Video not found: ${arg}`);
  return arg;
}

(async () => {
  const target: 'local' | 'browserbase' = process.argv.includes('--browserbase') ? 'browserbase' : 'local';
  const video = pickVideo();

  // ── 1. EXTRACT ──
  console.log(`\n━━ 1/3 EXTRACT ━━  ${video}`);
  const extracted = await extractFlow(video);
  const { flowPath } = saveFlow(extracted); // stable path: flows/extracted.flow.json
  console.log(`   extracted ${extracted.steps.length} steps, ${Object.keys(extracted.data).length} data values → ${flowPath}`);

  // ── 2. NORMALIZE (slice PR + map to proven verbs; values derived, not hardcoded) ──
  console.log(`\n━━ 2/3 NORMALIZE ━━`);
  execFileSync('npx', ['tsx', 'src/extract/normalize-pr.ts', flowPath, 'flows/pr-from-video.flow.json'], {
    stdio: 'inherit',
  });
  const flow = parseFlow(JSON.parse(fs.readFileSync('flows/pr-from-video.flow.json', 'utf-8')));

  // ── 3. EXECUTE ──
  console.log(`\n━━ 3/3 EXECUTE ━━  target=${target}`);
  const session = await openBrowser(target);
  let exitCode = 0;
  let result: Awaited<ReturnType<typeof executeFlow>> | undefined;
  try {
    await login(session.page, config.sap);
    result = await executeFlow(session.page, flow, flow.data, { failureDir: `${config.outputDir}/failures` });
    console.log('\n════════ PIPELINE COMPLETE ════════');
    for (const [k, v] of Object.entries(result.captured)) console.log(`CAPTURED ${k} = ${v}`);
  } catch (e) {
    exitCode = 1;
    console.error('\n════════ PIPELINE FAILED ════════\n', e);
  } finally {
    const recording = (await session.close()) ?? session.meta.replayUrl ?? null;
    fs.mkdirSync(config.outputDir, { recursive: true });
    fs.writeFileSync(
      `${config.outputDir}/result.json`,
      JSON.stringify(
        {
          ok: exitCode === 0,
          videoInput: video, // path to the source video
          extractedFlow: 'flows/extracted.flow.json', // Gemini output (stable path)
          runnableFlow: 'flows/pr-from-video.flow.json', // normalized flow that executed
          recording, // output recording (local .webm path or Browserbase replay URL)
          documentNumber: result?.captured?.documentNumber ?? null,
          flow: flow.flow,
          target,
          steps: result?.steps ?? [],
          at: new Date().toISOString(),
        },
        null,
        2,
      ),
    );
    console.log(`[pipeline] result → ${config.outputDir}/result.json`);
    if (recording) console.log(`[pipeline] recording: ${recording}`);
  }
  process.exit(exitCode);
})();
