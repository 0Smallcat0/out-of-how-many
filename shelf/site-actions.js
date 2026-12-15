export function registerActions(actions) {
  actions.register({
    name: "read_desk_link",
    description: "Find the page link for the desk that examines trial results.",
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: () => ({ url: document.getElementById("desk-link").href }),
  });
}
