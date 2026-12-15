import { drawReturns } from "./returns-picture.js";

const questions = {
  2: ["Did the pick move in enough periods?", "too few periods had a change in value"],
  3: ["How often did the winner rank at or below the middle?", "winners ranked at or below the middle too often"],
  4: ["Does the pick clear the bar set by luck?", "the pick fell short of the bar set by luck"],
  7: ["How likely was the pick to hit its loss limit?", "the pick was too likely to hit its loss limit"],
  8: ["Did every try report trading costs?", "some tries lacked reported trading costs"],
  9: ["Does the pick clear the luck bar at higher costs?", "the pick did not clear the higher-cost check"],
};

const definitions = {
  2: "With fewer periods that had a change in value, the luck estimate is too noisy. Daily data needs about four years.",
  3: "Split the history into halves in different ways. Count how often the best try in one half ranks at or below the middle in the other half.",
  4: "A Sharpe score compares gains with how much returns swing. The confidence level shows how confidently the pick clears the best score luck alone would give across this many tries.",
  9: "Run the same luck check after doubling the trading costs already charged to the pick.",
};

const number = new Intl.NumberFormat("en");
const percent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 2 });
const list = new Intl.ListFormat("en", { style: "long", type: "conjunction" });
const gateNumber = check => Number(check.gate.match(/gate (\d+)/)[1]);

export function renderVerdict(report, values) {
  const get = id => document.getElementById(id);
  const failed = report.checks.filter(check => !check.passed);
  const incomplete = report.qualification === "INCOMPLETE EVIDENCE";
  const verdict = get("verdict");
  verdict.dataset.state = failed.length ? "fail" : incomplete ? "incomplete" : "pass";
  const heading = get("verdict-heading");
  heading.textContent = {
    QUALIFIED: "Qualified",
    "NOT QUALIFIED": "Not qualified",
    "INCOMPLETE EVIDENCE": "Incomplete evidence",
  }[report.qualification];
  get("verdict-why").textContent = failed.length
    ? `This result fell short because ${list.format(failed.map(check => questions[gateNumber(check)][1]))}.`
    : incomplete ? (report.outside_answered ? "The available checks passed. Some tries have no returns in the file."
      : "The available checks passed. Enter how many other tries there were, or 0 if there were none.")
      : "The pick passed these checks on the tries counted. This does not show that it will make money.";
  drawReturns(get("verdict-picture"), values, report.candidate_trial_id);
  const { total, loaded, committed } = report.trials;
  const counted = `${number.format(total)} tries were counted.`;
  get("verdict-count").textContent = !report.outside_answered && failed.length ? `${counted} ${report.outside_note}` : counted;
  const saved = get("verdict-saved-strategies");
  const otherNames = report.other_saved_strategies.map(({ strategy, count }) =>
    `${number.format(count)} ${count === 1 ? "try" : "tries"} for ${strategy}`);
  saved.hidden = otherNames.length === 0;
  saved.textContent = otherNames.length ? `This browser also has ${list.format(otherNames)}. `
    + "If any are the same strategy, set Strategy name to the name those tries were saved under." : "";
  const coverage = total === loaded
    ? "Both comparisons use the tries in the file."
    : `The luck check counts all ${number.format(total)} tries. The split check uses the ${number.format(loaded)} tries in the file. Qualification requires returns for every try.`;
  get("verdict-coverage").textContent = coverage + (committed ? ` The tries saved in this browser account for ${number.format(committed)}.` : "");
  get("verdict-gates").replaceChildren(...report.checks.map(check => {
    const gate = gateNumber(check);
    const format = gate === 2 || gate === 8 ? number : percent;
    const limit = `${check.comparison === ">=" ? "at least" : "at most"} ${format.format(check.threshold)}`;
    const item = document.createElement("li");
    const question = document.createElement("h4");
    question.textContent = questions[gate][0];
    const answer = document.createElement("p");
    answer.classList.toggle("failed", !check.passed);
    const value = check.observed === null ? "Unavailable" : format.format(check.observed);
    const relation = check.comparison === ">=" ? "needed" : "allowed";
    answer.textContent = check.observed === null ? `Unavailable, with ${limit} ${relation}.`
      : `${check.passed ? "Pass" : "Fail"}. ${value}, with ${limit} ${relation}.`;
    if ((!check.passed && gate === 8) || (check.observed === null && gate === 9)) {
      const advice = report.gate_advice[gate];
      if (advice) answer.textContent += ` ${advice}`;
    }
    const technical = document.createElement("small");
    technical.textContent = gate === 4 ? "deflated Sharpe ratio (DSR, gate 4)" : check.gate;
    if (definitions[gate]) {
      const definition = document.createElement("p");
      definition.textContent = definitions[gate];
      item.append(question, answer, definition, technical);
    } else item.append(question, answer, technical);
    return item;
  }));
  const stop = report.checks.some(check => gateNumber(check) === 7);
  get("verdict-limits").textContent = "This page cannot find missing tries, check an untouched set of returns or track live results."
    + (stop ? "" : " The loss-limit check did not run. A loss limit can come from an optimizer file or through the assistant.");
  verdict.hidden = false;
  heading.focus({ preventScroll: true });
  heading.scrollIntoView({ block: "start" });
}
