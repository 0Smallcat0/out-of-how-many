import { summaryReads } from "./summary-reads.js";
import { validatedRead } from "../bridge/bridge-actions.js";

export const maxScoreQuestions = 10_000;

export const readTools = Object.entries(summaryReads).map(([name, { description, inputSchema }]) => {
  const schema = structuredClone(inputSchema);
  if (name === "best_score") {
    for (const field of ["questions", "best_correct", "average_correct"]) {
      schema.properties[field].maximum = maxScoreQuestions;
    }
  }
  return { name, description, inputSchema: schema, annotations: { readOnlyHint: true, openWorldHint: false } };
});

/** Run one shared read for the public tools and HTTP endpoints. */
export function runRead({ skill, args }) {
  const tool = readTools.find(item => item.name === skill);
  if (!tool) {
    return { ok: false, field: "skill", reason: "Choose a skill from the agent card." };
  }
  // The exact binomial calculation scales with question count.
  if (skill === "best_score" && Number.isInteger(args?.questions) && args.questions > maxScoreQuestions) {
    return { ok: false, field: "questions", reason: `This service accepts up to ${maxScoreQuestions} questions. Use the browser module for larger checks.` };
  }
  // The bridge validates inputSchema and preserves the engine's refusal details.
  return validatedRead(tool, args);
}
