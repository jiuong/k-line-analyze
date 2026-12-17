import { parentPort } from "node:worker_threads";
import { reviewClosedBars, type MonitorReviewRequest } from "./monitorReviewScan.js";

parentPort?.on("message", (message: MonitorReviewRequest) => {
  try {
    const reports = reviewClosedBars(
      message.bars,
      message.measureIds,
      message.options,
      message.touchPaths,
    );
    parentPort?.postMessage({ id: message.id, reports });
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    parentPort?.postMessage({ id: message.id, error });
  }
});
