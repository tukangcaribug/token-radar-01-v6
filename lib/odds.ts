// Fitted launch-odds model: logistic regression on the whole snapshot.
// Target: the protocol records a token (gecko_id present). Features:
// log10(age+1) with null age = 677 days plus a null-age flag, log10(TVL),
// clamped 7-day growth, log10(chains). IRLS with L2 = 1.0 on every
// coefficient except the intercept. The same refit runs per fold for the
// held-out and walk-forward Brier scores shown on the dashboard.

import { ageDays, djb2, median, type Proto } from "./fit.ts";

export const NULL_AGE_ODDS_DAYS = 677;
export const ODDS_L2 = 1.0;

export function oddsFeatures(p: Proto): number[] {
  const a = ageDays(p);
  const age = a === null ? NULL_AGE_ODDS_DAYS : a;
  const flag = a === null ? 1 : 0;
  const g = p.change_7d === null ? 0 : Math.max(-0.5, Math.min(1.0, p.change_7d / 100));
  return [
    1,
    Math.log10(age + 1),
    flag,
    Math.log10(p.tvl_usd),
    g,
    Math.log10(Math.max(1, p.chains.length)),
  ];
}

export function hasToken(p: Proto): number {
  return p.gecko_id !== null ? 1 : 0;
}

export function sigmoid(z: number): number {
  if (z >= 0) {
    const e = Math.exp(-z);
    return 1 / (1 + e);
  }
  const e = Math.exp(z);
  return e / (1 + e);
}

// Solve a small linear system by Gaussian elimination (own copy so this
// module stays self-contained for the odds refits).
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    }
    const tmp = M[col];
    M[col] = M[piv];
    M[piv] = tmp;
    const pv = M[col][col];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / pv;
      if (f === 0) continue;
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row, i) => row[n] / M[i][i]);
}

export function logisticFit(rows: Proto[]): number[] {
  const X = rows.map(oddsFeatures);
  const y = rows.map(hasToken);
  const k = X[0].length;
  let beta = new Array(k).fill(0);
  for (let iter = 0; iter < 100; iter++) {
    const grad = new Array(k).fill(0);
    const hess: number[][] = Array.from({ length: k }, () => new Array(k).fill(0));
    for (let i = 0; i < X.length; i++) {
      let z = 0;
      for (let j = 0; j < k; j++) z += beta[j] * X[i][j];
      const pr = sigmoid(z);
      const w = Math.max(pr * (1 - pr), 1e-9);
      for (let a = 0; a < k; a++) {
        grad[a] += X[i][a] * (y[i] - pr);
        for (let b = 0; b < k; b++) hess[a][b] += w * X[i][a] * X[i][b];
      }
    }
    for (let j = 1; j < k; j++) {
      grad[j] -= ODDS_L2 * beta[j];
      hess[j][j] += ODDS_L2;
    }
    const step = solve(hess, grad);
    let shift = 0;
    for (let j = 0; j < k; j++) {
      beta[j] += step[j];
      shift = Math.max(shift, Math.abs(step[j]));
    }
    if (shift < 1e-10) break;
  }
  return beta;
}

export function oddsProb(beta: number[], p: Proto): number {
  const x = oddsFeatures(p);
  let z = 0;
  for (let j = 0; j < beta.length; j++) z += beta[j] * x[j];
  return sigmoid(z);
}

export function brier(beta: number[], rows: Proto[]): number {
  if (rows.length === 0) return NaN;
  let s = 0;
  for (const p of rows) {
    const d = hasToken(p) - oddsProb(beta, p);
    s += d * d;
  }
  return s / rows.length;
}

export function baseBrier(rows: Proto[]): number {
  const rate = rows.reduce((s, p) => s + hasToken(p), 0) / rows.length;
  let s = 0;
  for (const p of rows) {
    const d = hasToken(p) - rate;
    s += d * d;
  }
  return s / rows.length;
}

// Held-out Brier by djb2 slug parity: fit on one fold, score the other.
export function heldOutBrier(all: Proto[]): { brier: number; foldA: number; foldB: number } {
  const A = all.filter((p) => djb2(p.slug) % 2 === 0);
  const B = all.filter((p) => djb2(p.slug) % 2 === 1);
  const bA = brier(logisticFit(A), B);
  const bB = brier(logisticFit(B), A);
  return { brier: (bA + bB) / 2, foldA: bA, foldB: bB };
}

// Walk-forward Brier: train on listings before the cutoff, test dated
// listings at or after it.
export function walkForwardBrier(all: Proto[], cutoff: string): number {
  const tr = all.filter((p) => p.listed_at !== null && p.listed_at < cutoff);
  const te = all.filter((p) => p.listed_at !== null && p.listed_at >= cutoff);
  return brier(logisticFit(tr), te);
}

export { median };
