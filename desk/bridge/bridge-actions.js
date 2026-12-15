import { validateData } from "../runtime/actions.js";
import { summaryReads } from "../assets/summary-reads.js";

export function registerActions(actions) {
  for (const [name, { description, inputSchema, execute }] of Object.entries(summaryReads)) {
    actions.register({
      name, description, inputSchema,
      effect: "read", availability: "bridge", callerOrigins: ["*"],
      execute(args) {
        try {
          validateData(inputSchema, args);
          return execute(args);
        } catch (error) {
          const path = error.message.match(/arguments(?:\.(.+?))?\.$/);
          return { ok: false, field: path?.[1] ?? "arguments", reason: error.message };
        }
      },
    });
  }
}
