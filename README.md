# Out of How Many?

Bring the best result from a search and count the tries behind it.<br>
Check whether luck could give a prompt or model an equally high score.<br>
For trading, bring the aligned returns and costs to check whether the pick clears the desk's screen.

## The two sites

- The [trial desk](desk/index.html) checks scores and trading results directly in the browser.
- The [strategy shelf](shelf/index.html) asks the desk to check the public numbers behind a Best label. The desk runs two checks from the summary. The full exam needs the returns file. The shelf's check buttons work without a model key, after the visitor allows the request.

The page checks need no model key. The assistant needs a supported model, a browser-accessible router and the visitor's key. It asks for the tries and calls the same calculations. The trading screen does not predict profit.

## Ask with one web address

Each of the four checks is a plain GET request, with no key and no account.

```sh
curl "https://outofhowmany.pages.dev/check?skill=best_score&best_correct=39&average_correct=32.5&questions=50&tries=12"
```

The reply gives the chance that luck alone reaches 39 of 50 with 12 equal tries (0.34) and the best score luck should give (37.87). Agents find the addresses in [llms.txt](https://outofhowmany.pages.dev/llms.txt), and the page links to it in plain sight.

## Call it as a tool

The desk's Streamable HTTP endpoint is `https://outofhowmany.pages.dev/mcp`. Use `server/discover` and `tools/list` with MCP 2026-07-28. Clients using the 2025 handshake can start with `initialize`. No key or account is needed.

```sh
curl https://outofhowmany.pages.dev/mcp \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -H 'MCP-Protocol-Version: 2026-07-28' -H 'Mcp-Method: tools/call' -H 'Mcp-Name: best_score' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{},"io.modelcontextprotocol/clientInfo":{"name":"curl","version":"1"}},"name":"best_score","arguments":{"best_correct":39,"average_correct":32.5,"questions":50,"tries":12}}}'
```

The live site answered on December 23, 2026:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "resultType": "complete",
    "content": [
      {
        "type": "text",
        "text": "{\"ok\":true,\"evidence\":\"luck check on scores\",\"chance\":0.3416323203773815,\"expected_best\":37.866142035864314,\"verdict\":\"Luck can explain this\",\"assumes\":\"This treats the tries as independent. Tries on the same questions can move together, so the check can make a lucky high score look more likely.\"}"
      }
    ],
    "structuredContent": {
      "ok": true,
      "evidence": "luck check on scores",
      "chance": 0.3416323203773815,
      "expected_best": 37.866142035864314,
      "verdict": "Luck can explain this",
      "assumes": "This treats the tries as independent. Tries on the same questions can move together, so the check can make a lucky high score look more likely."
    },
    "isError": false
  }
}
```

With the desk open in a WebMCP browser, the same four tools run locally. Call `best_score`, `best_of_n`, `check_summary` or `explain_gate` with the figures directly. Score checks label a chance below 5% as “Luck rarely does this”. Read `assumes` before interpreting a verdict.

## Use it in your own site

The [caller guide](desk/CALLING.md) has working examples for a partner network, a direct bridge read and a dependency-free browser module.

## A2A

Clients can discover the [desk card](https://outofhowmany.pages.dev/.well-known/agent-card.json) and call the four read-only checks over A2A 1.0 or 0.3 using JSON-RPC. Send public counts or summary figures. The function stores no request data. See [Call over A2A](desk/CALLING.md#call-over-a2a) for requests and limits.

## Outside agents, before and after

The [first question set](conformance/agents/tasks-1.json) and [second question set](conformance/agents/tasks-2.json) asked agents to use a web request tool. The change under study added GET addresses and `llms.txt`. These runs predate MCP and WebMCP. The [run records](conformance/agents/results.json) give outcomes, request counts and elapsed time. [requests.json](conformance/agents/requests.json) lists what each run asked for, in order. Addresses on 127.0.0.1 are local copies of the two sites. Retries are not recorded. The request tool is outside this repository.

<!-- agents:start -->
| Questions | Agent | Site | Right | Requests, median | Seconds, median |
| --- | --- | --- | ---: | ---: | ---: |
| Set 1 | OpenAI command-line agent | same pages without agent files | 20 of 20 | 5 | 48 |
| Set 1 | OpenAI command-line agent | site before the change | 20 of 20 | 5 | 59 |
| Set 1 | Anthropic command-line agent | site before the change | 20 of 20 | 5 | 19 |
| Set 1 | Nemotron 3 Ultra (NVIDIA, open weights) | same pages without agent files | 1 of 20 | 12 | 62 |
| Set 1 | Nemotron 3 Ultra (NVIDIA, open weights) | site before the change | 8 of 20 | 10.5 | 39 |
| Set 1 | Flint 1.1 (Recursive, free route) | site before the change | 3 of 20 | 15.5 | 191 |
| Set 2 | Nemotron 3 Ultra (NVIDIA, open weights) | site before the change | 2 of 10 | 12 | 108 |
| Set 2 | Nemotron 3 Ultra (NVIDIA, open weights) | changed site, local build | 10 of 10 | 3.5 | 26 |
| Set 2 | Nemotron 3 Ultra (NVIDIA, open weights) | changed site, public address | 9 of 10 | 4 | 20 |
| Set 2 | Qwen3.8 27B (Alibaba, open weights) | changed site, local build | 10 of 10 | 4.5 | 7 |
<!-- agents:end -->

In 11 of the 12 runs that Nemotron failed on Set 1 before the change, it never requested the caller guide, `CALLING.md`. The GET addresses and `llms.txt` answer that.

The table covers complete groups. Only Nemotron completed Set 2 both before and after the change. Its score rose from 2 of 10 to 10 of 10 locally and 9 of 10 at the public address. Qwen already got 7 of 7 right in its partial run before the change.

The incomplete groups in [results.json](conformance/agents/results.json) include weaker results. On the changed local site Flint got 3 of 6 right and gpt-oss-120b got 2 of 3 right with one wrong answer. Qwen got 1 of 1 right at the public address. On pages without agent files Flint got 0 of 9 on Set 1 and Nemotron got 0 of 3 on Set 2. These small samples cannot establish a general gain across models.

## What counting the tries changed

The experiment runs 1,000 seeded searches per world. Each rule judges the same pick, chosen by the highest annualized Sharpe ratio, a measure of gains relative to swings. The noise has zero mean after costs. The full exam counts all 20 or 100 tries, including in the world where the tries have 0.8 correlation. It also checks consistency across splits and scores the pick at higher costs.

| Search | Looked good | Tested without the try count | Counted the tries |
| --- | ---: | ---: | ---: |
| W1, Noise, 20 tries, 1,000 days | 382 (35.24–41.25%) | 633 (60.27–66.23%) | 0 (0.00–0.38%) |
| W2, Noise, 100 tries, 1,000 days | 890 (86.91–90.79%) | 993 (98.56–99.66%) | 0 (0.00–0.38%) |
| W3, Noise, 20 correlated tries, 1,000 days | 93 (7.65–11.26%) | 180 (15.74–20.50%) | 0 (0.00–0.38%) |
| W4, Real Sharpe 2, 20 tries, 1,000 days | 983 (97.29–98.94%) | 996 (98.98–99.84%) | 309 (28.11–33.83%) |
| W5, Real Sharpe 2, 20 tries, 2,000 days | 998 (99.27–99.95%) | 1,000 (99.62–100.00%) | 867 (84.45–88.66%) |
| W6, Real Sharpe 3, 20 tries, 1,000 days | 1,000 (99.62–100.00%) | 1,000 (99.62–100.00%) | 915 (89.61–93.07%) |

Each cell gives the number kept and the Wilson 95% interval on its rate. In W3, correlation reduced the number kept by the two simpler rules. In W4–W6 every pick kept by the full exam was the planted real try. In W4 the simple rule kept 23 other picks and the test without the try count kept 28. The fixed-column calibration kept 56 of 1,000 (4.34–7.20%), which includes the expected 5%.

See the [design, seeds, per-search records, counts and Wilson intervals](conformance/experiment/results.json). Run `node tools/search-experiment.mjs --check` to recompute 50 seeds per world and validate every stored count. Run the command without `--check` to regenerate the experiment in one low-priority process. Refresh the desk table with `node tools/build-experiment-page.mjs`.

## Build and test

Use Node.js 26.15.0, Git and `tar` for the commands below. The test command passes a directory to Node's test runner. Network builds and the browser driver use the public upstream toolchain in an adjacent `upstream` checkout. Run these setup commands from the project root.

```sh
git clone https://github.com/cognizant-ai-labs/agentic-web.git ../upstream
git -C ../upstream checkout c664b0f2a7b8bb9a7d2a82468dfe474c4725001a
```

Run the checks from the project checkout.

```sh
npm ci
node --test --test-concurrency=1 tests/
node ../upstream/skills/agentify-website/scripts/build_network.mjs desk/trial_desk.hocon --manifest desk/agent-manifest.json --check
node tools/build-shelf.mjs --check
node tools/build-sites.mjs
node tools/m6-browser.mjs
```

The archive test uses the checkout's `HEAD`. Browser verification needs Chrome, a temporary profile and free loopback ports. Set `CHROME` if Chrome is outside a standard install location. The driver uses a local scripted router and a fake key. The [conformance evidence](conformance/evidence.md) lists the recorded checks.

The static build writes `dist/desk` and `dist/shelf`, including the runtime in each. Their defaults are `http://127.0.0.1:8080` and `http://localhost:8081`. For a live build, set `DESK_ORIGIN` and `SHELF_ORIGIN` to the public HTTPS origins before running `tools/build-sites.mjs`. It checks both networks and audits origins, including the caller guide. Serve the build roots with the response rules in their `_headers` files.

For Cloudflare Pages, run Wrangler from this project root so it bundles the three files in `functions/`, and pass the absolute path to `dist/desk`. The desk routes file sends `/a2a`, `/check` and `/mcp` to them. Serve `dist/shelf` from a working directory without a `functions/` folder. Both sites use a top-level `404.html` for unknown paths.

## Statistics and license

The trading engine ports the [trialgate source at b1629cb](https://github.com/0Smallcat0/trialgate/tree/b1629cb4cc3d9d3dcefde57b4236806207bd2efd). The [reference vectors](desk/verify/reference-vectors.json) verify the port. The score check computes a binomial tail and expected maximum from correct-answer counts under equal, independent tries.

The project is [MIT licensed](LICENSE). See the [notice](NOTICE) and the [Apache 2.0 runtime license](desk/runtime/LICENSE.txt) for the runtime attribution.
