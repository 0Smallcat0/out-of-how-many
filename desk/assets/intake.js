import { runAgentManual } from "../runtime/runner.js";

// An explicit discrepancy can be resolved before paying for a model turn.
// Read through the same registered tool, so the count and version are auditable.
export function deskIntake(page) {
  let pending;
  return async (ctx, agent, text, parent, chain, tools) => {
    if (!ctx.apiKey || !ctx.isTop || agent !== "intake_clerk") {
      return runAgentManual(ctx, agent, text, parent, chain);
    }
    const current = page.metadata();
    const count = text.match(/\b(\d[\d,]*)\s+(?:hyperopt\s+|optimizer\s+)?(?:epochs?|runs?|tries|attempts?)\b/i);
    const conflict = Number(count?.[1].replaceAll(",", "")) > current.trial_count &&
      !/\b(outside|other|additional|commit|saved|ignore|exclude)\b/i.test(text);
    const followUp = pending && pending.history === ctx.history && pending.question === ctx.history.at(-1)?.content;
    const zero = followUp && /\b(?:no|zero|0) (?:other|extra|additional|outside) (?:tries|runs|epochs|attempts)\b/i.test(text)
      && !/[1-9?]|\b(?:but|except|unless|maybe|not|unsure|commit)\b/i.test(text);
    const previous = pending;
    pending = undefined;
    if (!current.loaded || !(conflict || zero)) {
      return runAgentManual(ctx, agent, text, parent, chain);
    }
    const span = ctx.trace.start("agent", { parent, agent, network: ctx.network.name, origin: ctx.displayOrigin,
      runner: "count clarification", isTopFrontMan: true, invocation: ctx.invocation });
    try {
      const { toolByName } = await tools.buildToolTable(ctx, ctx.network.getAgentSpec(agent), chain, span);
      async function call(name, args) {
        const [reply] = await tools.executeToolCalls(ctx,
          [{ id: crypto.randomUUID(), name, args, entry: toolByName.get(name) }], span, chain);
        if (reply.error) throw reply.error;
        return JSON.parse(reply.content);
      }
      const { result } = await call("website_list_loaded_trials", {});
      if (!result?.ok || !result.loaded) return result?.reason || "Please load the returns file.";
      if (conflict || previous.version !== result.version || previous.known !== result.known_trials) {
        const reason = conflict ? `You mentioned ${count[1]} tries.` : "The selection or saved count changed.";
        const question = `${reason} This file has ${result.trial_count} tries. Were there other tries outside this file?`;
        pending = { history: ctx.history, question, version: result.version, known: result.known_trials };
        return question;
      }
      if (result.form_other_tries.count > 0) return "The form still lists other tries. Please correct the form or confirm the extra tries.";
      const request = "Run the matrix exam with " + JSON.stringify({
        version: result.version, expected_known_trials: result.known_trials, outside_runs: [],
      });
      return (await call("examiner", { request })).text;
    } catch (error) {
      ctx.trace.fail(span, error);
      throw error;
    } finally {
      if (ctx.trace.spans.get(span).status === "running") ctx.trace.end(span);
    }
  };
}
