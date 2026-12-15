import { checkTrials } from "./engine/gates.js";
import { importTrials } from "./trial-desk.js";

const jobs = { importTrials, checkTrials };
self.addEventListener("message", ({ data: { id, job, args } }) => {
  try {
    self.postMessage({ id, result: jobs[job](...args) });
  } catch {
    self.postMessage({ id, failed: true });
  }
});
