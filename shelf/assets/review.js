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
  const run = engine.runTurn.bind(engine);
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

  // Bind verbatim relay steps to this review. The shelf keeper and the
  // examiner still run on the visitor's model. All tools, including the
  // partner call, go through the runtime's permission and trace machinery.
  engine.agentRunner = async (ctx, agent, text, parent, chain, tools) => {
    const target = ctx.isTop && agent === "summary_clerk" ? "trial_desk"
      : !ctx.isTop && ctx.network.name === "trial_desk" && agent === "intake_clerk" ? "examiner" : null;
    if (!target || !active) {
      const { runAgentManual } = await import("../runtime/runner.js");
      return runAgentManual(ctx, agent, text, parent, chain);
    }
    if (text !== active.request) throw new Error("The summary did not match the selected sample.");
    const span = ctx.trace.start("agent", { parent, agent, origin: ctx.displayOrigin,
      network: ctx.network.name, runner: "verbatim relay", invocation: ctx.invocation });
    try {
      const { toolByName } = await tools.buildToolTable(ctx, ctx.network.getAgentSpec(agent), chain, span);
      const [result] = await tools.executeToolCalls(ctx, [{
        id: crypto.randomUUID(), name: target, args: { request: text }, entry: toolByName.get(target),
      }], span, chain);
      if (result.error) throw result.error;
      ctx.trace.end(span);
      return result.content.startsWith("{") ? JSON.parse(result.content).text : result.content;
    } catch (error) {
      ctx.trace.fail(span, error);
      throw error;
    }
  };

  const begin = args => {
    if (active) throw new Error("A summary check is already running.");
    const request = summaryRequest(args);
    if (request.length > 140) throw new Error("The request is too long to show on the approval card.");
    active = { args: approvedSummary(args), request };
    return request;
  };

  const review = async (args, options) => {
    const request = begin(args);
    try {
      // New sample checks are independent and carry no previous desk result.
      engine.resetHistory();
      const turn = await run(request, { ...options, slyData: { account_context: privateExample } });
      const { decision, receipt } = active;
      if (decision === "decline") return { turn, message: "You declined. The desk was not contacted." };
      const label = summaryLabel(receipt);
      if (!turn.text.trim()) return { turn, message: "The assistant stopped before giving an answer.", label, receipt };
      if (!label) return { turn, message: "No matching summary came back from the desk." };
      return { turn, label, receipt };
    } finally {
      active = null;
    }
  };

  // Without a model key the page asks the desk itself. The visitor approves
  // the same card, and the same seven figures go through one bridge read.
  review.direct = async (args, readDesk) => {
    const request = begin(args);
    try {
      const decision = await engine.onConsent({ kind: "network", peerLabel: "Trial desk", peerOrigin: desk.host, requestText: request });
      const turn = { text: "" };
      if (decision === "decline") return { turn, message: "You declined. The desk was not contacted." };
      const receipt = { status: "succeeded", result: await readDesk(active.args) };
      const label = summaryLabel(receipt);
      if (!label) return { turn, message: "No matching summary came back from the desk." };
      return { turn, label, receipt, message: "The desk returned both summary checks. No model was used." };
    } finally {
      active = null;
    }
  };
  return review;
}
