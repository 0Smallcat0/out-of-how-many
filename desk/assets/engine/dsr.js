import { expectedNormalMaximum } from "./bestofn.js";
import { normalCdf } from "./normal.js";
import { InputError, readInput, requireFinite, requireInteger, requireRecord } from "./parse.js";

// Compensated sums keep the rounding error out of the small moments. CSCV's
// block updates use the plain and ordered additions in the Python source.
export function sum(values) {
  let total = 0;
  let correction = 0;
  for (const value of values) {
    const next = total + value;
    correction += Math.abs(total) >= Math.abs(value) ? (total - next) + value : (value - next) + total;
    total = next;
  }
  return total + correction;
}

export function moments(values, ddof = 0) {
  const mean = sum(values) / values.length;
  // Correct for the rounded mean, as statistics.variance uses the exact mean.
  const centered = values.map((value) => value - mean);
  const offset = sum(centered);
  const variance = Math.max(0, sum(centered.map((value) => value * value)) - offset ** 2 / values.length)
    / (values.length - ddof);
  return { mean, variance };
}

export function annualizedSharpe(returns, periodsPerYear) {
  if (returns.length < 2) return 0;
  const { mean, variance } = moments(returns, 1);
  if (variance === 0) return 0;
  if (periodsPerYear < 0) throw new InputError("periods_per_year", "math domain error");
  return mean / Math.sqrt(variance) * Math.sqrt(periodsPerYear);
}

function laggedProducts(values, lag, stop = values.length) {
  const products = [];
  for (let index = lag; index < stop; index += 1) products.push(values[index] * values[index - lag]);
  return sum(products);
}

function ar1(values) {
  const denominator = laggedProducts(values, 0, values.length - 1);
  return denominator === 0 ? 0 : laggedProducts(values, 1) / denominator;
}

function centeredValues(values) {
  const mean = sum(values) / values.length;
  return values.map((value) => value - mean);
}

function prewhiten(value) {
  return Math.max(-0.97, Math.min(0.97, value));
}

function andrewsBandwidth(values) {
  const rho = prewhiten(ar1(centeredValues(values)));
  const alpha = 4 * rho * rho / ((1 - rho) ** 2 * (1 + rho) ** 2);
  return 1.1447 * Math.cbrt(alpha * values.length);
}

function longRunVariance(values) {
  const coefficient = prewhiten(ar1(values));
  const residuals = values.slice(1).map((value, index) => value - coefficient * values[index]);
  const bandwidth = andrewsBandwidth(residuals);
  let estimate = laggedProducts(residuals, 0) / residuals.length;
  for (let lag = 1; lag < bandwidth && lag < residuals.length; lag += 1) {
    estimate += 2 * (1 - lag / bandwidth) * (laggedProducts(residuals, lag) / residuals.length);
  }
  return estimate / (1 - coefficient) ** 2;
}

function diagnose(values, mean) {
  const count = values.length;
  const centered = values.map((value) => value - mean);
  const denominator = laggedProducts(centered, 0);
  if (denominator === 0) throw new InputError("returns", "float division by zero");
  const lags = Math.min(10, Math.max(2, 2 * Math.floor(count / 10)));
  const correlations = Array.from({ length: lags }, (_, index) => laggedProducts(centered, index + 1) / denominator);
  const statistic = count * (count + 2) * sum(correlations.map((rho, index) => rho * rho / (count - index - 1)));
  const half = statistic / 2;
  let term = Math.exp(-half);
  let total = term;
  for (let index = 1; index < lags / 2; index += 1) {
    term *= half / index;
    total += term;
  }
  const p = Math.min(1, total);
  const variance = denominator / count;
  const sigma = Math.sqrt(variance);
  const slope = mean / (2 * sigma ** 3);
  if (!Number.isFinite(slope)) throw new InputError("returns", "float division by zero");
  const influence = centered.map((value) => value / sigma - slope * (value ** 2 - variance));
  const ratio = longRunVariance(influence) / (laggedProducts(influence, 0) / count);
  if (ratio === 0) throw new InputError("returns", "float division by zero");
  return {
    first_order_autocorrelation: correlations[0],
    ljung_box_lags: lags,
    ljung_box_statistic: statistic,
    ljung_box_p_value: p,
    significant: p < 0.05,
    variance_ratio: ratio,
    effective_observations: 1 + (count - 1) / ratio,
  };
}

export function loSharpe(returns, periodsPerYear, observedSharpe) {
  const ceiling = Math.min(periodsPerYear - 1, returns.length - 1);
  const lags = Math.min(ceiling, Math.max(1, Math.floor(andrewsBandwidth(returns))));
  const centered = centeredValues(returns);
  const denominator = laggedProducts(centered, 0);
  const weighted = Array.from({ length: lags }, (_, index) => {
    const lag = index + 1;
    return (periodsPerYear - lag) * (laggedProducts(centered, lag) / denominator);
  });
  const radicand = periodsPerYear + 2 * sum(weighted);
  return radicand > 0 ? observedSharpe * (periodsPerYear / Math.sqrt(radicand)) : null;
}

function dsrFromMoments(observed, trialVariance, observations, effectiveTrials, skewness, kurtosis) {
  const benchmark = expectedNormalMaximum(effectiveTrials, Math.sqrt(trialVariance), "effective_trials");
  const mertens = 1 - skewness * observed + (kurtosis - 1) / 4 * observed ** 2;
  if (mertens <= 0) {
    throw new InputError("returns", "returns are too extreme or too short for a stable DSR estimate "
      + `(Mertens variance term ${mertens.toFixed(6)} <= 0)`);
  }
  const denominator = Math.sqrt(mertens);
  const edge = observed - benchmark;
  return {
    observed_sharpe: observed,
    expected_max_sharpe: benchmark,
    effective_trials: effectiveTrials,
    observations,
    deflated_sharpe_ratio: normalCdf(edge * Math.sqrt(observations - 1) / denominator),
    denominator,
  };
}

export function summaryDsr(input) {
  const { observed_sharpe, trial_sharpe_variance, observations, effective_trials, skewness, kurtosis } = input;
  requireInteger(effective_trials, 1, "effective_trials");
  requireInteger(observations, 3, "observations");
  for (const field of ["observed_sharpe", "trial_sharpe_variance", "skewness", "kurtosis"]) {
    requireFinite([input[field]], field);
  }
  if (trial_sharpe_variance < 0) {
    throw new InputError("trial_sharpe_variance", "trial_sharpe_variance must be nonnegative");
  }
  const { denominator, ...result } = dsrFromMoments(
    observed_sharpe, trial_sharpe_variance, observations, effective_trials, skewness, kurtosis,
  );
  return result;
}

export function calculateDsr(returns, {
  trial_sharpes, periods_per_year, effective_trials, autocorrelation = "report",
}) {
  requireInteger(effective_trials, 1, "effective_trials");
  if (!["report", "adjust", "ignore"].includes(autocorrelation)) {
    throw new InputError("autocorrelation", `autocorrelation must be one of ('report', 'adjust', 'ignore'), got '${autocorrelation}'`);
  }
  requireInteger(periods_per_year, 1, "periods_per_year");
  if (!Array.isArray(returns) || returns.length < 3) {
    throw new InputError("returns", "returns must contain at least 3 observations");
  }
  requireFinite(returns, "returns");
  if (!Array.isArray(trial_sharpes)) throw new InputError("trial_sharpes", "trial_sharpes must be an array");
  requireFinite(trial_sharpes, "trial_sharpes");

  const count = returns.length;
  const { mean, variance } = moments(returns, 1);
  if (variance === 0) throw new InputError("returns", "returns must not be constant");
  if (effective_trials > 1 && trial_sharpes.length < 2) {
    throw new InputError("trial_sharpes", `effective_trials=${effective_trials} needs the Sharpe ratios of at least 2 trials to estimate their spread; got ${trial_sharpes.length}`);
  }
  const trialVariance = trial_sharpes.length > 1 ? moments(trial_sharpes).variance / periods_per_year : 0;
  const populationStdev = Math.sqrt(moments(returns).variance);
  const standardized = returns.map((value) => (value - mean) / populationStdev);
  const skewness = sum(standardized.map((value) => value ** 3)) / count;
  const kurtosis = sum(standardized.map((value) => value ** 4)) / count;
  const { denominator, ...result } = dsrFromMoments(
    mean / Math.sqrt(variance), trialVariance, count, effective_trials, skewness, kurtosis,
  );
  let diagnostics = null;
  let adjusted = null;
  const iid = result.deflated_sharpe_ratio;
  if (autocorrelation !== "ignore") {
    diagnostics = diagnose(returns, mean);
    const edge = result.observed_sharpe - result.expected_max_sharpe;
    adjusted = normalCdf(edge * Math.sqrt((count - 1) / diagnostics.variance_ratio) / denominator);
  }
  const adjusting = autocorrelation === "adjust";
  return {
    ...result,
    deflated_sharpe_ratio: adjusting ? adjusted : iid,
    iid_deflated_sharpe_ratio: diagnostics === null ? null : iid,
    adjusted_deflated_sharpe_ratio: adjusted,
    autocorrelation: diagnostics,
    autocorrelation_adjusted: adjusting,
  };
}

export function deflatedSharpeRatio(input) {
  return readInput(() => {
    requireRecord(input, "input");
    return calculateDsr(input.returns, input);
  });
}
