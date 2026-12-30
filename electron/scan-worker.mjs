import { parentPort } from "node:worker_threads";
import { runScan } from "../scripts/scan-usage.mjs";

if (!parentPort) {
  throw new Error("scan-worker.mjs must run inside a Worker thread.");
}

parentPort.on("message", async (message) => {
  const id = message?.id;
  const lang = message?.lang;
  try {
    const data = await runScan({ lang });
    parentPort.postMessage({ id, ok: true, data });
  } catch (error) {
    parentPort.postMessage({
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    });
  }
});
