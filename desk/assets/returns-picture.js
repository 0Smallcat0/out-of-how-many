import { annualizedSharpe } from "./engine/dsr.js";

export function noisePick(matrix) {
  const scores = matrix[0].map((_, column) => annualizedSharpe(matrix.map(row => row[column]), 252));
  const annualized = Math.max(...scores);
  return { bestColumn: scores.indexOf(annualized) + 1, annualizedSharpe: annualized };
}

export function compoundReturns(matrix) {
  const products = Array(matrix[0].length).fill(1);
  for (const row of matrix) {
    for (let column = 0; column < products.length; column++) products[column] *= 1 + row[column];
  }
  return products.map(value => value - 1);
}

const percent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });
const markPercent = new Intl.NumberFormat("en", {
  style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: "exceptZero",
});

export function drawReturns(figure, values, pick, revealed = true) {
  const plot = figure.querySelector(".plot");
  const axis = figure.querySelector(".plot-axis");
  const caption = figure.querySelector("figcaption");
  const result = values[pick - 1];
  const finite = values.filter(Number.isFinite);
  const scale = Math.max(0.01, ...finite.map(Math.abs));
  const low = Math.min(-0.05, ...finite.map(value => value / scale));
  const high = Math.max(0.05, ...finite.map(value => value / scale));
  const position = value => (value / scale - low) / (high - low) * 100;
  const single = !revealed && Number.isFinite(result);
  if (!Number.isFinite(result) || (revealed && finite.length !== values.length)) {
    caption.textContent = "Some compounded results are too large to plot.";
  } else {
    const above = finite.filter(value => value > 0).length;
    caption.textContent = single ? `The pick ended at ${markPercent.format(result)}.`
      : `The pick ended at ${markPercent.format(result)}. ${above} of ${values.length} tries ended above zero.`;
  }
  plot.replaceChildren();
  axis.replaceChildren();
  const dots = Array.from(values, (value, index) => ({ value, index })).filter(
    ({ value, index }) => Number.isFinite(value) && (revealed || index === pick - 1),
  );
  const columns = new Map();
  for (const dot of dots) {
    const bin = Math.round(position(dot.value) / 2.4);
    if (!columns.has(bin)) columns.set(bin, []);
    columns.get(bin).push(dot);
  }
  const stack = Math.max(1, ...Array.from(columns.values(), column => column.length));
  for (const column of columns.values()) {
    // Draw the pick last. Its outline stays identifiable among nearby tries.
    column.sort((a, b) => Number(a.index === pick - 1) - Number(b.index === pick - 1));
    column.forEach(({ value, index }, lane) => {
      const mark = document.createElement("span");
      mark.className = index === pick - 1 ? "mark pick" : "mark";
      mark.style.setProperty("--x", `${position(value)}%`);
      mark.style.setProperty("--y", `${index === pick - 1 ? 50 : 100 - (lane + 0.5) / stack * 100}%`);
      plot.append(mark);
    });
  }
  if (revealed) {
    const zero = document.createElement("span");
    zero.className = "zero";
    zero.style.setProperty("--x", `${position(0)}%`);
    plot.prepend(zero);
    const zeroPosition = position(0);
    const ticks = [{ label: "0%", left: zeroPosition, alignment: "center" }];
    if (zeroPosition > 18) ticks.push({ label: percent.format(low * scale), left: 0, alignment: "start" });
    if (zeroPosition < 82) ticks.push({ label: percent.format(high * scale), left: 100, alignment: "end" });
    for (const { label, left, alignment } of ticks) {
      const tick = document.createElement("span");
      tick.textContent = label;
      tick.dataset.align = alignment;
      tick.style.setProperty("--x", `${left}%`);
      axis.append(tick);
    }
  }
  figure.dataset.revealed = String(revealed);
}
