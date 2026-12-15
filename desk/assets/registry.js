export const REGISTRY_KEY = "trial-desk.registry.v1";

export function refuse(field, reason) {
  return { ok: false, reason, field };
}

export function registryText(value) {
  return typeof value === "string" && value.trim().length > 0 &&
    value.length <= 120 && !/[\u0000-\u001f\u007f]/u.test(value);
}

export const strategyKey = name => name.trim().toLowerCase();

function payload(entry) {
  return [entry.sequence, entry.previous, entry.strategy, entry.trial_id, entry.source, entry.committed_at];
}

async function hash(entry) {
  const data = new TextEncoder().encode(JSON.stringify(payload(entry)));
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export class TrialRegistry {
  constructor(storage = () => globalThis.localStorage, locks = globalThis.navigator?.locks) {
    this.storage = storage;
    this.locks = locks;
  }

  async verify() {
    try {
      const raw = this.storage().getItem(REGISTRY_KEY);
      const entries = raw === null ? [] : JSON.parse(raw);
      if (!Array.isArray(entries)) return refuse("registry", "The local trial registry is malformed.");
      let previous = null;
      let sequence = 1;
      const ids = new Set();
      for (const entry of entries) {
        if (!entry || Object.keys(entry).length !== 7 || entry.sequence !== sequence ||
            entry.previous !== previous || !registryText(entry.strategy) ||
            !registryText(entry.trial_id) || !registryText(entry.source) ||
            typeof entry.committed_at !== "string" || entry.hash !== await hash(entry)) {
          return refuse("registry", "The local trial registry failed its hash-chain check.");
        }
        // Keep the original identity rule when verifying historical entries.
        const id = JSON.stringify([entry.strategy, entry.trial_id]);
        if (ids.has(id)) return refuse("registry", "The local trial registry contains a duplicate trial ID.");
        ids.add(id);
        previous = entry.hash;
        sequence += 1;
      }
      return { ok: true, entries };
    } catch {
      return refuse("registry", "The local trial registry could not be read or verified.");
    }
  }

  async preflight(args) {
    if (!args || typeof args !== "object" || Array.isArray(args)) {
      return refuse("arguments", "Provide a strategy, trial ID and source.");
    }
    for (const field of Object.keys(args)) {
      if (!["strategy", "trial_id", "source"].includes(field)) return refuse(field, "Unexpected field.");
    }
    for (const field of ["strategy", "trial_id", "source"]) {
      if (!Object.hasOwn(args, field) || !registryText(args[field])) {
        return refuse(field, `Enter 1 to 120 printable characters for ${field}.`);
      }
    }
    if (!this.locks || !globalThis.crypto?.subtle) {
      return refuse("registry", "Committing a trial requires secure browser storage with Web Locks.");
    }
    const trial = { strategy: args.strategy.trim(), trial_id: args.trial_id.trim(), source: args.source.trim() };
    const verified = await this.verify();
    if (!verified.ok) return verified;
    if (verified.entries.some(entry => strategyKey(entry.strategy) === strategyKey(trial.strategy) && entry.trial_id === trial.trial_id)) {
      return refuse("trial_id", "That trial is already committed for this strategy.");
    }
    return { ok: true, trial, entries: verified.entries };
  }

  async append(args) {
    try {
      if (!this.locks) return refuse("registry", "Committing a trial requires browser Web Locks.");
      return await this.locks.request(REGISTRY_KEY, async () => {
        const checked = await this.preflight(args);
        if (!checked.ok) return checked;
        const { trial, entries } = checked;
        const entry = {
          ...trial,
          sequence: entries.length + 1,
          previous: entries.at(-1)?.hash ?? null,
          committed_at: new Date().toISOString(),
        };
        entry.hash = await hash(entry);
        const count = 1 + entries.filter(item => strategyKey(item.strategy) === strategyKey(trial.strategy)).length;
        this.storage().setItem(REGISTRY_KEY, JSON.stringify([...entries, entry]));
        return { ok: true, entry, count };
      });
    } catch {
      return refuse("registry", "The trial could not be written to the local registry.");
    }
  }
}
