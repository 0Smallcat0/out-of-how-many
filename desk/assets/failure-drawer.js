import { Engine } from "../runtime/engine.js";
import { reviewActions } from "../runtime/action-transport.js";

export const emptyAnswer = "The assistant stopped before giving an answer.";

export async function runFailure(caseName, {
  origin = location.origin, consent, confirm = reviewActions,
} = {}) {
  const folder = { invalid: "/diagnostics/invalid", cycle: "/diagnostics/cycle" }[caseName] ?? "/diagnostics";
  const engine = new Engine({ originUrl: origin + folder });
  const trace = engine.trace.events;
  let result;
  let receipt;
  const markers = [];
  let modelCalls = 0;
  let cycleTools;
  let message;
  try {
    await engine.loadTop();
    engine.onConsent = consent;
    engine.onActionConfirm = confirm;
    if (caseName === "unknown") {
      engine.actions.register({ base: engine.top.base, network: engine.top.network.name }, {
        name: "demo_write",
        description: "Write a temporary demo marker and simulate losing the reply.",
        effect: "irreversible",
        inputSchema: { type: "object", properties: { marker: { type: "string" } }, required: ["marker"], additionalProperties: false },
        timeoutMs: 125,
        execute({ marker }, { signal }) {
          markers.push(marker);
          return new Promise(resolve => signal.addEventListener("abort", () => resolve({ ok: true }), { once: true }));
        },
      });
      const execute = engine.actions.execute.bind(engine.actions);
      engine.actions.execute = async (...args) => {
        const receipts = await execute(...args);
        [receipt] = receipts || [];
        return receipts;
      };
    }
    // Script the model choices. The engine still compiles, validates, dispatches,
    // checks policy and limits, and executes and times out the action itself.
    if (caseName !== "missing-key") engine.top.llm.chat = async ({ tools, messages }) => {
      const names = tools.map(tool => tool.function.name);
      const reply = { content: "Diagnostic model finished.", toolCalls: [] };
      const call = (name, args = { request: "Run this example." }) => ({
        id: `demo-${modelCalls}-${reply.toolCalls.length}`, type: "function",
        function: { name, arguments: JSON.stringify(args) },
      });
      modelCalls++;
      if (caseName === "cycle") cycleTools = names;
      if (!names.includes("worker")) return reply;
      const hasResult = messages.some(message => message.role === "tool");
      if (caseName === "steps") reply.toolCalls.push(call("worker"));
      else if (!hasResult && caseName === "denied") reply.toolCalls.push(call("denied"));
      else if (!hasResult && caseName === "budget") {
        for (let i = 0; i < 25; i++) reply.toolCalls.push(call("worker"));
      } else if (!hasResult && caseName === "unknown") {
        reply.toolCalls.push(call("website_demo_write", { marker: "temporary demo marker" }));
      }
      return reply;
    };
    result = await engine.runTurn("Run the selected failure example.");
    const failure = trace.find(event => event.kind === "tool" && event.phase === "end" && event.status === "error");
    const skipped = trace.find(event => event.kind === "composition_skip");
    const limit = trace.find(event => event.kind === "composition_limit");
    if (failure) message = failure.error;
    else if (skipped) message = `Composition cycle: ${skipped.target} was skipped because it was ${skipped.reason}.`;
    else if (limit) message = `Request stopped: ${limit.reason}.`;
    else if (receipt?.status === "unknown") message = receipt.error;
    else if (!result.text.trim() && !result.presentation) message = emptyAnswer;
    else if (caseName === "unknown" && !markers.length) message = "You cancelled the demo write.";
  } catch (error) {
    message = error.message;
  }
  return { message: message || "The expected failure was not observed.", result, trace, receipt, writes: markers.length, modelCalls, cycleTools };
}

export function mountFailureDrawer(consent) {
  const drawer = document.getElementById("failure-drawer");
  const buttons = [...drawer.querySelectorAll("button[data-failure]")];
  const status = drawer.querySelector("[role=status]");
  for (const button of buttons) button.addEventListener("click", async () => {
    for (const control of buttons) control.disabled = true;
    status.textContent = "Running the example…";
    try {
      const demoConsent = async info => {
        drawer.querySelector("a").focus();
        return consent(info);
      };
      const { message } = await runFailure(button.dataset.failure, { consent: demoConsent });
      status.textContent = message;
    } finally {
      for (const control of buttons) control.disabled = false;
      button.focus();
    }
  });
  for (const button of buttons) button.disabled = false;
}
