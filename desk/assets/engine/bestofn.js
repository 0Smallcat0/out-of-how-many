import { normalCdf, normalInvCdf } from "./normal.js";
import { InputError, readInput, requireFinite, requireInteger, requireRecord } from "./parse.js";

const EULER_GAMMA = 0.5772156649015329;

export function expectedNormalMaximum(trials, standardDeviation, field = "trials") {
  if (trials === 1 || standardDeviation === 0) return 0;
  const upper = 1 - 1 / (trials * Math.E);
  if (upper === 1) throw new InputError(field, "p must be in the range 0.0 < p < 1.0");
  return standardDeviation * (
    (1 - EULER_GAMMA) * normalInvCdf(1 - 1 / trials) + EULER_GAMMA * normalInvCdf(upper)
  );
}

/** A luck warning under an IID normal null, with larger values considered better. */
export function bestOfN(input) {
  return readInput(() => {
    requireRecord(input, "input");
    const { observed, trials, null_mean = 0, null_standard_deviation = 1 } = input;
    requireInteger(trials, 1, "trials");
    requireFinite([observed], "observed");
    requireFinite([null_mean], "null_mean");
    if (!Number.isFinite(null_standard_deviation) || null_standard_deviation <= 0) {
      throw new InputError("null_standard_deviation", "null_standard_deviation must be positive and finite");
    }
    const z = (observed - null_mean) / null_standard_deviation;
    const logCdf = z >= 0 ? Math.log1p(-normalCdf(-z)) : Math.log(normalCdf(z));
    return {
      evidence: "luck warning",
      null_model: "independent normal draws",
      null_mean,
      null_standard_deviation,
      observed,
      trials,
      expected_maximum: null_mean + expectedNormalMaximum(trials, null_standard_deviation),
      probability_at_least_as_large: -Math.expm1(trials * logCdf),
    };
  });
}
