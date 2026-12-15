import { InputError, readInput, requireRecord } from "./engine/parse.js";

export const MAX_TRIALS = 1_000_000;
export const MAX_QUESTIONS = 1_000_000;

function wholeCount(value, min, max, field) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new InputError(field, `Enter a whole number from ${min} to ${max}.`);
  }
}

function logAdd(a, b) {
  if (a < b) [a, b] = [b, a];
  return b === -Infinity ? a : a + Math.log1p(Math.exp(b - a));
}

function maxTail(logBelow, logAtLeast, tries) {
  if (logAtLeast < -700) return Math.exp(logAtLeast + Math.log(tries));
  const logCdf = logBelow < logAtLeast ? logBelow : Math.log1p(-Math.exp(logAtLeast));
  return -Math.expm1(tries * logCdf);
}

/** Exact binomial model for correct-answer counts under independent, equal tries. */
export function bestScore(input) {
  return readInput(() => {
    requireRecord(input, "input");
    const { best_correct: best, average_correct: mean, questions, tries } = input;
    wholeCount(questions, 1, MAX_QUESTIONS, "questions");
    wholeCount(tries, 1, MAX_TRIALS, "tries");
    wholeCount(best, 0, MAX_QUESTIONS, "best_correct");
    if (best > questions) throw new InputError("best_correct", "The best count cannot exceed the questions.");
    if (!Number.isFinite(mean) || mean < 0 || mean > best) {
      throw new InputError("average_correct", "Enter an average between zero and the best count.");
    }
    if (mean === 0 && best !== 0) throw new InputError("average_correct", "A zero average requires a best count of zero.");

    const evidence = "luck check on scores";
    if (mean === 0 || mean === questions) return { evidence, chance: 1, expected_best: mean };

    // Give the mode weight 1, then form neighboring binomial weights by ratio.
    // Normalize with both tails so small probabilities never come from 1 minus a rounded CDF.
    const logOdds = Math.log(mean) - Math.log(questions - mean);
    const mode = Math.floor(mean + mean / questions);
    const logMass = new Float64Array(questions + 1);
    const logRight = new Float64Array(questions + 1);
    const logRatio = k => Math.log((questions - k + 1) / k) + logOdds;
    for (let k = mode; k > 0; k--) logMass[k - 1] = logMass[k] - logRatio(k);
    for (let k = mode + 1; k <= questions; k++) logMass[k] = logMass[k - 1] + logRatio(k);
    logRight[questions] = logMass[questions];
    for (let k = questions; k > 0; k--) logRight[k - 1] = logAdd(logMass[k - 1], logRight[k]);

    const scale = logRight[0];
    let left = -Infinity;
    let chance = 1;
    let expected = 0;
    let correction = 0;
    for (let k = 1; k <= questions; k++) {
      left = logAdd(left, logMass[k - 1]);
      const tail = maxTail(left - scale, logRight[k] - scale, tries);
      if (k === best) chance = tail;
      const increment = tail - correction;
      const next = expected + increment;
      correction = (next - expected) - increment;
      expected = next;
    }
    return { evidence, chance, expected_best: expected };
  });
}
