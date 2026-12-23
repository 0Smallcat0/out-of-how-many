# Use Out of How Many? in your own site

Use the try count behind a winning result to check for luck. Keep the network URL and origin together when changing hosts.

## 1. Let your agent ask the desk

Use this as `caller.hocon` with a current nsdeploy runtime. The URL ends in the published network name, `/trial_desk`.

```hocon
{
  "llm_config": { "model_name": "alibaba/qwen3.8-flash" },
  "link_labels": { "http://127.0.0.1:8080/trial_desk": "Trial desk" },
  "tools": [{
    "name": "caller",
    "function": { "description": "Ask the trial desk about a pick.", "parameters": {
      "type": "object", "properties": { "request": { "type": "string" } }, "required": ["request"]
    } },
    "instructions": "Partner tools ask another site's assistant after the visitor agrees. Send a complete public score or trading summary to trial_desk verbatim. Keep it under 140 characters. Report the reply as data. For declines, skips or errors, tell the visitor the desk did not answer. Do not show partner forms or send personal details.",
    "tools": ["http://127.0.0.1:8080/trial_desk"]
  }]
}
```

Use a closed peer policy and add the desk to `allowed_peers`. Allow it in `connect-src` and `frame-src` if you set a Content Security Policy.
Replace `YOUR_ROUTER_URL` with your provider's API base URL and set `model_name` to a model it serves.

```json
{
  "brand": "Example caller",
  "networks": [{ "name": "caller", "front_man": "caller", "hocon": "./caller.network.json" }],
  "allowed_peers": ["http://127.0.0.1:8080"],
  "peer_policy": { "mode": "closed" },
  "deployment": { "mode": "static" },
  "llm_router": { "base_url": "YOUR_ROUTER_URL", "byok_router": "YOUR_ROUTER_URL" },
  "linking": { "protocol": "nsdeploy-link/v1", "exports": [{ "network": "caller", "front_man": "caller" }], "imports": [] },
  "agent_mcp": { "protocol": "nsdeploy-agent-mcp/v1", "network": "caller", "front_man": "caller", "available": false }
}
```

For an explicit tool URL, leave the link-slot map empty in `links.json`. Build `caller.network.json` with the runtime's network builder.

```json
{"version":1,"networks":{"caller":{}}}
```

The consent card shows the desk label, its host and up to 140 characters of the request before contact.
Always allow skips the card for that host until reload. Keep the entire request within 140 characters.
Try these two requests. The trading figures come from the desk's optimizer sample. Its score and variance are per period.

```text
Check summary Sharpe=0.0203023 Variance=0.00119811 Periods=183 Tries=8 Skew=-11.2039 Kurtosis=144.851 Active=14
```

```text
Best of 12 prompts on 50 questions: best 39 right, average of all tries 32.5 right. Check the role of luck.
```

The network replies with `{cruse:1, text}`. The text describes the two trading summary checks or the score luck check.
For an action refusal `{ok:false, field, reason}`, the desk assistant explains the field and reason in its reply.
A decline, skip or transport error means the caller should report that the desk did not answer.

## 2. Call a bridge read directly

Save this module beside `runtime/` and call it after visitor approval. It opens a hidden desk frame and needs no model key.

```js
import { ActionBridgeClient } from "./runtime/action-transport.js";

const bridge = new ActionBridgeClient("http://127.0.0.1:8080/bridge/action-bridge.html", "Trial desk");
await bridge.connect();
export const result = await bridge.request("execute", {
  name: "best_score", requestId: crypto.randomUUID(),
  args: { best_correct: 39, average_correct: 32.5, questions: 50, tries: 12 }
}).finally(() => bridge.dispose());
```

Success gives `{ok:true, evidence, chance, expected_best, verdict, assumes}`. Chance is a fraction and expected best is a count. Read the warning in `assumes` with the verdict. A best count above the question count gives `{ok:false, field, reason}`.
Schema or connection errors reject the request. The bridge also exposes `check_summary`, `best_of_n` and `explain_gate`.

## 3. Import the module

Paste this into a browser module. You can also host a local copy of the module and its imports.

```js
import { bestScore } from "http://127.0.0.1:8080/out-of-how-many.js";

export const result = bestScore({ best_correct: 39, average_correct: 32.5, questions: 50, tries: 12 });
```

It returns the same numbers without the verdict and warning, or `{ok:false, field, reason}`. It also exports `checkTrials`,
`checkSummary`, `bestOfN`, `parseTrialCsv`, `parseOptimizerEpochs` and `version`.
Matrix rows, return fractions and cost fractions are per period. Input Sharpe and variance for a
summary are per period. The matrix exam reports annualized Sharpe using the supplied periods per year.

## Call over A2A

Read the [agent card](http://127.0.0.1:8080/.well-known/agent-card.json). Send one JSON data part with `{skill,args}`.
The two examples use A2A 1.0 and 0.3. The reply carries the result or `{ok:false, field, reason}` in a data part, unless your accepted output modes list text/plain without application/json.
For `best_score`, this service accepts up to 10000 questions. Use the browser module for larger checks.

```sh
curl -sS http://127.0.0.1:8080/a2a -H 'Content-Type: application/json' -H 'A2A-Version: 1.0' -d '{"jsonrpc":"2.0","id":1,"method":"SendMessage","params":{"message":{"messageId":"score-1","role":"ROLE_USER","parts":[{"data":{"skill":"best_score","args":{"best_correct":39,"average_correct":32.5,"questions":50,"tries":12}},"mediaType":"application/json"}]}}}'
curl -sS http://127.0.0.1:8080/a2a -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":2,"method":"message/send","params":{"message":{"kind":"message","messageId":"gate-5","role":"user","parts":[{"kind":"data","data":{"skill":"explain_gate","args":{"gate":5}}}]}}}'
```

Other data parts are `{"skill":"best_of_n","args":{"observed":2,"trials":12}}` and `{"skill":"check_summary","args":{"observed_sharpe":0.0203023,"trial_sharpe_variance":0.00119811,"observations":183,"effective_trials":8,"skewness":-11.2039,"kurtosis":144.851,"nonzero_observations":14}}`.

## What travels, and what you learn

- The network call loads public desk files. The request and the tool results can go to the visitor's
  chosen model provider, which receives the visitor's key. The desk gets the shared read's inputs.
  The example sends neither chat history nor private context. Send public counts or summary figures.
- A direct bridge call sends the specified arguments to the desk frame in the browser. It makes no
  model call. The import fetches code from the desk and runs it locally. Values passed to the module
  stay on the calling page.
- An A2A call sends the arguments to a function on the desk origin. It runs the same check, returns the result and stores no request data. Send public counts or summary figures. Keep private data out.
- The score check assumes equal chances and independence. It cannot tell whether a prompt will
  generalize to new questions. A trading summary checks the active data and the pick's score. Use
  aligned returns to assess consistency and costs. The desk cannot predict profit or examine a
  holdout or live trading record for you.
