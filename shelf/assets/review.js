export const privateExample = Object.freeze({
  account_size: "$12,345 (example)",
  notes: "Cash reserve for next month (example)",
});

export const summaryNames = {
  observed_sharpe: "Sharpe", trial_sharpe_variance: "Variance", observations: "Periods",
  effective_trials: "Tries", skewness: "Skew", kurtosis: "Kurtosis", nonzero_observations: "Active",
};

export function approvedSummary(args) {
  return Object.fromEntries(Object.keys(summaryNames).map(field => [field, Number(args[field].toPrecision(6))]));
}

export function summaryRequest(args) {
  const rounded = approvedSummary(args);
  const fields = Object.entries(summaryNames).map(([field, label]) => `${label}=${rounded[field]}`);
  return `Check summary ${fields.join(" ")}`;
}

function sameArguments(actual, expected) {
  return Object.keys(actual).length === Object.keys(expected).length &&
    Object.entries(expected).every(([field, value]) => actual[field] === value);
}

export function summaryLabel(receipt) {
  const result = receipt?.result;
  const checks = result?.checks;
  if (receipt?.status !== "succeeded" || !result?.ok || !Array.isArray(checks) ||
      checks.length !== 2 || checks[0]?.gate !== "data floor (gate 2)" ||
      checks[1]?.gate !== "DSR (gate 4)" || checks.some(check => typeof check.passed !== "boolean")) return null;
  return checks.some(check => check.passed === false) ? "Best label removed" : "Passed the summary check. Full check needs the file.";
}

// The runtime exposes only a truncated trace preview. Intercept its completed
// website-action receipts and bind the full result to the one approved request.
export function createShelfReview(engine, deskNetwork, showBoundary) {
  const desk = new URL(deskNetwork);
  let active = null;
  const showCard = engine.onConsent;
  engine.onConsent = async info => {
    if (!active || info.kind !== "network" || info.peerOrigin !== desk.host ||
        info.requestText !== active.request || active.reviewed) return "decline";
    active.reviewed = true;
    showBoundary(info.requestText, active.args);
    const decision = await showCard(info);
    active.decision = decision === "decline" ? "decline" : "allow";
    return active.decision;
  };

  const execute = engine.actions.execute.bind(engine.actions);
  engine.actions.execute = async (plan, ...options) => {
    const remote = plan.filter(item => new URL(item.entry.base).origin !== new URL(engine.top.base).origin);
    if (!remote.length) return execute(plan, ...options);
    const [item] = remote;
    if (!active || active.decision !== "allow" || active.called || plan.length !== 1 ||
        item.entry.ref !== `${deskNetwork}#check_summary` ||
        !sameArguments(item.args, active.args) || Object.keys(item.slyData || {}).length) {
      throw new Error("The desk action did not match the approved public figures.");
    }
    active.called = true;
    const receipts = await execute(plan, ...options);
    [active.receipt] = receipts || [];
    return receipts;
  };

  return async args => {
    if (active) throw new Error("A summary check is already running.");
    const request = summaryRequest(args);
    if (request.length > 140) throw new Error("The request is too long to show on the approval card.");
    active = { args: approvedSummary(args), request };
    try {
      // New sample checks are independent and carry no previous desk result.
      engine.resetHistory();
      const turn = await engine.runTurn(request, { slyData: { account_context: privateExample } });
      const { decision, receipt } = active;
      if (decision === "decline") return { message: "You declined. The desk was not contacted." };
      const label = summaryLabel(receipt);
      if (!turn.text.trim()) return { message: "The assistant stopped before giving an answer.", label, receipt };
      if (!label) return { message: "No matching summary came back from the desk." };
      return { label, receipt };
    } finally {
      active = null;
    }
  };
}
