import { validateData } from "./runtime/actions.js";
import { MAX_TRIALS, integer, number, object, summaryReads } from "./assets/summary-reads.js";
import { refuse } from "./assets/registry.js";
import { page } from "./assets/site.js";

const label = description => ({ type: "string", description, minLength: 1, maxLength: 120 });
const strategy = label("Use the visitor's exact strategy name, or the current strategy from the loaded file.");
const withStrategy = schema => ({ ...schema, properties: { ...schema.properties, strategy } });

export function registerActions(actions, desk = page) {
  function register(name, description, inputSchema, operation, effect = "read") {
    actions.register({
      name, description, inputSchema, effect,
      async execute(args) {
        try {
          validateData(inputSchema, args);
        } catch (error) {
          const path = error.message.match(/arguments(?:\.(.+?))?\.$/);
          return refuse(path?.[1] ?? "arguments", error.message);
        }
        try {
          return await operation(args);
        } catch {
          return refuse(name === "run_noise_demo" ? "sample" : "action", "The operation could not be completed.");
        }
      },
    });
  }

  register("list_loaded_trials",
    "Read the current file, selection version, counts, other strategy names saved in this browser, and the form's other tries (blank, or count and source). Raw returns stay on the page.",
    object(), () => desk.listLoadedTrials());

  register("check_trials",
    "Run the matrix exam on the current selection. Use the fresh version from intake. Keep file, tries saved in this browser and outside runs disjoint. The tool uses the form's other tries when outside_runs is omitted. Without a form count, omission means unanswered. It refuses a supplied total below the form count and accepts more confirmed tries.",
    object({
      version: integer("Current selection version from the intake tool.", 1),
      expected_known_trials: integer("File plus registry count confirmed at intake, before outside runs.", 2, MAX_TRIALS),
      outside_runs: { type: "array", description: "Confirmed groups absent from the file and tries saved in this browser. An empty array explicitly confirms zero. Omit to use the form count or leave the answer open when the form is blank.",
        maxItems: 20, items: object({
          source: label("Visitor's label for the file or earlier session."),
          count: integer("Number of additional attempts from that source.", 1, MAX_TRIALS),
        }) },
      stop_loss_fraction: { ...number("Optional fraction of initial capital, strictly between zero and one."), minimum: 0, maximum: 1 },
      horizon_years: { ...number("Optional positive stop assessment horizon in years."), minimum: 0 },
    }, ["version", "expected_known_trials"]), args => desk.checkTrials(args));

  register("check_summary",
    summaryReads.check_summary.description,
    withStrategy(summaryReads.check_summary.inputSchema), args => desk.checkSummary(args));

  register("best_of_n",
    "Use for a luck warning when only a best score and N are available. State the independent normal null and its parameters. No qualification.",
    withStrategy(summaryReads.best_of_n.inputSchema), args => desk.bestOfN(args));

  register("best_score", summaryReads.best_score.description,
    summaryReads.best_score.inputSchema, summaryReads.best_score.execute);

  register("explain_gate", summaryReads.explain_gate.description,
    summaryReads.explain_gate.inputSchema, args => desk.explainGate(args));

  register("run_noise_demo", "Examine the built-in 450-setting random-walk example. Returns a matrix verdict without changing the loaded file.",
    object(), () => desk.runNoiseDemo());

  register("commit_trial",
    "Append a new attempt to this browser's local trial registry. Call only when the visitor explicitly asks to commit and supplies the exact strategy, unique trial ID and source. Ask them to confirm it is outside any loaded matrix. Review opens before writing. An unknown outcome must never be retried.",
    object({
      strategy,
      trial_id: label("Visitor's unique ID for the attempt within this strategy."),
      source: label("Visitor's source label for this attempt."),
    }), args => desk.commitTrial(args), "irreversible");
}
