import { bestOfN } from "./engine/bestofn.js";
import { checkSummary } from "./engine/gates.js";
import { bestScore, MAX_QUESTIONS, MAX_TRIALS } from "./best-score.js";

export { MAX_TRIALS };
export const DSR_DEFINITION = "The deflated Sharpe ratio is a one-sided confidence level that the pick beats the best score luck alone would give across this many tries.";

export const SUMMARY_FIELDS = [
  "observed_sharpe", "trial_sharpe_variance", "observations", "effective_trials",
  "skewness", "kurtosis", "nonzero_observations",
];

export const number = description => ({ type: "number", description });
export const integer = (description, minimum, maximum = Number.MAX_SAFE_INTEGER) =>
  ({ type: "integer", description, minimum, maximum });
export const object = (properties = {}, required = Object.keys(properties)) =>
  ({ type: "object", properties, required, additionalProperties: false });

export const STEPS = [
  { gate: 5, status: "outside this page", next: "Reserve one untouched holdout and evaluate it once." },
  { gate: 6, status: "outside this page", next: "Lock the live deviation bands before monitoring live returns." },
];

function scoreVerdict(chance) {
  return chance >= 0.05 ? "Luck can explain this" : "Luck rarely does this";
}

const GATES = [
  "Trial registry: commit each attempt to the tries saved in this browser.",
  "Data floor: too few periods with a change in value leave the luck estimate too noisy. Daily data needs about four years.",
  "PBO: count how often the best try in one half ranks at or below the middle in the other half.",
  DSR_DEFINITION,
  STEPS[0].next,
  STEPS[1].next,
  "Stop-line survivability: estimate the chance of reaching the supplied stop within its horizon.",
  "Declared costs: check that every loaded trial declares positive execution costs.",
  "Cost stress: check the candidate's DSR after doubling its charged costs.",
];

export const summaryReads = {
  check_summary: {
    description: `Compute the data floor and conditional DSR from supplied per-period numbers. ${DSR_DEFINITION}`,
    inputSchema: object({
      observed_sharpe: number("Candidate Sharpe per period."),
      trial_sharpe_variance: { ...number("Variance of trial Sharpes in per-period units."), minimum: 0 },
      observations: integer("Number of periods.", 3),
      effective_trials: integer("Number of attempts.", 1, MAX_TRIALS),
      skewness: number("Candidate skewness."),
      kurtosis: number("Candidate kurtosis, with normal equal to 3."),
      nonzero_observations: integer("Optional count of periods with nonzero returns.", 0),
    }, SUMMARY_FIELDS.slice(0, 6)),
    execute({ nonzero_observations, ...summary }) {
      const result = checkSummary(summary, { nonzero_observations });
      if (!result.ok) return result;
      return {
        ...result, dsr_definition: DSR_DEFINITION,
        verdict: result.checks.every(check => check.passed)
          ? "Passed the summary check. Full check needs the file." : "Best label removed",
        assumes: "Only the data floor and DSR are checked. The figures and try count are supplied. A full check needs aligned returns and costs."
          + (nonzero_observations === undefined ? " All periods are counted as active." : ""),
      };
    },
  },
  best_of_n: {
    description: "Estimate how high the best score could be by luck under independent normal draws.",
    inputSchema: object({
      observed: number("Best score, with larger meaning better."),
      trials: integer("Number of attempts.", 1, MAX_TRIALS),
      null_mean: number("Null mean. Defaults to 0 for standardized scores."),
      null_standard_deviation: { ...number("Positive null standard deviation. Defaults to 1 for standardized scores."), minimum: 0 },
    }, ["observed", "trials"]),
    execute(input) {
      const result = bestOfN(input);
      if (result.ok && !Number.isFinite(result.expected_maximum)) {
        return { ok: false, field: "null_standard_deviation", reason: "The expected maximum exceeds numeric range." };
      }
      return result.ok ? {
        ...result, verdict: scoreVerdict(result.probability_at_least_as_large),
        assumes: "Independent normal draws with the stated mean and standard deviation. Larger scores are better.",
      } : result;
    },
  },
  best_score: {
    description: "Check the best count of correct answers across independent, equal tries using a binomial model. Returns a luck check on scores.",
    inputSchema: object({
      best_correct: integer("Highest count of correct answers.", 0, MAX_QUESTIONS),
      average_correct: { ...number("Average correct-answer count over all tries."), minimum: 0, maximum: MAX_QUESTIONS },
      questions: integer("Questions per try.", 1, MAX_QUESTIONS),
      tries: integer("Number of tries.", 1, MAX_TRIALS),
    }),
    execute(input) {
      const result = bestScore(input);
      return result.ok ? {
        ...result, verdict: scoreVerdict(result.chance),
        assumes: "This treats the tries as independent. Tries on the same questions can move together, so the check can make a lucky high score look more likely.",
      } : result;
    },
  },
  explain_gate: {
    description: "Explain the numbered gate and where it is examined.",
    inputSchema: object({ gate: integer("Gate number.", 1, 9) }),
    execute({ gate }) {
      const outside_page = STEPS.filter(step => step.gate === gate).map(step => ({ ...step }));
      return {
        ok: true, gate, explanation: GATES[gate - 1], outside_page,
        verdict: "Explanation only", assumes: "No strategy was tested. This call cannot establish qualification.",
      };
    },
  },
};
