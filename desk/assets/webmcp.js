import { readTools, runRead } from "./run-read.js";

// The draft nests language metadata. Chrome and the earlier explainer use flat fields.
export async function registerReadTools(browser) {
  const manager = [browser.toolManager, browser.document?.modelContext, browser.navigator?.modelContext]
    .find(candidate => typeof candidate?.registerTool === "function");
  if (!manager) return;
  for (const { name, description, inputSchema } of readTools) {
    const properties = {
      description, inputSchema, annotations: { readOnlyHint: true },
      outputSchema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] },
    };
    const metadata = manager === browser.toolManager ? { naturalLanguageProperties: properties } : properties;
    await manager.registerTool({
      name, ...metadata,
      async execute(args) { return runRead({ skill: name, args }); },
    });
  }
}
