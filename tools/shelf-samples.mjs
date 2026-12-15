import { readFile } from "node:fs/promises";
import { annualizedSharpe, moments, sum } from "../desk/assets/engine/dsr.js";
import { parseOptimizerEpochs, parseTrialCsv } from "../desk/assets/engine/parse.js";

export async function shelfSamples() {
  const load = async name => readFile(new URL(`../desk/samples/${name}`, import.meta.url), "utf8");
  const optimizer = parseOptimizerEpochs(await load("optimizer-epochs.json"));
  const planted = parseTrialCsv(await load("planted-edge.csv"));
  if (!optimizer.ok || !planted.ok) throw new Error("A shipped case could not be parsed.");
  return {
    epochs: summarize(optimizer.input.matrix, optimizer.input.candidate_trial_id),
    planted: summarize(planted.matrix, 1),
  };
}

function summarize(matrix, candidateId) {
  const candidate = matrix.map(period => period[candidateId - 1]);
  const sharpes = matrix[0].map((_, index) => annualizedSharpe(matrix.map(period => period[index]), 1));
  const { mean, variance } = moments(candidate);
  const standardized = candidate.map(value => (value - mean) / Math.sqrt(variance));
  return {
    observed_sharpe: sharpes[candidateId - 1],
    trial_sharpe_variance: moments(sharpes).variance,
    observations: candidate.length,
    effective_trials: sharpes.length,
    skewness: sum(standardized.map(value => value ** 3)) / candidate.length,
    kurtosis: sum(standardized.map(value => value ** 4)) / candidate.length,
    nonzero_observations: candidate.filter(value => value !== 0).length,
  };
}
