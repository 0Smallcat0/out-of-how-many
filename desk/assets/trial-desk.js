import { checkTrials } from "./engine/gates.js";
import { parseOptimizerEpochs, parseTrialCsv, InputError, readInput } from "./engine/parse.js";
import { finiteMatrix, validateMatrix } from "./engine/pbo.js";
import { TrialRegistry, refuse, registryText, strategyKey } from "./registry.js";
import { DSR_DEFINITION, MAX_TRIALS, STEPS, summaryReads } from "./summary-reads.js";
import { compoundReturns, noisePick } from "./returns-picture.js";

export const MAX_FILE_SIZE = 12 * 1024 * 1024;
export { MAX_TRIALS };

function finiteReport(result) {
  // On failed cost gates the engine can return NaN to mean a metric was unavailable.
  return JSON.parse(JSON.stringify(result));
}

export function importTrials(name, text, sample) {
  if (!registryText(name)) return refuse("file", "Use a file name of 1 to 120 printable characters.");
  if (typeof text !== "string" || text.length > MAX_FILE_SIZE) return refuse("file", "Choose a file up to 12 MiB.");
  if (!text.trim()) return refuse("file", "The file is empty. Choose a file with returns for at least two tries.");
  const optimizer = /\.json$/i.test(name);
  if (!optimizer && !/\.csv$/i.test(name)) return refuse("file", "Choose a CSV or optimizer JSON file.");
  const parsed = optimizer ? parseOptimizerEpochs(text.replace(/^\uFEFF/, "")) : parseTrialCsv(text);
  if (!parsed.ok) return parsed;
  return readInput(() => {
    const input = optimizer ? parsed.input : parsed;
    const { matrix, candidate_period_costs } = input;
    validateMatrix(matrix);
    const count = matrix[0]?.length ?? 0;
    if (count < 2) throw new InputError("matrix", "Include at least two tries, one per column.");
    if (matrix.length < 16) throw new InputError("matrix", "Include at least 16 periods, one per row.");
    if (count > 500) throw new InputError("matrix", "This desk accepts up to 500 trial columns.");
    if (input.registered_trials !== undefined && input.registered_trials !== count) {
      throw new InputError("registered_trials", `Set the declared count to ${count}, the number of columns with returns.`);
    }
    finiteMatrix(matrix);
    const columns = parsed.columns ?? Array.from({ length: count }, (_, index) => `Epoch ${index + 1}`);
    if (columns.some(column => !registryText(column))) {
      throw new InputError("columns", "Column names must contain 1 to 120 printable characters.");
    }
    if (JSON.stringify(columns).length > 24000) throw new InputError("columns", "Shorten the trial column names.");
    const finalReturns = compoundReturns(matrix);
    const candidate = sample === "noise" ? noisePick(matrix).bestColumn
      : input.candidate_trial_id ?? 1;
    if (!Number.isInteger(candidate) || candidate < 1 || candidate > count) {
      throw new InputError("candidate_trial_id", "The candidate must identify a loaded trial column.");
    }
    const periodsPerYear = input.periods_per_year ?? 252;
    if (!Number.isSafeInteger(periodsPerYear) || periodsPerYear < 1) {
      throw new InputError("periods_per_year", "Periods per year must be a positive integer.");
    }
    if (input.stop_loss_fraction != null && !(Number.isFinite(input.stop_loss_fraction) &&
          input.stop_loss_fraction > 0 && input.stop_loss_fraction < 1)) {
      throw new InputError("stop_loss_fraction", "The stop fraction must be strictly between 0 and 1.");
    }
    if (input.horizon_years != null && !(Number.isFinite(input.horizon_years) && input.horizon_years > 0)) {
      throw new InputError("horizon_years", "The stop horizon must be positive.");
    }
    // Only published input fields enter the engine. Files cannot disable gates,
    // supply their own thresholds, or change the CSCV block count.
    const shippedCsv = sample === "noise" || sample === "planted";
    const assumptions = sample === "noise" ? { round_trip_bps: "10" }
      : { per_period_cost_bps: candidate_period_costs?.find(value => value > 0) * 10_000 };
    return {
      matrix, columns, candidate, matrixCandidate: candidate, periodsPerYear, optimizer, fixedCosts: optimizer || shippedCsv,
      candidate_period_costs, finalReturns,
      cost_assumptions: shippedCsv ? columns.map(() => assumptions) : input.cost_assumptions,
      stop_loss_fraction: sample === "noise" ? 0.15 : input.stop_loss_fraction, horizon_years: input.horizon_years,
    };
  });
}

export class TrialDesk {
  #loaded = null;
  #version = 0;

  constructor(registry = new TrialRegistry(), jobs = { importTrials, checkTrials }) {
    this.registry = registry;
    this.jobs = jobs;
    this.onCommit = () => {};
  }

  load(name, text) {
    return this.#accept(name, importTrials(name, text));
  }

  async loadInBackground(name, text, sample) {
    return this.#accept(name, await this.jobs.importTrials(name, text, sample));
  }

  #accept(name, parsed) {
    if (!parsed.ok) return parsed;
    this.#loaded = {
      ...parsed, file: name, strategy: name.trim(), version: ++this.#version,
      costBps: null, costOwner: null, otherCount: null, otherSource: "",
    };
    return this.metadata();
  }

  clear() {
    this.#loaded = null;
  }

  picture() {
    return this.#loaded?.finalReturns;
  }

  select({ strategy, candidate, periodsPerYear, ...form }) {
    const loaded = this.#loaded;
    if (!loaded) return refuse("file", "Load trial returns first.");
    if (!registryText(strategy)) return refuse("strategy", "Enter a strategy name of 1 to 120 printable characters.");
    if (!Number.isInteger(candidate) || candidate < 1 || candidate > loaded.columns.length) {
      return refuse("candidate_trial_id", "Select a loaded trial column.");
    }
    if (!Number.isSafeInteger(periodsPerYear) || periodsPerYear < 1) {
      return refuse("periods_per_year", "Periods per year must be a positive integer.");
    }
    const { costBps = loaded.costBps, costOwner = loaded.costOwner,
      otherCount = loaded.otherCount, otherSource = loaded.otherSource } = form;
    const next = { strategy: strategy.trim(), candidate, periodsPerYear, costBps, costOwner, otherCount, otherSource };
    if (Object.entries(next).every(([name, value]) => Object.is(loaded[name], value))) return this.metadata();
    this.#loaded = { ...loaded, ...next, version: ++this.#version };
    return this.metadata();
  }

  metadata(loaded = this.#loaded) {
    if (!loaded) return { ok: true, loaded: false };
    const { file, strategy, version, columns, matrix, candidate, periodsPerYear, optimizer } = loaded;
    return {
      ok: true, loaded: true, file, strategy, version, columns: [...columns],
      trial_count: columns.length, periods: matrix.length, candidate_trial_id: candidate,
      periods_per_year: periodsPerYear, format: optimizer ? "optimizer JSON" : "returns CSV",
      needs_cost_declaration: !loaded.fixedCosts,
      needs_cost_owner: !loaded.fixedCosts && loaded.candidate_period_costs != null,
    };
  }

  async #registryCount(strategy) {
    if (strategy === undefined) return { ok: true, count: 0, others: [] };
    if (!registryText(strategy)) return refuse("strategy", "Enter a strategy name of 1 to 120 printable characters.");
    const verified = await this.registry.verify();
    if (!verified.ok) return verified;
    const key = strategyKey(strategy);
    let count = 0;
    const others = new Map();
    for (const entry of verified.entries) {
      const entryKey = strategyKey(entry.strategy);
      if (entryKey === key) count++;
      else if (others.has(entryKey)) others.get(entryKey).count++;
      else others.set(entryKey, { strategy: entry.strategy.trim(), count: 1 });
    }
    return { ok: true, count, others: [...others.values()] };
  }

  async listLoadedTrials() {
    const loaded = this.#loaded;
    if (!loaded) return this.metadata();
    const registry = await this.#registryCount(loaded.strategy);
    if (!registry.ok) return registry;
    if (this.#loaded !== loaded) return refuse("version", "The loaded trial selection changed. Read the current file again.");
    return {
      ...this.metadata(loaded),
      committed_trials: registry.count,
      known_trials: loaded.columns.length + registry.count,
      other_saved_strategies: registry.others,
      form_other_tries: Number.isNaN(loaded.otherCount) ? { status: "invalid" }
        : loaded.otherCount === null ? { status: "blank" }
          : { status: "entered", count: loaded.otherCount, source: loaded.otherSource },
    };
  }

  async checkTrials({ version, expected_known_trials, outside_runs, stop_loss_fraction, horizon_years }) {
    const loaded = this.#loaded;
    if (!loaded) return refuse("file", "Load trial returns first.");
    if (version !== loaded.version) return refuse("version", "The loaded trial selection changed. Read the current file again.");
    if (horizon_years !== undefined && stop_loss_fraction === undefined && loaded.stop_loss_fraction == null) {
      return refuse("stop_loss_fraction", "Provide a stop fraction when setting a horizon.");
    }
    const { otherCount, otherSource } = loaded;
    if (otherCount !== null && (!Number.isSafeInteger(otherCount) || otherCount < 0)) {
      return refuse("outside_runs", "Enter a whole number of zero or more on the page.");
    }
    const outsideAnswered = outside_runs !== undefined || otherCount !== null;
    const runs = outside_runs ?? (otherCount > 0 ? [{ source: otherSource, count: otherCount }] : []);
    const seen = new Set();
    const outside = [];
    for (const { source, count } of runs) {
      if (!Number.isSafeInteger(count) || count < 1) return refuse("outside_runs", "Enter a positive whole count for each source.");
      if (!registryText(source)) return refuse("source", "Name where each group of outside trials came from.");
      const label = source.trim();
      const key = label.toLowerCase();
      if (seen.has(key)) return refuse("source", "Combine outside trials from the same source.");
      seen.add(key);
      outside.push({ source: label, count });
    }
    const outsideTotal = outside.reduce((total, run) => total + run.count, 0);
    if (outsideTotal < otherCount) {
      return refuse("outside_runs", `The page counts ${otherCount} other tries. The request counts ${outsideTotal}. Include at least the tries entered on the page.`);
    }
    const registry = await this.#registryCount(loaded.strategy);
    if (!registry.ok) return registry;
    if (this.#loaded !== loaded) return refuse("version", "The loaded trial selection changed. Read the current file again.");
    if (expected_known_trials !== undefined && expected_known_trials !== loaded.columns.length + registry.count) {
      return refuse("expected_known_trials", "The registry count changed. Read it again and reconfirm the total.");
    }
    const total = loaded.columns.length + registry.count + outsideTotal;
    if (total > MAX_TRIALS) return refuse("outside_runs", "The total exceeds one million trials.");
    if (loaded.costBps !== null && (!Number.isFinite(loaded.costBps) || loaded.costBps < 0)) {
      return refuse("cost_assumptions", "Enter zero or a positive trading cost on the page.");
    }
    const owner = loaded.fixedCosts ? loaded.matrixCandidate : loaded.costOwner;
    const costs = owner === loaded.candidate ? loaded.candidate_period_costs : null;
    const costAdvice = !loaded.fixedCosts && loaded.candidate_period_costs && !costs
      ? owner === null ? "Choose which try the costs in this file belong to."
        : `This file's costs belong to ${loaded.columns[owner - 1]}. Check that try or choose a file with costs for the pick.`
      : "Include a nonzero cost series for the pick.";
    const costAssumptions = loaded.costBps > 0 && !loaded.fixedCosts
      ? loaded.columns.map(() => ({ fee_bps: loaded.costBps })) : loaded.cost_assumptions;
    const result = await this.jobs.checkTrials({
      matrix: loaded.matrix,
      candidate_trial_id: loaded.candidate,
      periods_per_year: loaded.periodsPerYear,
      registered_trials: loaded.columns.length,
      effective_trials: total,
      candidate_period_costs: costs,
      cost_assumptions: costAssumptions,
      stop_loss_fraction: stop_loss_fraction ?? loaded.stop_loss_fraction,
      horizon_years: horizon_years ?? loaded.horizon_years,
    });
    if (this.#loaded !== loaded) return refuse("version", "The loaded trial selection changed. Read the current file again.");
    return matrixReport(result, loaded.columns.length, registry, outside, loaded.strategy, outsideAnswered, {
      ...(loaded.fixedCosts ? {} : { 8: "Use Trading cost already taken out of every try to enter a cost above zero." }),
      9: costAdvice,
    });
  }

  async checkSummary({ strategy, nonzero_observations, ...summary }) {
    const registry = await this.#registryCount(strategy);
    if (!registry.ok) return registry;
    if (summary.effective_trials + registry.count > MAX_TRIALS) return refuse("effective_trials", "The total exceeds one million trials.");
    const result = summaryReads.check_summary.execute({
      ...summary, effective_trials: summary.effective_trials + registry.count, nonzero_observations,
    });
    return result.ok ? finiteReport({
      ...result, committed_trials: registry.count, other_saved_strategies: registry.others,
      note: "Conditional on the supplied moments and observation count. Matrix evidence is needed for qualification.",
      outside_page: STEPS,
    }) : result;
  }

  async bestOfN({ strategy, ...input }) {
    const registry = await this.#registryCount(strategy);
    if (!registry.ok) return registry;
    if (input.trials + registry.count > MAX_TRIALS) return refuse("trials", "The total exceeds one million trials.");
    const result = summaryReads.best_of_n.execute({ ...input, trials: input.trials + registry.count });
    if (!result.ok) return result;
    return { ...result, committed_trials: registry.count, other_saved_strategies: registry.others, outside_page: STEPS };
  }

  explainGate(args) {
    return summaryReads.explain_gate.execute(args);
  }

  async runNoiseDemo() {
    const response = await fetch(new URL("../samples/noise-450.csv", import.meta.url));
    if (!response.ok) return refuse("sample", "The random-walk sample could not be loaded.");
    const parsed = await this.jobs.importTrials("noise-450.csv", await response.text(), "noise");
    if (!parsed.ok) return parsed;
    const result = await this.jobs.checkTrials({
      matrix: parsed.matrix, candidate_period_costs: parsed.candidate_period_costs,
      candidate_trial_id: parsed.candidate, periods_per_year: parsed.periodsPerYear,
      effective_trials: parsed.columns.length, cost_assumptions: parsed.cost_assumptions,
      stop_loss_fraction: parsed.stop_loss_fraction,
    });
    return matrixReport(result, parsed.columns.length, { count: 0, others: [] }, [], "Random-walk sample", true);
  }

  async commitTrial(args) {
    const result = await this.registry.append(args);
    if (result.ok) {
      try {
        this.onCommit(result);
      } catch (error) {
        console.error("The trial was committed but its receipt could not be displayed.", error);
      }
    }
    return result;
  }
}

function matrixReport(result, loaded, registry, outside, strategy, outsideAnswered, gateAdvice = {}) {
  if (!result.ok) return result;
  const { count: committed, others } = registry;
  const total = loaded + committed + outside.reduce((sum, run) => sum + run.count, 0);
  const incomplete = total > loaded;
  const qualification = result.passed && (incomplete || !outsideAnswered) ? "INCOMPLETE EVIDENCE" : result.qualification;
  return finiteReport({
    ok: true, evidence: result.evidence, qualification, strategy,
    candidate_trial_id: result.candidate_trial_id, periods: result.periods,
    annualized_sharpe: result.annualized_sharpe,
    pbo: result.pbo.pbo, dsr: result.dsr.deflated_sharpe_ratio, splits: result.pbo.combinations_evaluated,
    dsr_definition: DSR_DEFINITION,
    checks: result.checks, gate_advice: gateAdvice,
    outside_answered: outsideAnswered,
    ...(outsideAnswered ? {} : { outside_note: "Enter how many other tries there were, or 0 if there were none." }),
    other_saved_strategies: others,
    trials: { loaded, committed, outside, total, pbo_coverage: loaded },
    coverage_note: incomplete
      ? `DSR counts all ${total} trials. PBO uses only the ${loaded} loaded columns. Full coverage is needed for qualification.`
      : `DSR and PBO both use the ${loaded} loaded trials.`,
    registry: { gate: 1, status: committed ? "local chain verified" : "no local commits counted" },
    outside_page: STEPS,
  });
}
