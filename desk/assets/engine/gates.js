import { annualizedSharpe, calculateDsr, loSharpe, moments, sum, summaryDsr } from "./dsr.js";
import { normalCdf } from "./normal.js";
import { calculatePbo, finiteMatrix, validateMatrix } from "./pbo.js";
import { floatText, InputError, pythonFixed, pythonNumber, readInput, requireInteger, requireRecord } from "./parse.js";

const MIN_OBSERVATIONS = 1000;
const MAX_PBO = 0.05;
const MIN_DSR = 0.95;
const MAX_STOP_BREACH = 0.10;
const COST_MULTIPLIER = 2;

function gate(name, observed, threshold, comparison, detail = "") {
  const passed = comparison === ">=" ? observed >= threshold : observed <= threshold;
  return { gate: name, observed, threshold, comparison, passed, detail };
}

function dataFloor(observations, minimum, periods) {
  let detail = "";
  if (observations < minimum) {
    const shortfall = minimum - observations;
    detail = observations < periods
      ? `only ${observations} of ${periods} periods had a return; a period that returned exactly zero is not evidence. ${shortfall} more needed`
      : `${shortfall} more observations needed`;
  }
  return gate("data floor (gate 2)", observations, minimum, ">=", detail);
}

function checks(observations, pbo, dsr, options, periods, detail) {
  return [
    dataFloor(observations, options.min_observations ?? MIN_OBSERVATIONS, periods),
    gate("PBO (gate 3)", pbo, options.max_pbo ?? MAX_PBO, "<="),
    gate("DSR (gate 4)", dsr, options.min_dsr ?? MIN_DSR, ">=", detail),
  ];
}

function stopCheck(breach, options, detail) {
  return gate("stop-line survivability (gate 7)", breach, options.max_stop_breach ?? MAX_STOP_BREACH, "<=", detail);
}

function verdict(checks) {
  const passed = checks.every((check) => check.passed);
  return { checks, passed, qualification: passed ? "QUALIFIED" : "NOT QUALIFIED" };
}

export function evaluateGates(input) {
  return readInput(() => {
    requireRecord(input, "input");
    const result = checks(input.observations, input.pbo, input.deflated_sharpe, input);
    if (input.stop_breach != null) result.push(stopCheck(input.stop_breach, input));
    return verdict(result);
  });
}

/** Observed Sharpe and trial Sharpe variance are both per-period. */
export function checkSummary(input, options = {}) {
  return readInput(() => {
    requireRecord(input, "input");
    requireRecord(options, "options");
    const dsr = summaryDsr(input);
    const active = options.nonzero_observations ?? input.observations;
    requireInteger(active, 0, "nonzero_observations");
    if (active > input.observations) {
      throw new InputError("nonzero_observations", "nonzero_observations cannot exceed observations");
    }
    return {
      evidence: "conditional summary",
      dsr,
      checks: [
        dataFloor(active, options.min_observations ?? MIN_OBSERVATIONS, input.observations),
        gate("DSR (gate 4)", dsr.deflated_sharpe_ratio, options.min_dsr ?? MIN_DSR, ">="),
      ],
    };
  });
}

function stopBreach(annualReturn, volatility, stop, horizon) {
  const level = -Math.log(1 - stop);
  const drift = annualReturn - volatility ** 2 / 2;
  const spread = volatility * Math.sqrt(horizon);
  const below = normalCdf((-level - drift * horizon) / spread);
  const tail = normalCdf((-level + drift * horizon) / spread);
  const reflected = tail <= 0 ? 0 : Math.exp(-2 * drift * level / volatility ** 2 + Math.log(tail));
  return Math.min(1, below + reflected);
}

function assessStop(returns, options) {
  const { periods_per_year, stop_loss_fraction: stop, horizon_years: horizon = 1,
    max_stop_breach: maximum = MAX_STOP_BREACH } = options;
  if (!(horizon > 0)) throw new InputError("horizon_years", `horizon_years must be positive, got ${horizon}`);
  if (!(stop > 0 && stop < 1)) throw new InputError("stop_loss_fraction", `stop_loss_fraction must be in (0, 1), got ${stop}`);
  if (!(maximum > 0 && maximum < 1)) {
    throw new InputError("max_stop_breach", `max_breach_probability must be in (0, 1), got ${maximum}`);
  }
  const { mean, variance } = moments(returns, 1);
  const volatility = Math.sqrt(variance) * Math.sqrt(periods_per_year);
  const annualReturn = mean * periods_per_year;
  const breach = stopBreach(annualReturn, volatility, stop, horizon);
  const sharpe = annualReturn / volatility;
  let high = 10;
  let low = high;
  if (stopBreach(sharpe * high, high, stop, horizon) > maximum) {
    low = 0;
    for (let step = 0; step < 200; step += 1) {
      const middle = (low + high) / 2;
      if (middle <= 0) break;
      if (stopBreach(sharpe * middle, middle, stop, horizon) > maximum) high = middle;
      else low = middle;
    }
  }
  const scale = low / volatility;
  let detail = `ran at ${pythonFixed(volatility * 100, 1)}% annualized volatility against a -${pythonFixed(stop * 100, 0)}% stop`;
  if (scale < 1) {
    detail += `; survivable volatility is ${pythonFixed(low * 100, 1)}% (size x${pythonFixed(scale, 2)})`;
  }
  return stopCheck(breach, options, detail);
}

const CHARGED = new Set(["charged", "deducted", "net_of_costs"]);
const FALSE_WORDS = new Set(["", "0", "f", "false", "n", "no", "none"]);

function declaresPositiveCost(assumptions) {
  const normalized = new Map(Object.entries(assumptions).map(([key, value]) => [
    key.trim().toLowerCase(), String(value).trim().toLowerCase(),
  ]));
  for (const flag of CHARGED) {
    if (FALSE_WORDS.has(normalized.get(flag))) return false;
  }
  for (const [key, value] of normalized) {
    if (!CHARGED.has(key) && floatText(value) > 0) return true;
  }
  return false;
}

function declaredCosts(assumptions, columns) {
  const undeclared = [];
  for (let index = 0; index < columns; index += 1) {
    if (!declaresPositiveCost(assumptions?.[index] ?? {})) undeclared.push(index + 1);
  }
  const detail = undeclared.length === 0 ? "" : `${undeclared.length} trials priced execution at zero `
    + `or left it out of their returns: ${undeclared.slice(0, 5).join(", ")}${undeclared.length > 5 ? "..." : ""}`;
  return gate("declared costs (gate 8)", columns - undeclared.length, columns, ">=", detail);
}

function costStress(returns, costs, multiplier, settings, dsr, minimum, id) {
  const name = "cost stress (gate 9)";
  if (costs === null) {
    return gate(name, NaN, minimum, ">=", `trial ${id} was registered without period_costs, so `
      + "whether its edge survives a higher cost is unknown. Importing an open-source trading bot's optimizer "
      + "records them. Elsewhere, supply period_costs or set cost_multiplier=null to skip");
  }
  const total = sum(costs);
  if (total <= 0) {
    return gate(name, NaN, minimum, ">=", `trial ${id} was charged nothing in any period, so there is `
      + "no cost to stress; a strategy that trades pays something");
  }
  const stressed = returns.map((value, index) => value - (multiplier - 1) * costs[index]);
  const result = calculateDsr(stressed, settings);
  const breakeven = 1 + sum(returns) / total;
  const where = breakeven <= 1 ? "its mean return is already at or below zero at the costs charged"
    : `its mean return reaches zero at ${pythonFixed(breakeven, 2)}x those costs`;
  return gate(name, result.deflated_sharpe_ratio, minimum, ">=", `at ${pythonNumber(multiplier)}x the costs its returns `
    + `were charged (DSR ${pythonNumber(dsr.deflated_sharpe_ratio)} at 1x); ${where}`);
}

function autocorrelationDetail(dsr, returns, periodsPerYear, minimum) {
  const diagnostics = dsr.autocorrelation;
  if (!diagnostics || (!dsr.autocorrelation_adjusted && !diagnostics.significant)) return "";
  const rho = diagnostics.first_order_autocorrelation;
  const signedRho = rho < 0 || Object.is(rho, -0) ? `-${pythonFixed(Math.abs(rho), 2)}` : `+${pythonFixed(rho, 2)}`;
  const test = `lag-1 autocorrelation ${signedRho}, Ljung-Box Q(${diagnostics.ljung_box_lags}) `
    + `p=${pythonNumber(diagnostics.ljung_box_p_value, 2)}`;
  const effective = `${pythonFixed(diagnostics.effective_observations, 0)} effective of ${dsr.observations} observations`;
  if (dsr.autocorrelation_adjusted) {
    return `autocorrelation-adjusted on ${effective} (${test}); IID DSR ${pythonNumber(dsr.iid_deflated_sharpe_ratio)}`;
  }
  const wouldPass = dsr.adjusted_deflated_sharpe_ratio >= minimum ? "PASS" : "FAIL";
  const annual = loSharpe(returns, periodsPerYear, dsr.observed_sharpe);
  const sharpe = annual === null ? "" : `; annualized Sharpe ${pythonFixed(annualizedSharpe(returns, periodsPerYear), 2)} by `
    + `sqrt(${periodsPerYear}) is ${pythonFixed(annual, 2)} by Lo's eta(q)`;
  return `WARNING returns are serially correlated (${test}), which this DSR assumes away: adjusted for it, `
    + `DSR is ${pythonNumber(dsr.adjusted_deflated_sharpe_ratio)} on ${effective} (would ${wouldPass})${sharpe}. `
    + 'Pass autocorrelation="adjust" to judge the adjusted value';
}

/** Judge an aligned registry matrix. Candidate trial IDs start at one. */
export function checkTrials(input) {
  return readInput(() => {
    requireRecord(input, "input");
    const { matrix, candidate_trial_id: id, periods_per_year, effective_trials,
      block_count = 16, candidate_period_costs: costs = null, cost_assumptions,
      require_declared_costs = true, cost_multiplier: multiplier = COST_MULTIPLIER,
      min_dsr: minimum = MIN_DSR, autocorrelation = "report" } = input;
    if (multiplier !== null && !(Number.isFinite(multiplier) && multiplier > 1)) {
      throw new InputError("cost_multiplier", `cost_multiplier must be above 1 (the costs already charged), got ${pythonNumber(multiplier)}`);
    }
    validateMatrix(matrix);
    const columns = matrix[0]?.length ?? 0;
    if (!Number.isSafeInteger(id) || id < 1 || id > columns) {
      const shown = Array.from({ length: Math.min(columns, 10) }, (_, index) => index + 1);
      throw new InputError("candidate_trial_id", `trial ${id} is not registered; registered ids are [${shown.join(", ")}]${columns > 10 ? "..." : ""}`);
    }
    if (input.registered_trials !== undefined && input.registered_trials !== columns) {
      throw new InputError("registered_trials", `registered_trials must match the ${columns} columns in the complete matrix`);
    }
    if (cost_assumptions !== undefined) {
      if (!Array.isArray(cost_assumptions) || cost_assumptions.length !== columns) {
        throw new InputError("cost_assumptions", "cost_assumptions must contain one object per registered trial");
      }
      for (const assumptions of cost_assumptions) requireRecord(assumptions, "cost_assumptions");
    }
    if (costs !== null) {
      if (!Array.isArray(costs) || costs.length !== matrix.length) {
        throw new InputError("period_costs", "period_costs must line up with period_returns, one cost per period; "
          + `got ${costs?.length} costs for ${matrix.length} returns`);
      }
      if (costs.some((cost) => !Number.isFinite(cost) || cost < 0)) {
        throw new InputError("period_costs", "period_costs must be finite and not negative: a cost is what was paid");
      }
    }
    finiteMatrix(matrix);
    const series = Array.from({ length: columns }, (_, column) => matrix.map((row) => row[column]));
    const returns = series[id - 1];
    const trial_sharpes = series.map((values) => annualizedSharpe(values, periods_per_year));
    const pbo = calculatePbo(matrix, block_count);
    const settings = { trial_sharpes, periods_per_year, effective_trials, autocorrelation };
    const dsr = calculateDsr(returns, settings);
    const active = returns.reduce((count, value) => count + Number(value !== 0), 0);
    const result = checks(active, pbo.pbo, dsr.deflated_sharpe_ratio, input, returns.length,
      autocorrelationDetail(dsr, returns, periods_per_year, minimum));
    if (input.stop_loss_fraction != null) result.push(assessStop(returns, input));
    if (require_declared_costs) result.push(declaredCosts(cost_assumptions, columns));
    if (multiplier !== null) result.push(costStress(returns, costs, multiplier, settings, dsr, minimum, id));
    return {
      evidence: "trial matrix",
      candidate_trial_id: id,
      registered_trials: columns,
      periods: returns.length,
      annualized_sharpe: trial_sharpes[id - 1],
      pbo,
      dsr,
      ...verdict(result),
    };
  });
}
