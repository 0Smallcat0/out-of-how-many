import assert from "node:assert/strict";
import { test } from "node:test";
import { bestScore, MAX_TRIALS } from "../desk/assets/best-score.js";

const example = { best_correct: 39, average_correct: 32.5, questions: 50, tries: 12 };

function binomial(questions, p) {
  let mass = [1];
  for (let question = 0; question < questions; question++) {
    mass = Array.from({ length: mass.length + 1 }, (_, k) =>
      (mass[k] ?? 0) * (1 - p) + (mass[k - 1] ?? 0) * p);
  }
  return mass;
}

test("best score matches an independent binomial sum, including one try and both endpoints", () => {
  for (const [questions, p] of [[1, 0.5], [5, 0.2], [10, 0.65], [12, 0.91], [2, 0], [4, 1]]) {
    const mass = binomial(questions, p);
    const mean = questions * p;
    for (const tries of [1, 2, 12, MAX_TRIALS]) {
      const tails = mass.map((_, k) => k === 0 ? 1 : 1 - mass.slice(0, k).reduce((a, b) => a + b, 0) ** tries);
      const expected = tails.slice(1).reduce((a, b) => a + b, 0);
      for (let best = Math.ceil(mean); best <= questions; best++) {
        if (mean === 0 && best !== 0) break;
        const result = bestScore({ best_correct: best, average_correct: mean, questions, tries });
        assert.equal(result.evidence, "luck check on scores");
        const exactTail = tries === 1 ? mass.slice(best).reduce((a, b) => a + b, 0) : tails[best];
        assert.ok(Math.abs(result.chance - exactTail) < 1e-9, `${questions}, ${p}, ${best}, ${tries}`);
        assert.ok(Math.abs(result.expected_best - expected) < 1e-8);
      }
    }
  }
});

test("best score keeps extreme binomial tails and accepts one million questions", () => {
  const tiny = bestScore({ best_correct: 100, average_correct: 1, questions: 100, tries: MAX_TRIALS });
  assert.ok(Math.abs(tiny.chance / 1e-194 - 1) < 1e-12);
  const large = bestScore({ best_correct: 1_000_000, average_correct: 999_999, questions: 1_000_000, tries: 1 });
  assert.ok(Math.abs(large.chance - Math.exp(1_000_000 * Math.log1p(-1e-6))) < 1e-12);
  assert.ok(Math.abs(large.expected_best - 999_999) < 1e-8);
  const subnormal = bestScore({ best_correct: 1, average_correct: Number.MIN_VALUE, questions: 100, tries: MAX_TRIALS });
  assert.equal(subnormal.chance, Number.MIN_VALUE * MAX_TRIALS);
});

test("best score refuses invalid counts with a field and reason", () => {
  for (const [overrides, field] of [
    [{ best_correct: 51 }, "best_correct"], [{ best_correct: 39.5 }, "best_correct"],
    [{ average_correct: 39.5 }, "average_correct"], [{ average_correct: 50 }, "average_correct"],
    [{ average_correct: 0 }, "average_correct"], [{ average_correct: -1 }, "average_correct"],
    [{ average_correct: "32.5" }, "average_correct"], [{ questions: 50.5 }, "questions"],
    [{ questions: 1_000_001 }, "questions"], [{ tries: 2.2 }, "tries"], [{ tries: MAX_TRIALS + 1 }, "tries"],
  ]) {
    const result = bestScore({ ...example, ...overrides });
    assert.equal(result.ok, false);
    assert.equal(result.field, field);
    assert.ok(result.reason);
  }
});

test("chance rises with tries and falls with the best count", () => {
  for (const best_correct of [33, 39, 50]) {
    const chances = [1, 2, 12, 100].map(tries => bestScore({ ...example, best_correct, tries }).chance);
    assert.ok(chances.every((chance, i) => i === 0 || chance > chances[i - 1]));
  }
  const chances = [33, 39, 50].map(best_correct => bestScore({ ...example, best_correct }).chance);
  assert.ok(chances.every((chance, i) => i === 0 || chance < chances[i - 1]));
});

function uniform(seed) {
  return () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 2 ** 32;
  };
}

test("three independent score searches agree with 200,000 simulated searches each", () => {
  const searches = 200_000;
  const random = uniform(20261213);
  for (const [questions, p, tries, best] of [[12, 0.5, 4, 9], [20, 0.3, 12, 12], [15, 0.8, 3, 15]]) {
    let hits = 0;
    let total = 0;
    let squares = 0;
    for (let run = 0; run < searches; run++) {
      let maximum = 0;
      for (let attempt = 0; attempt < tries; attempt++) {
        let correct = 0;
        for (let q = 0; q < questions; q++) correct += Number(random() < p);
        maximum = Math.max(maximum, correct);
      }
      hits += Number(maximum >= best);
      total += maximum;
      squares += maximum ** 2;
    }
    const result = bestScore({ best_correct: best, average_correct: p * questions, questions, tries });
    assert.ok(Math.abs(hits / searches - result.chance) <= 4 * Math.sqrt(result.chance * (1 - result.chance) / searches));
    const mean = total / searches;
    assert.ok(Math.abs(mean - result.expected_best) <= 4 * Math.sqrt((squares / searches - mean ** 2) / (searches - 1)));
  }
});

test("reusing questions with variable difficulty produces fewer lucky hits", () => {
  const random = uniform(17091);
  const searches = 200_000;
  const questions = 12;
  const tries = 5;
  const best = 10;
  const counts = new Uint8Array(tries);
  let hits = 0;
  for (let search = 0; search < searches; search++) {
    counts.fill(0);
    for (let q = 0; q < questions; q++) {
      const p = random() < 0.5 ? 0.05 : 0.95;
      for (let attempt = 0; attempt < tries; attempt++) counts[attempt] += Number(random() < p);
    }
    hits += Number(counts.some(count => count >= best));
  }
  const { chance } = bestScore({ best_correct: best, average_correct: questions / 2, questions, tries });
  const observed = hits / searches;
  assert.ok(observed + 4 * Math.sqrt(observed * (1 - observed) / searches) <= chance, `${observed} versus ${chance}`);
});
