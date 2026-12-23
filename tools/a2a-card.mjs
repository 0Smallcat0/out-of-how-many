import { MAX_TRIALS, summaryReads } from "../desk/assets/summary-reads.js";
import { version } from "../desk/out-of-how-many.js";
import { maxScoreQuestions } from "../desk/assets/run-read.js";

const examples = {
  check_summary: {
    name: "Trading summary", tags: ["trading", "Sharpe"],
    args: {
      observed_sharpe: 0.0203023, trial_sharpe_variance: 0.00119811, observations: 183,
      effective_trials: 8, skewness: -11.2039, kurtosis: 144.851, nonzero_observations: 14,
    },
  },
  best_of_n: {
    name: "Best of several scores", tags: ["scores", "normal"],
    args: { observed: 2, trials: 12 },
  },
  best_score: {
    name: "Correct answers across tries", tags: ["scores", "binomial"],
    args: { best_correct: 39, average_correct: 32.5, questions: 50, tries: 12 },
  },
  explain_gate: {
    name: "Explain a trading check", tags: ["trading", "gates"],
    args: { gate: 5 },
  },
};

export function agentCard(origin) {
  const name = "Out of How Many?";
  const url = `${origin}/a2a`;
  return {
    name,
    description: `Send one JSON data part {skill,args} for a read-only check. The same tools accept MCP Streamable HTTP at ${origin}/mcp. Supply 1 to ${MAX_TRIALS} tries and up to ${maxScoreQuestions} questions. No chat or uploads.`,
    version,
    provider: { organization: name, url: `${origin}/` },
    documentationUrl: `${origin}/CALLING.md`,
    url, preferredTransport: "JSONRPC", protocolVersion: "0.3.0",
    supportedInterfaces: ["1.0", "0.3"].map(protocolVersion => ({ url, protocolBinding: "JSONRPC", protocolVersion })),
    capabilities: { streaming: false, pushNotifications: false, extendedAgentCard: false },
    defaultInputModes: ["application/json", "text/plain"],
    defaultOutputModes: ["application/json", "text/plain"],
    skills: Object.entries(summaryReads).map(([id, { description }]) => {
      const { name, tags, args } = examples[id];
      return { id, name, description, tags, examples: [JSON.stringify({ skill: id, args })] };
    }),
  };
}
