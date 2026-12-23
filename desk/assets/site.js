import { MAX_FILE_SIZE, TrialDesk } from "./trial-desk.js";
import { backgroundExam } from "./exam-jobs.js";
import { drawReturns } from "./returns-picture.js";
import { renderVerdict } from "./verdict.js";
import { strategyKey } from "./registry.js";
import { summaryReads } from "./summary-reads.js";
import { registerReadTools } from "./webmcp.js";
import { clearSelection, readFile, saveFile, tabFields } from "./tab-selection.js";

const get = id => document.getElementById(id);
export const page = new TrialDesk(undefined, typeof Worker === "undefined" ? undefined : backgroundExam());

const samples = {
  optimizer: "optimizer-epochs.json",
  noise: "noise-450.csv",
  planted: "planted-edge.csv",
};

async function mountPicture() {
  const reveal = get("show-tries");
  const figure = get("opening-picture");
  try {
    const response = await fetch(new URL("./noise-picture.json", import.meta.url));
    if (!response.ok) throw new Error();
    const { finalReturns, bestColumn, tries, inactive } = await response.json();
    drawReturns(figure, finalReturns, bestColumn, false);
    reveal.textContent = `Show the other ${tries - 1} tries`;
    reveal.disabled = false;
    reveal.addEventListener("click", () => {
      drawReturns(figure, finalReturns, bestColumn);
      const note = get("noise-note");
      const higher = finalReturns.filter(value => value > finalReturns[bestColumn - 1]).length;
      note.textContent = `The pick had the best score for gain against swings. ${higher} tries ended higher. `
        + `${inactive} tries never traded, making the spike at 0%. The price was a random walk. It moved by chance, so there was nothing to find.`;
      note.hidden = false;
      reveal.textContent = "All tries shown";
      reveal.disabled = true;
      document.querySelector(".hero-actions a").focus({ preventScroll: true });
    }, { once: true });
  } catch {
    figure.querySelector("figcaption").textContent = "The picture could not load. You can still check a file below.";
  }
}

const fieldNames = {
  file: "Trial file", matrix: "Returns", returns: "Returns", csv: "CSV", columns: "Column names",
  registered_trials: "Declared count", outside_runs: "Other tries not in this file",
  source: "Where were they?", candidate_trial_id: "Pick", periods_per_year: "Periods per year",
  strategy: "Strategy name", version: "Pick", registry: "Tries saved in this browser",
  optimizer: "Optimizer file", period_costs: "Trading costs",
  candidate_period_costs: "Trading costs", cost_assumptions: "Trading cost already taken out of every try", stop_loss_fraction: "Loss limit",
  horizon_years: "Time until the loss check ends", sample: "Sample",
  best_correct: "Best try", average_correct: "Average of all tries", questions: "Questions", tries: "Tries",
};

function inputError({ field, reason }) {
  const message = /NaN or infinity/.test(reason)
    ? "Replace blank values, text and infinite values with finite numbers."
    : reason;
  return `${fieldNames[field] ?? field}. ${message}`;
}

async function mountDesk() {
  const dropZone = get("drop-zone");
  const fileInput = get("trial-file");
  const choose = get("choose-file");
  const error = get("desk-error");
  const checkError = get("check-error");
  const status = get("file-status");
  const progress = get("exam-progress");
  const fieldset = get("trial-settings");
  const strategy = get("strategy");
  const candidate = get("candidate");
  const periodsPerYear = get("periods-per-year");
  const otherTries = get("other-tries");
  const outsideSource = get("outside-source");
  const costBps = get("cost-bps");
  const costOwner = get("cost-owner");
  const verdict = get("verdict");
  const remove = get("remove-file");
  const fields = [strategy, candidate, periodsPerYear, costBps, costOwner, otherTries, outsideSource];
  const form = tabFields(fields);
  const storageWarning = () => showError("This tab could not save the selection. Reloading may clear it.", error);
  const sampleButtons = [...document.querySelectorAll("[data-case]")];
  let selectedSample;
  let pendingNoise = false;
  let busy = false;
  let registryVersion = 0;

  function showError(reason = "", target = checkError) {
    for (const region of [error, checkError]) {
      region.textContent = region === target ? reason : "";
      region.hidden = !region.textContent;
    }
  }

  const fileDescription = meta => `${meta.trial_count} tries across ${meta.periods.toLocaleString("en")} periods.`;

  function restoreControls() {
    const meta = page.metadata();
    fieldset.disabled = busy || (!meta.loaded && !pendingNoise);
    choose.disabled = busy;
    remove.disabled = busy;
    remove.hidden = !meta.loaded && !pendingNoise;
    get("selection-fields").hidden = pendingNoise;
    get("csv-cost-fields").hidden = !meta.needs_cost_declaration && !meta.needs_cost_owner;
    get("cost-declaration").hidden = !meta.needs_cost_declaration;
    get("cost-owner-field").hidden = !meta.needs_cost_owner;
    for (const button of sampleButtons) {
      button.disabled = busy;
      button.setAttribute("aria-pressed", String(button.dataset.case === selectedSample));
    }
    if (!busy) {
      status.textContent = pendingNoise ? "Random walk selected. The file loads when you press Check."
        : meta.loaded ? fileDescription(meta) : "No file loaded.";
      get("chosen-file").textContent = pendingNoise ? samples.noise : meta.file ?? "No file chosen";
    }
  }

  function setBusy(message) {
    busy = true;
    verdict.hidden = true;
    showError();
    status.textContent = message;
    restoreControls();
  }

  function resetOutside(sample) {
    otherTries.value = sample === "noise" || sample === "planted" ? "0" : "";
    outsideSource.value = "";
  }

  function loadSelection(loaded, sample) {
    candidate.replaceChildren(...loaded.columns.map((column, index) => new Option(column, String(index + 1))));
    costOwner.replaceChildren(new Option("Choose a try", ""), ...Array.from(candidate.options, option => new Option(option.text, option.value)));
    costBps.value = "";
    candidate.value = String(loaded.candidate_trial_id);
    strategy.value = loaded.strategy;
    periodsPerYear.value = String(loaded.periods_per_year);
    selectedSample = sample;
    pendingNoise = false;
  }

  async function readSample(sample) {
    try {
      const response = await fetch(new URL(`../samples/${samples[sample]}`, import.meta.url));
      if (response.ok) return await response.text();
    } catch {
      // Both a lost connection and an unavailable sample have the same recovery.
    }
    throw new Error("Sample. This sample could not load. Try again or choose a file.");
  }

  async function loadFile(name, readText, sample, trigger = choose, restoring = false) {
    setBusy("Reading the file.");
    try {
      const text = await readText();
      const loaded = await page.loadInBackground(name, text, sample);
      if (!loaded.ok) {
        showFileError(`${inputError(loaded)} File: ${name}.`);
        return;
      }
      loadSelection(loaded, sample);
      resetOutside(sample);
      try {
        if (restoring) form.restore();
        else await saveFile(name, text, sample);
      } catch { storageWarning(); }
      updateSelection();
    } catch (failure) {
      showFileError(`${failure.message} File: ${name}.`);
    } finally {
      busy = false;
      restoreControls();
      if (!restoring && document.activeElement === document.body) trigger.focus({ preventScroll: true });
    }
  }

  function showFileError(message) {
    const current = page.metadata().file;
    const stillSelected = pendingNoise ? " Random walk is still selected."
      : current ? ` Still using ${current}.` : "";
    showError(message + stillSelected, error);
  }

  function chooseFiles(files) {
    if (busy || !files?.length) return;
    if (files.length !== 1) {
      showFileError("Trial file. Choose one file at a time.");
      return;
    }
    const [file] = files;
    if (file.size > MAX_FILE_SIZE) {
      verdict.hidden = true;
      showFileError(`Trial file. Choose a file up to 12 MiB. File: ${file.name}.`);
      return;
    }
    void loadFile(file.name, async () => {
      try { return await file.text(); }
      catch { throw new Error("Trial file. The file could not be read. Choose it again."); }
    });
  }

  choose.addEventListener("click", () => fileInput.click());
  remove.addEventListener("click", async () => {
    page.clear();
    selectedSample = undefined;
    pendingNoise = false;
    verdict.hidden = true;
    for (const field of fields) field.value = "";
    candidate.replaceChildren();
    costOwner.replaceChildren();
    showError();
    try { await clearSelection(); } catch { storageWarning(); }
    restoreControls();
    choose.focus();
  });
  fileInput.addEventListener("change", () => {
    chooseFiles(fileInput.files);
    fileInput.value = "";
  });
  dropZone.addEventListener("dragover", event => {
    event.preventDefault();
    if (!busy) dropZone.setAttribute("data-dragging", "");
  });
  dropZone.addEventListener("dragleave", () => dropZone.removeAttribute("data-dragging"));
  dropZone.addEventListener("drop", event => {
    event.preventDefault();
    dropZone.removeAttribute("data-dragging");
    chooseFiles(event.dataTransfer.files);
  });
  for (const button of sampleButtons) button.addEventListener("click", async () => {
    const sample = button.dataset.case;
    if (sample !== "noise") {
      void loadFile(samples[sample], () => readSample(sample), sample, button);
      return;
    }
    page.clear();
    pendingNoise = true;
    selectedSample = sample;
    verdict.hidden = true;
    showError();
    resetOutside(sample);
    try { await saveFile(samples.noise, "", sample, true); } catch { storageWarning(); }
    restoreControls();
  });

  const formNumber = input => input.value === "" && !input.validity.badInput ? null : input.valueAsNumber;

  function updateSelection(show = false) {
    if (pendingNoise) return;
    const selected = page.select({
      strategy: strategy.value, candidate: Number(candidate.value), periodsPerYear: periodsPerYear.valueAsNumber,
      costBps: formNumber(costBps), costOwner: Number(costOwner.value) || null,
      otherCount: formNumber(otherTries), otherSource: outsideSource.value.trim(),
    });
    if (show) showError(selected.ok ? "" : inputError(selected));
    return selected;
  }

  for (const control of fields) {
    control.addEventListener("input", () => {
      verdict.hidden = true;
      updateSelection();
      try { form.save(); } catch { storageWarning(); }
    });
  }
  for (const control of [strategy, candidate, periodsPerYear]) control.addEventListener("change", () => updateSelection(true));
  get("trial-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (busy) return;
    const count = otherTries.valueAsNumber;
    const unknown = otherTries.value === "" && !otherTries.validity.badInput;
    if (!unknown && (!Number.isSafeInteger(count) || count < 0)) {
      showError("Other tries not in this file. Enter a whole number of zero or more.");
      otherTries.focus();
      return;
    }
    const source = outsideSource.value.trim();
    if (count > 0 && !source) {
      showError("Where were they? Enter a file name or name the earlier session.");
      outsideSource.focus();
      return;
    }
    if (source && (unknown || count === 0)) {
      showError("Other tries not in this file. Enter how many came from the source, or clear the source.");
      otherTries.focus();
      return;
    }
    const cost = formNumber(costBps);
    if (!get("cost-declaration").hidden && cost !== null && (!Number.isFinite(cost) || cost < 0)) {
      showError("Trading cost already taken out of every try. Enter zero or a positive cost.");
      costBps.focus();
      return;
    }
    const beforeExam = registryVersion;
    const checking = "Checking the tries. Keep this page open.";
    setBusy(pendingNoise ? "Reading the random-walk file." : fileDescription(page.metadata()));
    progress.textContent = pendingNoise ? "Reading the random-walk file." : checking;
    let report;
    try {
      if (pendingNoise) {
        const name = samples.noise;
        const text = await readSample("noise");
        const loaded = await page.loadInBackground(name, text, "noise");
        if (!loaded.ok) {
          showError(inputError(loaded));
          return;
        }
        loadSelection(loaded, "noise");
        try { await saveFile(name, text, "noise"); form.save(); } catch { storageWarning(); }
        status.textContent = fileDescription(loaded);
        get("chosen-file").textContent = name;
        progress.textContent = checking;
      }
      const selected = updateSelection(true);
      if (!selected.ok) return;
      report = await page.checkTrials({ version: selected.version });
    } catch (failure) {
      showError(failure.message);
    } finally {
      busy = false;
      progress.textContent = "";
      restoreControls();
    }
    if (beforeExam !== registryVersion) {
      showError("The tries saved in this browser changed. Press Check again.");
    } else if (report?.ok) renderVerdict(report, page.picture());
    else if (report) showError(inputError(report));
  });

  page.onCommit = ({ entry, count }) => {
    const receipt = get("registry-status");
    receipt.textContent = `Saved ${entry.trial_id} for ${entry.strategy}. This browser has ${count} saved ${count === 1 ? "try" : "tries"} for this strategy.`;
    receipt.hidden = false;
    const active = page.metadata().strategy;
    if (active) {
      registryVersion++;
      if (strategyKey(active) === strategyKey(entry.strategy)) showError();
      verdict.hidden = true;
    }
  };
  try {
    const saved = await readFile();
    if (saved?.pending) {
      pendingNoise = true;
      selectedSample = "noise";
      resetOutside("noise");
      form.restore();
    } else if (saved) {
      await loadFile(saved.name, () => saved.text, saved.sample, choose, true);
    }
  } catch {
    showError("Could not restore this tab's file. Choose it again.", error);
  }
  restoreControls();
}

function mountBestScore() {
  const form = get("score-form");
  const fields = tabFields([...form.querySelectorAll("input")], true);
  try { fields.restore(); } catch { /* Storage is optional for local checks. */ }
  form.addEventListener("input", () => {
    try { fields.save(); } catch { /* The calculation still works without storage. */ }
  });
  const output = get("score-result");
  const error = get("score-error");
  const format = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
  form.querySelector("button").disabled = false;
  form.addEventListener("submit", event => {
    event.preventDefault();
    const input = Object.fromEntries([...new FormData(form).keys()].map(name =>
      [name, form.elements.namedItem(name).valueAsNumber]));
    const result = summaryReads.best_score.execute(input);
    error.hidden = result.ok;
    output.hidden = !result.ok;
    if (!result.ok) {
      error.textContent = inputError(result);
      form.elements.namedItem(result.field)?.focus();
      return;
    }
    const { tries, questions, best_correct } = input;
    const perHundred = result.chance * 100;
    const frequency = perHundred > 0 && perHundred < 0.005 ? "less than 0.01" : `about ${format.format(perHundred)}`;
    get("score-outcome").textContent = result.verdict;
    get("score-assumes").textContent = result.assumes;
    get("score-numbers").textContent = `With ${format.format(tries)} ${tries === 1 ? "try" : "equal tries"} on `
      + `${format.format(questions)} ${questions === 1 ? "question" : "questions"}, luck alone puts the best near `
      + `${format.format(result.expected_best)} right. ${format.format(best_correct)} or more turns up in ${frequency} of 100 such searches.`;
  });
}

async function mountAssistant() {
  const status = get("assistant-status");
  status.textContent = "Connecting the assistant.";
  try {
    const { boot } = await import("../runtime/index.js");
    const { emptyAnswer, mountFailureDrawer } = await import("./failure-drawer.js");
    const { engine } = await boot("#agent-app");
    const { deskIntake } = await import("./intake.js");
    engine.agentRunner = deskIntake(page);
    const assistantError = get("assistant-error");
    const runTurn = engine.runTurn.bind(engine);
    engine.runTurn = async (...args) => {
      assistantError.hidden = true;
      const result = await runTurn(...args);
      if (!result.text.trim() && !result.presentation) {
        assistantError.textContent = emptyAnswer;
        assistantError.hidden = false;
      }
      return result;
    };
    mountFailureDrawer(engine.onConsent);
    const review = engine.onActionConfirm;
    engine.onActionConfirm = async items => {
      for (const item of items) {
        if (item.action !== "commit_trial" || item.origin !== location.origin) continue;
        const checked = await page.registry.preflight(item.arguments);
        if (!checked.ok) throw new Error(checked.reason);
      }
      return review(items);
    };
    status.hidden = true;
  } catch {
    status.textContent = "The assistant could not load. You can still check your results on this page.";
  }
}

if (typeof document !== "undefined" && get("trial-form")) {
  void mountDesk().then(mountAssistant);
  mountBestScore();
  void mountPicture();
  void registerReadTools(window).catch(() => {
    // A browser policy may deny tool registration. The page checks remain available.
  });
}
