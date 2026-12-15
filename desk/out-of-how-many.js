/** Dependency-free, synchronous calculations and parsers. No DOM, storage or network access. */

/** Aligned matrix rows are periods. Returns and costs are fractions per period. The reported Sharpe is annualized. */
export { checkTrials } from "./assets/engine/gates.js";
/** Observed Sharpe and trial Sharpe variance are per-period. The confidence level is a fraction. */
export { checkSummary } from "./assets/engine/gates.js";
/** Normal-model scores, mean and standard deviation share the caller's units. */
export { bestOfN } from "./assets/engine/bestofn.js";
/** Correct answers and tries are counts. The chance is a fraction from zero to one. */
export { bestScore } from "./assets/best-score.js";
/** Parse CSV rows or optimizer JSON into aligned, per-period returns and available cost information. */
export { parseTrialCsv, parseOptimizerEpochs } from "./assets/engine/parse.js";

/** Version of the public module interface. */
export const version = "1.0.0";
