import { InputError, readInput, requireFinite } from "./parse.js";

export function validateMatrix(matrix) {
  if (!Array.isArray(matrix) || matrix.some((row) => !Array.isArray(row))) {
    throw new InputError("matrix", "performance_matrix must be an array of rows");
  }
  const columns = matrix[0]?.length ?? 0;
  if (matrix.some((row) => row.length !== columns)) {
    throw new InputError("matrix", "performance_matrix rows must have equal length");
  }
}

export function finiteMatrix(matrix) {
  for (const row of matrix) {
    requireFinite(row, "matrix", "performance_matrix");
  }
}

function blockMoments(matrix, blockCount, blockSize, shifts) {
  const blocks = [];
  for (let block = 0; block < blockCount; block += 1) {
    const sums = new Float64Array(shifts.length);
    const squares = new Float64Array(shifts.length);
    const end = (block + 1) * blockSize;
    for (let index = block * blockSize; index < end; index += 1) {
      const row = matrix[index];
      for (let column = 0; column < shifts.length; column += 1) {
        const value = row[column] - shifts[column];
        sums[column] += value;
        squares[column] += value * value;
      }
    }
    blocks.push({ sums, squares });
  }
  return blocks;
}

function splitSharpes(moments, blocks, shifts, size, totals, squares, scores) {
  totals.fill(0);
  squares.fill(0);
  for (const block of blocks) {
    const stats = moments[block];
    for (let column = 0; column < shifts.length; column += 1) {
      totals[column] += stats.sums[column];
      squares[column] += stats.squares[column];
    }
  }
  for (let column = 0; column < shifts.length; column += 1) {
    const shiftedMean = totals[column] / size;
    const spread = squares[column] - totals[column] * shiftedMean;
    // Allow the same subtraction residue as trialgate for constant splits.
    scores[column] = spread <= 4 * size * Number.EPSILON * squares[column]
      ? 0 : (shifts[column] + shiftedMean) / Math.sqrt(spread / (size - 1));
  }
}

export function calculatePbo(matrix, blockCount = 16) {
  if (!Number.isSafeInteger(blockCount) || blockCount < 2 || blockCount % 2 !== 0) {
    throw new InputError("block_count", "block_count must be an even integer of at least 2");
  }
  if (!Array.isArray(matrix)) validateMatrix(matrix);
  if (matrix.length < blockCount) {
    throw new InputError("matrix", "performance_matrix must have at least block_count rows");
  }
  if (Array.isArray(matrix[0]) && matrix[0].length < 2) {
    throw new InputError("matrix", "performance_matrix must contain at least 2 strategy columns");
  }
  validateMatrix(matrix);
  finiteMatrix(matrix);
  const blockSize = Math.floor(matrix.length / blockCount);
  const half = blockCount / 2;
  const size = blockSize * half;
  if (size < 2) {
    throw new InputError("matrix", "each half of the split would hold 1 row, too few for a Sharpe ratio; supply at least 4 rows for block_count=2");
  }

  const shifts = matrix[0];
  const columns = shifts.length;
  const moments = blockMoments(matrix, blockCount, blockSize, shifts);
  const train = Array.from({ length: half }, (_, index) => index);
  const test = new Array(half);
  const totals = new Float64Array(columns);
  const squares = new Float64Array(columns);
  const trainScores = new Float64Array(columns);
  const testScores = new Float64Array(columns);
  let overfit = 0;
  let count = 0;
  for (;;) {
    let nextTrain = 0;
    let nextTest = 0;
    for (let block = 0; block < blockCount; block += 1) {
      if (train[nextTrain] === block) nextTrain += 1;
      else test[nextTest++] = block;
    }
    splitSharpes(moments, train, shifts, size, totals, squares, trainScores);
    splitSharpes(moments, test, shifts, size, totals, squares, testScores);
    let best = 0;
    for (let column = 1; column < columns; column += 1) {
      if (trainScores[column] > trainScores[best]) best = column;
    }
    let rank = 1;
    for (const score of testScores) {
      if (score < testScores[best]) rank += 1;
    }
    if (rank / (columns + 1) <= 0.5) overfit += 1;
    count += 1;

    let position = half - 1;
    while (position >= 0 && train[position] === position + half) position -= 1;
    if (position < 0) break;
    train[position] += 1;
    for (let index = position + 1; index < half; index += 1) train[index] = train[index - 1] + 1;
  }
  return {
    pbo: overfit / count,
    combinations_evaluated: count,
    block_count: blockCount,
    strategies: columns,
    observations: blockSize * blockCount,
  };
}

export function probabilityOfBacktestOverfitting(matrix, blockCount) {
  return readInput(() => calculatePbo(matrix, blockCount));
}
