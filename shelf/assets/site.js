import { boot } from "../runtime/index.js";
import { ActionBridgeClient } from "../runtime/action-transport.js";
import { createShelfReview, privateExample, summaryNames } from "./review.js";

const get = id => document.getElementById(id);
const status = get("shelf-status");
const buttons = [...document.querySelectorAll("[data-sample]")];
const number = new Intl.NumberFormat("en");
const percent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 2 });

async function mount() {
  const { engine } = await boot("#agent-app");
  const inputBar = document.querySelector("#agent-app .ns-inputbar");
  inputBar.hidden = !engine.byokKey;
  const response = await fetch("./samples.json");
  if (!response.ok) throw new Error("The shelf samples could not be loaded.");
  const samples = await response.json();
  const [network] = Object.keys(engine.top.network.linkLabels);
  get("desk-link").href = new URL("/", network);
  get("private-account").textContent = privateExample.account_size;
  get("private-notes").textContent = privateExample.notes;
  for (const [sample, args] of Object.entries(samples)) {
    get(`meta-${sample}`).textContent = `${args.effective_trials} tries in the file`;
  }

  const review = createShelfReview(engine, network, (request, args) => {
    get("boundary-request").textContent = request;
    get("boundary-values").replaceChildren(...Object.entries(args).map(([field, value]) => {
      const row = document.createElement("li");
      row.textContent = `${summaryNames[field]} = ${value}`;
      return row;
    }));
    get("boundary").hidden = false;
    queueMicrotask(() => {
      const title = document.querySelector(".ns-consent-title");
      if (!title) return;
      title.tabIndex = -1;
      title.focus({ preventScroll: true });
      document.querySelector(".review-layout").scrollIntoView({ block: "start" });
      title.closest(".ns-consent").scrollIntoView({ block: "nearest" });
    });
  });

  // The desk's own bridge page answers in a hidden frame. No model or key is involved.
  const readDesk = async args => {
    const bridge = new ActionBridgeClient(new URL("/bridge/action-bridge.html", network).href, "Trial desk");
    try {
      await bridge.connect();
      return await bridge.request("execute", { name: "check_summary", requestId: crypto.randomUUID(), args });
    } finally {
      bridge.dispose();
    }
  };

  let selected;
  const run = engine.runTurn.bind(engine);
  engine.runTurn = (text, options) => {
    if (!/\b(best|top|selected|ranked|label|sample|strateg(?:y|ies)|summary)\b/i.test(text)) return run(text, options);
    return check(selected ?? buttons[0], options);
  };

  async function check(button, options) {
    const name = button.closest("article").querySelector("h3").textContent;
    selected = button;
    inputBar.hidden = !options;
    for (const control of buttons) control.disabled = true;
    document.querySelectorAll(".ns-consent").forEach(card => card.remove());
    get("boundary").hidden = true;
    const keyless = !engine.byokKey && !options;
    status.textContent = "Checking the public figures.";
    const label = get(`label-${button.dataset.sample}`);
    const resultText = get(`result-${button.dataset.sample}`);
    try {
      const { turn, label: next, receipt, message } = await (keyless
        ? review.direct(samples[button.dataset.sample], readDesk)
        : review(samples[button.dataset.sample], options));
      if (next) {
        label.textContent = next;
        label.classList.remove("best");
        label.hidden = false;
        const [floor, score] = receipt.result.checks;
        const periodReason = `${number.format(floor.observed)} of ${number.format(receipt.result.dsr.observations)} periods had a change in value (${number.format(floor.threshold)} needed).`;
        const confidence = score.observed == null ? "unavailable" : percent.format(score.observed);
        const luckReason = `Confidence that the pick beats the best score luck alone would give across ${number.format(samples[button.dataset.sample].effective_trials)} tries is ${confidence} (${percent.format(score.threshold)} needed).`;
        resultText.textContent = `${periodReason} ${luckReason}`;
        resultText.parentElement.hidden = false;
      }
      status.textContent = name + ". " + (message || "The desk returned both summary checks.");
      return { ...turn, text: name + ". " + (message || next + ". " + turn.text) };
    } catch (error) {
      status.textContent = error.message;
      throw error;
    } finally {
      if (keyless) {
        // The consent card leaves a waiting status that only a model turn would clear.
        document.querySelector("#agent-app .ns-status").classList.remove("busy");
        get("ns-status-text").textContent = "Ready when you are.";
      }
      inputBar.hidden = !engine.byokKey;
      for (const control of buttons) control.disabled = false;
    }
  }

  for (const button of buttons) {
    button.disabled = false;
    button.addEventListener("click", async () => {
      if (inputBar.dataset.turnActive === "true") {
        status.textContent = "Wait for the assistant to finish, then choose a sample.";
        return;
      }
      try { await check(button); } catch { /* check shows the failure in the status region. */ }
      button.focus();
    });
  }
  status.textContent = engine.byokKey ? "" : "The buttons ask the desk without a model key. To talk to the assistant, add a key in model settings below.";
}

void mount().catch(error => { status.textContent = error.message; });
