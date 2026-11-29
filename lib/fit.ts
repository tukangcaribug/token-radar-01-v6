// Price fits for the token radar. All coefficients are refit from the
// snapshot at run time; the offline values in main.ts are only a drift
// check. Features are raw logs: log10(TVL), log10(age+1), log10(chains).
// Null listing date counts as 1000 days of age (the peer median).

export interface Proto {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export const NULL_AGE_DAYS = 1000;
export const AS_OF = "2026-11-14";

export function ageDays(p: Proto): number | null {
  if (!p.listed_at) return null;
  const [y, m, d] = p.listed_at.split("-").map(Number);
  const listed = Date.UTC(y, m - 1, d);
  const asof = Date.UTC(2026, 10, 14);
  return Math.max(0, Math.round((asof - listed) / 86400000));
}

// Raw price features: [1, log10 TVL, log10(age+1), log10(chains)].
export function priceFeatures(p: Proto): number[] {
  const a = ageDays(p);
  const age = a === null ? NULL_AGE_DAYS : a;
  return [
    1,
    Math.log10(p.tvl_usd),
    Math.log10(age + 1),
    Math.log10(Math.max(1, p.chains.length)),
  ];
}

export function sizeFeatures(p: Proto): number[] {
  return [1, Math.log10(p.tvl_usd)];
}

export function logMcap(p: Proto): number {
  return Math.log10(p.mcap_usd as number);
}

// Solve A x = b by Gaussian elimination with partial pivoting.
export function solveLinear(A: number[][], b: number[]): number[] {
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
    if (Math.abs(pv) < 1e-14) throw new Error("singular matrix in solveLinear");
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col] / pv;
      if (f === 0) continue;
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row, i) => row[n] / M[i][i]);
}

// Invert a small square matrix by Gauss-Jordan.
export function invertMatrix(A: number[][]): number[][] {
  const n = A.length;
  const M = A.map((row, i) => [
    ...row,
    ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
  ]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    }
    const tmp = M[col];
    M[col] = M[piv];
    M[piv] = tmp;
    const pv = M[col][col];
    if (Math.abs(pv) < 1e-14) throw new Error("singular matrix in invertMatrix");
    for (let c = 0; c < 2 * n; c++) M[col][c] /= pv;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col];
      if (f === 0) continue;
      for (let c = 0; c < 2 * n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row) => row.slice(n));
}

// Ordinary least squares: beta = (X'X)^-1 X'y.
export function olsFit(X: number[][], y: number[]): number[] {
  const k = X[0].length;
  const xtx: number[][] = Array.from({ length: k }, () => new Array(k).fill(0));
  const xty: number[] = new Array(k).fill(0);
  for (let i = 0; i < X.length; i++) {
    for (let a = 0; a < k; a++) {
      xty[a] += X[i][a] * y[i];
      for (let b = 0; b < k; b++) xtx[a][b] += X[i][a] * X[i][b];
    }
  }
  return solveLinear(xtx, xty);
}

export function predict(beta: number[], x: number[]): number {
  let s = 0;
  for (let i = 0; i < beta.length; i++) s += beta[i] * x[i];
  return s;
}

export function median(xs: number[]): number {
  const v = [...xs].sort((a, b) => a - b);
  const n = v.length;
  if (n === 0) return NaN;
  return n % 2 === 1 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
}

export function medianMiss(errs: number[]): number {
  return Math.pow(10, median(errs.map((e) => Math.abs(e))));
}

export function rmse(errs: number[]): number {
  return Math.sqrt(errs.reduce((s, e) => s + e * e, 0) / errs.length);
}

// djb2 hash of a slug; fold = parity, matching the audit protocol.
export function djb2(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33 + s.charCodeAt(i)) >>> 0);
  return h;
}

export interface SplitStats {
  rmse: number;
  medianMiss: number;
  nTrain: number;
  nTest: number;
  naiveMedianMiss: number;
}

// Two-fold held-out: fit on fold A, test on B, and the reverse. The
// reported RMSE / median miss are the MEAN of the two folds (the audit
// protocol), not a pooled figure.
export function heldOut(
  peers: Proto[],
  feat: (p: Proto) => number[],
): SplitStats {
  const A = peers.filter((p) => djb2(p.slug) % 2 === 0);
  const B = peers.filter((p) => djb2(p.slug) % 2 === 1);
  const run = (tr: Proto[], te: Proto[]): number[] => {
    const beta = olsFit(tr.map(feat), tr.map(logMcap));
    return te.map((p) => predict(beta, feat(p)) - logMcap(p));
  };
  const eAB = run(A, B);
  const eBA = run(B, A);
  const trainMed = median(peers.map(logMcap));
  const naive = peers.map((p) => logMcap(p) - trainMed);
  return {
    rmse: (rmse(eAB) + rmse(eBA)) / 2,
    medianMiss: (medianMiss(eAB) + medianMiss(eBA)) / 2,
    nTrain: A.length,
    nTest: B.length,
    naiveMedianMiss: medianMiss(naive),
  };
}

// Leave-one-out via the hat matrix: loo residual = e_i / (1 - h_ii).
export function looStats(
  peers: Proto[],
  feat: (p: Proto) => number[],
): { rmse: number; medianMiss: number; naiveMedianMiss: number; residuals: number[] } {
  const X = peers.map(feat);
  const y = peers.map(logMcap);
  const k = X[0].length;
  const xtx: number[][] = Array.from({ length: k }, () => new Array(k).fill(0));
  for (let i = 0; i < X.length; i++) {
    for (let a = 0; a < k; a++) {
      for (let b = 0; b < k; b++) xtx[a][b] += X[i][a] * X[i][b];
    }
  }
  const inv = invertMatrix(xtx);
  const beta = olsFit(X, y);
  const residuals: number[] = [];
  const naiveRes: number[] = [];
  const allY = y;
  for (let i = 0; i < X.length; i++) {
    let h = 0;
    for (let a = 0; a < k; a++) {
      let s = 0;
      for (let b = 0; b < k; b++) s += inv[a][b] * X[i][b];
      h += X[i][a] * s;
    }
    const e = y[i] - predict(beta, X[i]);
    residuals.push(e / (1 - h));
    const rest = allY.filter((_, j) => j !== i);
    naiveRes.push(y[i] - median(rest));
  }
  return {
    rmse: rmse(residuals),
    medianMiss: medianMiss(residuals),
    naiveMedianMiss: medianMiss(naiveRes),
    residuals,
  };
}

// Walk-forward: train on listings before the cutoff, test on dated
// listings at or after it. Naive = train median log market value.
export function walkForward(
  peers: Proto[],
  feat: (p: Proto) => number[],
  cutoff: string,
): SplitStats {
  const tr = peers.filter((p) => p.listed_at !== null && p.listed_at < cutoff);
  const te = peers.filter((p) => p.listed_at !== null && p.listed_at >= cutoff);
  const beta = olsFit(tr.map(feat), tr.map(logMcap));
  const errs = te.map((p) => predict(beta, feat(p)) - logMcap(p));
  const trainMed = median(tr.map(logMcap));
  const naive = te.map((p) => logMcap(p) - trainMed);
  return {
    rmse: rmse(errs),
    medianMiss: medianMiss(errs),
    nTrain: tr.length,
    nTest: te.length,
    naiveMedianMiss: medianMiss(naive),
  };
}

export function rSquared(peers: Proto[], feat: (p: Proto) => number[], beta: number[]): number {
  const y = peers.map(logMcap);
  const mean = y.reduce((s, v) => s + v, 0) / y.length;
  let ssTot = 0;
  let ssRes = 0;
  for (let i = 0; i < y.length; i++) {
    const e = y[i] - predict(beta, feat(peers[i]));
    ssTot += (y[i] - mean) ** 2;
    ssRes += e * e;
  }
  return 1 - ssRes / ssTot;
}

// Linear-interpolated quantile, pos = q * (n - 1), as in the audit.
export function quantile(sorted: number[], q: number): number {
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export interface BandSet {
  p10: number;
  p25: number;
  p75: number;
  p90: number;
  cover2575: number;
  cover1090: number;
}

// LOO residual quantiles for the per-row bands, with coverage.
export function looBands(residuals: number[]): BandSet {
  const s = [...residuals].sort((a, b) => a - b);
  const q = (v: number) => quantile(s, v);
  const p10 = q(0.1);
  const p25 = q(0.25);
  const p75 = q(0.75);
  const p90 = q(0.9);
  const in2575 = residuals.filter((r) => r >= p25 && r <= p75).length;
  const in1090 = residuals.filter((r) => r >= p10 && r <= p90).length;
  return {
    p10,
    p25,
    p75,
    p90,
    cover2575: in2575 / residuals.length,
    cover1090: in1090 / residuals.length,
  };
}

// Huber IRLS (c = 1.345, scale = 1.4826 * MAD), raw features, no
// standardisation. Returns the converged beta.
export function huberFit(X: number[][], y: number[]): number[] {
  const n = X.length;
  let beta = olsFit(X, y);
  for (let iter = 0; iter < 60; iter++) {
    const res = X.map((x, i) => y[i] - predict(beta, x));
    const med = median(res);
    const mad = median(res.map((r) => Math.abs(r - med)));
    const s = 1.4826 * mad;
    if (s === 0) break;
    const c = 1.345;
    const w = res.map((r) => {
      const u = Math.abs(r) / (c * s);
      return u <= 1 ? 1 : 1 / u;
    });
    const k = X[0].length;
    const xtwx: number[][] = Array.from({ length: k }, () => new Array(k).fill(0));
    const xtwy: number[] = new Array(k).fill(0);
    for (let i = 0; i < n; i++) {
      for (let a = 0; a < k; a++) {
        xtwy[a] += w[i] * X[i][a] * y[i];
        for (let b = 0; b < k; b++) xtwx[a][b] += w[i] * X[i][a] * X[i][b];
      }
    }
    const next = solveLinear(xtwx, xtwy);
    let shift = 0;
    for (let i = 0; i < next.length; i++) shift = Math.max(shift, Math.abs(next[i] - beta[i]));
    beta = next;
    if (shift < 1e-10) break;
  }
  return beta;
}

// Exact-refit LOO for Huber: refit on every n-1 subset.
export function huberLoo(peers: Proto[], feat: (p: Proto) => number[]): { rmse: number; medianMiss: number } {
  const res: number[] = [];
  for (let i = 0; i < peers.length; i++) {
    const rest = peers.filter((_, j) => j !== i);
    const beta = huberFit(rest.map(feat), rest.map(logMcap));
    res.push(predict(beta, feat(peers[i])) - logMcap(peers[i]));
  }
  return { rmse: rmse(res), medianMiss: medianMiss(res) };
}
