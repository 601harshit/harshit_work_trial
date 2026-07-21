/**
 * End-to-end entry point.
 *
 *   npx tsx src/run.ts --video input/pr.mov          # extract flow.json from video, then execute
 *   npx tsx src/run.ts --flow flows/x.flow.json      # execute a saved flow
 *   npx tsx src/run.ts --flow … --data data/case2.json   # same flow, different dataset
 *   flags: --local (default) | --browserbase
 */
import * as fs from 'fs';
import { parseFlow } from './extract/flow-schema';
import { executeFlow } from './engine/executor';
import { login } from './sap/auth';
import { openBrowser } from './infra/browser';
import { config } from './infra/config';

interface Args {
  video?: string;
  flow?: string;
  data?: string;
  target: 'local' | 'browserbase';
}

function parseArgs(argv: string[]): Args {
  const args: Args = { target: 'local' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--video') args.video = argv[++i];
    else if (argv[i] === '--flow') args.flow = argv[++i];
    else if (argv[i] === '--data') args.data = argv[++i];
    else if (argv[i] === '--browserbase') args.target = 'browserbase';
    else if (argv[i] === '--local') args.target = 'local';
  }
  if (!args.video && !args.flow) {
    console.error('Usage: run.ts (--video <file> | --flow <flow.json>) [--data <data.json>] [--browserbase|--local]');
    process.exit(1);
  }
  return args;
}

(async () => {
  const args = parseArgs(process.argv.slice(2));

  // ── Stage 1: video → flow.json (skipped when running a saved flow) ──
  let flowPath = args.flow;
  if (args.video) {
    const { extractFlow, saveFlow } = await import('./extract/extractor');
    const flow = await extractFlow(args.video);
    const saved = saveFlow(flow);
    console.log(`[extract] saved ${saved.flowPath} + ${saved.dataPath}`);
    flowPath = saved.flowPath;
  }

  const flow = parseFlow(JSON.parse(fs.readFileSync(flowPath!, 'utf-8')));
  const data = args.data ? JSON.parse(fs.readFileSync(args.data, 'utf-8')) : flow.data;
  console.log(`[run] flow="${flow.flow}" steps=${flow.steps.length} target=${args.target}`);

  // ── Stage 2: execute against the live app ──
  const session = await openBrowser(args.target);
  const failureDir = `${config.outputDir}/failures`;
  let exitCode = 0;

  try {
    await login(session.page, config.sap);
    console.log('[run] logged in');

    const result = await executeFlow(session.page, flow, data, { failureDir });

    console.log('\n════════ RUN COMPLETE ════════');
    for (const [k, v] of Object.entries(result.captured)) console.log(`CAPTURED ${k} = ${v}`);
    fs.mkdirSync(config.outputDir, { recursive: true });
    fs.writeFileSync(
      `${config.outputDir}/result.json`,
      JSON.stringify({ flow: flow.flow, target: args.target, ...result, at: new Date().toISOString() }, null, 2),
    );
  } catch (e) {
    exitCode = 1;
    console.error('\n════════ RUN FAILED ════════');
    console.error(e);
  } finally {
    const video = await session.close();
    if (video) console.log(`[run] recording: ${video}`);
    if (session.meta.replayUrl) console.log(`[run] browserbase replay: ${session.meta.replayUrl}`);
  }
  process.exit(exitCode);
})();
