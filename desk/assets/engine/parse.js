export class InputError extends Error {
  constructor(field, reason) {
    super(reason);
    this.field = field;
  }
}

export function readInput(compute) {
  try {
    return { ok: true, ...compute() };
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    return { ok: false, reason: error.message, field: error.field };
  }
}

export function requireRecord(value, field) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new InputError(field, `${field} must be an object`);
  }
}

export function requireFinite(values, field, name = field) {
  for (const value of values) {
    if (!Number.isFinite(value)) {
      throw new InputError(field, `${name} must contain only finite numbers (found NaN or infinity)`);
    }
  }
}

export function requireInteger(value, minimum, field) {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new InputError(field, `${field} must be at least ${minimum}`);
  }
}

// Python's float text syntax also admits grouped digits and spelled-out infinities.
const decimal = /^[+-]?(?:(?:\d(?:_?\d)*)?(?:\.(?:\d(?:_?\d)*)?)|\d(?:_?\d)*)(?:e[+-]?\d(?:_?\d)*)?$/i;

export function floatText(value) {
  const text = String(value).trim();
  if (/^[+-]?inf(?:inity)?$/i.test(text)) return text.startsWith("-") ? -Infinity : Infinity;
  if (!decimal.test(text)) return NaN;
  return Number(text.replaceAll("_", ""));
}

export function pythonFixed(value, digits) {
  const rounded = value.toFixed(digits);
  if (Object.is(value, -0)) return `-${rounded}`;
  const binary = Math.abs(value) * 2 ** (digits + 1);
  // A decimal halfway point is exact only when this binary-scaled value is odd.
  if (Number.isSafeInteger(binary) && binary % 2 === 1 && Number(rounded.at(-1)) % 2 === 1) {
    const lower = (Math.abs(value) - 0.5 / 10 ** digits).toFixed(digits);
    return value < 0 ? `-${lower}` : lower;
  }
  return rounded;
}

export function pythonNumber(value, precision = 6) {
  if (!Number.isFinite(value)) return Number.isNaN(value) ? "nan" : value < 0 ? "-inf" : "inf";
  if (Object.is(value, -0)) return "-0";
  const [mantissa, exponent] = value.toExponential(precision - 1).split("e");
  const power = Number(exponent);
  const trim = (digits) => digits.includes(".") ? digits.replace(/0+$/, "").replace(/\.$/, "") : digits;
  if (power < -4 || power >= precision) {
    return `${trim(mantissa)}e${power < 0 ? "-" : "+"}${String(Math.abs(power)).padStart(2, "0")}`;
  }
  return trim(pythonFixed(value, Math.max(0, precision - power - 1)));
}

const COST_HEADER = "candidate_period_cost";

function csvRows(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  let closed = false;
  const field = "csv";
  function endCell() {
    row.push(cell);
    cell = "";
    closed = false;
  }
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else {
        cell += char;
      }
    } else if (char === ",") {
      endCell();
    } else if (char === "\r" || char === "\n") {
      endCell();
      rows.push(row);
      row = [];
      if (char === "\r" && text[index + 1] === "\n") index += 1;
    } else if (char === '"' && cell === "" && !closed) {
      quoted = true;
    } else if (char === '"' || closed) {
      throw new InputError(field, "unexpected character in a CSV field");
    } else {
      cell += char;
    }
  }
  if (quoted) throw new InputError(field, "unclosed quoted CSV field");
  if (cell || row.length || closed) {
    endCell();
    rows.push(row);
  }
  return rows;
}

/** A header row, one trial per column and optional candidate_period_cost. */
export function parseTrialCsv(text) {
  return readInput(() => {
    if (typeof text !== "string") throw new InputError("csv", "csv must be text");
    const rows = csvRows(text.replace(/^\uFEFF/, ""));
    if (rows.length < 2) throw new InputError("matrix", "CSV needs a header and at least one data row");
    const headers = rows.shift().map((header) => header.trim());
    if (headers.includes("") || new Set(headers).size !== headers.length) {
      throw new InputError("columns", "CSV column names must be nonempty and unique");
    }
    if (rows.some((row) => row.length !== headers.length)) {
      throw new InputError("matrix", "performance_matrix rows must have equal length");
    }
    const costColumn = headers.indexOf(COST_HEADER);
    const costs = costColumn === -1 ? null : [];
    const matrix = rows.map((row) => {
      const values = row.map(floatText);
      if (costs !== null) costs.push(values.splice(costColumn, 1)[0]);
      requireFinite(values, "matrix");
      return values;
    });
    if (costs !== null) {
      requireFinite(costs, "period_costs");
      if (costs.some((value) => value < 0)) {
        throw new InputError("period_costs", "period_costs must be finite and not negative: a cost is what was paid");
      }
    }
    return {
      columns: headers.filter((header) => header !== COST_HEADER),
      matrix,
      candidate_period_costs: costs,
    };
  });
}

/** Read normalized optimizer data (the oracle importer produces the sample). */
export function parseOptimizerEpochs(text) {
  return readInput(() => {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new InputError("optimizer", "optimizer data must be valid JSON");
    }
    requireRecord(data, "optimizer");
    if (data.format !== "optimizer-epochs-v1") {
      throw new InputError("optimizer", "expected optimizer-epochs-v1 data");
    }
    requireRecord(data.input, "input");
    return { label: data.label, input: data.input };
  });
}
