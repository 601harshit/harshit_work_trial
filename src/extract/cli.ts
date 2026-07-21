/** Stage-1 only: extract flow.json from a video. Usage: tsx src/extract/cli.ts <video> */
import { extractFlow, saveFlow } from './extractor';

(async () => {
  const video = process.argv[2];
  if (!video) { console.error('Usage: tsx src/extract/cli.ts <video-file>'); process.exit(1); }
  const flow = await extractFlow(video);
  const saved = saveFlow(flow);
  console.log('SAVED', saved.flowPath, '+', saved.dataPath);
  console.log(JSON.stringify(flow, null, 2));
})();
