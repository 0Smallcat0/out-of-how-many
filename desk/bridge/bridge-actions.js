import { validateData } from "../runtime/actions.js";
import { summaryReads } from "../assets/summary-reads.js";

function hint(rule) {
  const parts = [rule.type === "integer" ? "a whole number" : "a finite number"];
  if (rule.minimum !== undefined) parts.push(`at least ${rule.minimum}`);
  if (rule.maximum !== undefined) parts.push(`at most ${rule.maximum}`);
  return `${rule.description} Send ${parts.join(", ")}.`;
}

export function validatedRead({ name, inputSchema }, args) {
  try {
    validateData(inputSchema, args);
  } catch (error) {
    const field = error.message.match(/arguments\.(.+)\.$/)?.[1] ?? "arguments";
    const fields = inputSchema.properties;
    const advice = Object.hasOwn(fields, field) ? hint(fields[field])
      : `Send an object with these fields: ${Object.keys(fields).join(", ")}.`;
    return { ok: false, field, reason: error.message + " " + advice };
  }
  return summaryReads[name].execute(args);
}

export function registerActions(actions) {
  for (const [name, { description, inputSchema }] of Object.entries(summaryReads)) {
    actions.register({
      name, description, inputSchema,
      effect: "read", availability: "bridge", callerOrigins: ["*"],
      execute(args) {
        return validatedRead({ name, inputSchema }, args);
      },
    });
  }
}
