import { agentCard } from "./a2a-card.mjs";
import { maxScoreQuestions } from "../desk/assets/run-read.js";
import { MAX_TRIALS } from "../desk/assets/summary-reads.js";

/** A ready address for every shared read, using the agent card's examples. */
export function checkUrls(desk) {
  return Object.fromEntries(agentCard(desk).skills.map(({ id, examples }) =>
    [id, `${desk}/check?${new URLSearchParams({ skill: id, ...JSON.parse(examples[0]).args })}`]));
}

export function deskText(desk, shelf) {
  const urls = checkUrls(desk);
  return `# Out of How Many?

> Counts the tries behind a best result and says how high luck alone would go. Four read-only checks answer over plain web requests, with no key and no account.

## Check with one GET request

Change the figures in the address. JSON results include a verdict and assumptions (assumes).
For either score check, a chance below 0.05 means "Luck rarely does this". The tries must be independent.

- Best score of several tries on the same questions: ${urls.best_score}
  Reply: chance (fraction from 0 to 1 that luck alone reaches the best score or more) and expected_best (the best score luck alone should give).
- Best of several standardized scores: ${urls.best_of_n}
  Reply: the chance and the expected maximum for independent normal draws.
- Trading backtest summary, all figures per period: ${urls.check_summary}
  Supply the variance of per-period Sharpe ratios across tries. The check uses effective_trials as given and cannot infer correlations. Normal kurtosis is 3.
  Reply: the deflated Sharpe ratio, the data floor and whether each check passed.
- What a numbered trading check means: ${urls.explain_gate}

## Limits

- tries, trials and effective_trials are whole numbers from 1 to ${MAX_TRIALS}.
- questions is a whole number from 1 to ${maxScoreQuestions}. best_correct is a whole number from 0 to questions. average_correct must be between 0 and best_correct. A zero average requires a zero best.
- null_standard_deviation must be positive. trial_sharpe_variance cannot be negative.
- observations must be at least 3. Optional nonzero_observations ranges from 0 to observations. Both are whole counts.
- gate is a whole number from 1 to 9. All figures must be finite.

A refusal has ok=false, field and reason. Send public figures only.

## Other ways in

- WebMCP: supported browsers expose these four read-only tools on the desk page. They run locally.
- [MCP](${desk}/mcp): Streamable HTTP. Use tools/list and tools/call with the same names and figures. [Server details](${desk}/.well-known/mcp.json).
- [Caller guide](${desk}/CALLING.md): ask from your own site's agent, the browser bridge, the JavaScript module and A2A.
- [Agent card](${desk}/.well-known/agent-card.json): the same four checks over A2A 1.0 and 0.3.
- [Agent manifest](${desk}/agent-manifest.json): the agent network on this page.
- [Strategy shelf](${shelf}/): a demo site that asks this desk before it keeps a Best label.
`;
}

const shelfNames = { epochs: "Open-source trading bot optimizer (first on the shelf, labelled Best until it is checked)", planted: "Simulated strategy (second)" };

export function shelfText(desk, shelf, samples) {
  const rows = Object.entries(shelfNames).map(([key, name]) => `- ${name}: key "${key}" in samples.json, ` +
    `best of ${samples[key].effective_trials} tries over ${samples[key].observations} periods.`);
  return `# Strategy shelf

> A demo shelf that ranks two trading strategies. Before the first one keeps its Best label, the shelf's assistant asks another site, Out of How Many?, to check the figures.

## What is on the shelf

${rows.join("\n")}

The figures are in [samples.json](${shelf}/samples.json), all per period. effective_trials is the number of tries and observations is the number of periods.

## Check a strategy

The shelf relies on ${desk}/ and on no other site. Put a strategy's seven figures from samples.json into this address. The reply is JSON.

${checkUrls(desk).check_summary}

The desk's own guide for agents is ${desk}/llms.txt

## Other ways in

- [Agent manifest](${shelf}/agent-manifest.json): the agent network on this page and the one peer it may contact.
`;
}
