import { runReview, type ReviewRunOptions } from "../src/page/reviewModel.js";
import type { Bar } from "../src/types/bars.js";
import type { SetupReport } from "../src/utils/setupMeasure.js";

type ScanRequest = {
  id: number;
  bars: Bar[];
  measureIds: string[];
  options?: ReviewRunOptions;
};

self.onmessage = (event: MessageEvent<ScanRequest>) => {
  const { id, bars, measureIds, options } = event.data;
  try {
    const reports: SetupReport[] =
      measureIds.length === 0 || bars.length === 0
        ? []
        : runReview(bars, { measureIds }, options).reports;
    self.postMessage({ id, reports });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({ id, error: message });
  }
};
