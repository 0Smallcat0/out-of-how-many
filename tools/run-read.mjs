import { summaryReads } from "../desk/assets/summary-reads.js";
import { registerActions } from "../desk/bridge/bridge-actions.js";
import { maxScoreQuestions } from "./a2a-card.mjs";

const actions = new Map();
registerActions({ register: action => actions.set(action.name, action) });

/** Run one shared read for a caller that reaches the desk over HTTP. */
export function runRead({ skill, args }) {
  if (typeof skill !== "string" || !Object.hasOwn(summaryReads, skill)) {
    return { ok: false, field: "skill", reason: "Choose a skill from the agent card." };
  }
  // The exact binomial calculation scales with question count.
  if (skill === "best_score" && Number.isInteger(args?.questions) && args.questions > maxScoreQuestions) {
    return { ok: false, field: "questions", reason: `A2A accepts up to ${maxScoreQuestions} questions. Use the browser module for larger checks.` };
  }
  // The bridge validates inputSchema and preserves the engine's refusal details.
  return actions.get(skill).execute(args);
}
