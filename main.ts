// Token Radar v6 — entrypoint.
// Reads the sealed snapshot, refits the price and odds models from it,
// builds the 196-row odds-adjusted board, writes board.json + the
// dashboard data, copies dashboard/ and screenshots/, and writes the
// dossier with the kit's vendored library. Standard library only.
// Deterministic: two runs write byte-identical output.

import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-board.ts";
import "./dashboard/steps.js";
import {
  EXCLUDED_CATS,
  applyComposite,
  boardRows,
  buildRow,
  peerFdvTvl,
  sortByImplied,
  type BoardRow,
  type SourcedOdds,
} from "./lib/board.ts";
import {
  FARM_ASSUMPTIONS,
  holdDaysFor,
  money,
  planDeposit,
  stepCosts,
  totalCost,
} from "./lib/farm.ts";
import {
  ageDays,
  djb2,
  heldOut,
  huberFit,
  huberLoo,
  looBands,
  looStats,
  logMcap,
  median,
  olsFit,
  predict,
  priceFeatures,
  quantile,
  rSquared,
  rmse,
  medianMiss,
  sizeFeatures,
  walkForward,
  type Proto,
} from "./lib/fit.ts";
import {
  baseBrier,
  brier,
  hasToken,
  heldOutBrier,
  logisticFit,
  oddsProb,
  walkForwardBrier,
} from "./lib/odds.ts";

const ROOT = dirname(fileURLToPath(import.meta.url));
const NODE = (globalThis as any).RadarSteps as {
  farmSteps: (category: string | null, chain: string, deposit: number, hold: number) => string[];
  thesisFor: (tvl: number, launch: number, peer: number | null, odds: number, implied: number, lo: number, hi: number) => string;
  tagsFor: (age: number | null, tvl: number, verdict: string) => string[];
};

// Offline fits (audit recompute). The program refits from the snapshot
// and refuses to continue if the live refit drifts from these.
const OFFLINE_F8_128 = [3.685129, 0.506587, -0.200213, 0.106534];
const OFFLINE_F8_94 = [5.314531, 0.366288, -0.363803, -0.132635];
const OFFLINE_ODDS = [-3.8744, 1.657, 0.95, -0.3425, -0.9664, 0.6228];
const DRIFT_TOL = 1e-6;

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function fail(msg: string): never {
  throw new Error("token-radar-v6: " + msg);
}

function checkDrift(label: string, live: number[], offline: number[], tol: number): number {
  let worst = 0;
  for (let i = 0; i < offline.length; i++) {
    worst = Math.max(worst, Math.abs(live[i] - offline[i]));
  }
  if (worst > tol) fail(`${label} drift ${worst} exceeds ${tol}`);
  return worst;
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Proto[];
  watchlist: string[];
}

function main(): void {
  const inputPath = arg("--input", "/input/snapshot.json");
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || arg("--out", "/output");
  const snapRaw = readFileSync(inputPath, "utf-8");
  const snap: Snapshot = JSON.parse(snapRaw);
  const snapMd5 = createHash("md5").update(snapRaw).digest("hex");
  const all = snap.protocols;
  const watch = new Set(snap.watchlist);

  const overridesRaw = JSON.parse(
    readFileSync(join(ROOT, "data", "sourced-odds.json"), "utf-8"),
  );
  const overrides = new Map<string, SourcedOdds>();
  for (const o of overridesRaw.overrides) {
    overrides.set(o.slug, {
      slug: o.slug,
      odds: o.odds,
      range: [o.range[0], o.range[1]],
      already_launched: o.already_launched,
    });
  }

  // ---- peer sets -------------------------------------------------------
  const peers128 = all.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0);
  const peers94 = peers128.filter((p) => p.category === null || !EXCLUDED_CATS.has(p.category));
  if (peers128.length !== 128) fail(`peer set 128 has ${peers128.length}`);
  if (peers94.length !== 94) fail(`peer set 94 has ${peers94.length}`);

  // ---- price refits + drift check ---------------------------------------
  const beta128 = olsFit(peers128.map(priceFeatures), peers128.map(logMcap));
  const drift128 = checkDrift("F8-128", beta128, OFFLINE_F8_128, DRIFT_TOL);
  const beta94 = olsFit(peers94.map(priceFeatures), peers94.map(logMcap));
  const drift94 = checkDrift("F8-94", beta94, OFFLINE_F8_94, DRIFT_TOL);
  const size128 = olsFit(peers128.map(sizeFeatures), peers128.map(logMcap));
  const size94 = olsFit(peers94.map(sizeFeatures), peers94.map(logMcap));
  const huber94 = huberFit(peers94.map(priceFeatures), peers94.map(logMcap));

  // ---- validation tables (all program-computed) ------------------------
  const val = (peers: Proto[], feat: (p: Proto) => number[], beta: number[]) => {
    const ho = heldOut(peers, feat);
    const loo = looStats(peers, feat);
    const wf01 = walkForward(peers, feat, "2024-01-01");
    const wf07 = walkForward(peers, feat, "2024-07-01");
    return {
      beta: beta.map(round6),
      n: peers.length,
      r2: round6(rSquared(peers, feat, beta)),
      hoRmse: round6(ho.rmse),
      hoMm: round6(ho.medianMiss),
      hoFolds: [round6(0), round6(0)],
      looRmse: round6(loo.rmse),
      looMm: round6(loo.medianMiss),
      looNaiveMm: round6(loo.naiveMedianMiss),
      wf0101Mm: round6(wf01.medianMiss),
      wf0101Naive: round6(wf01.naiveMedianMiss),
      wf0101N: [wf01.nTrain, wf01.nTest],
      wf0701Mm: round6(wf07.medianMiss),
      wf0701Naive: round6(wf07.naiveMedianMiss),
      wf0701N: [wf07.nTrain, wf07.nTest],
    };
  };
  // Held-out per-fold median misses (for the fold detail line).
  const foldMm = (peers: Proto[], feat: (p: Proto) => number[]): [number, number] => {
    const A = peers.filter((p) => djb2(p.slug) % 2 === 0);
    const B = peers.filter((p) => djb2(p.slug) % 2 === 1);
    const run = (tr: Proto[], te: Proto[]) => {
      const b = olsFit(tr.map(feat), tr.map(logMcap));
      return medianMiss(te.map((p) => predict(b, feat(p)) - logMcap(p)));
    };
    return [round6(run(A, B)), round6(run(B, A))];
  };
  const huberFoldMm = (peers: Proto[]): [number, number] => {
    const A = peers.filter((p) => djb2(p.slug) % 2 === 0);
    const B = peers.filter((p) => djb2(p.slug) % 2 === 1);
    const run = (tr: Proto[], te: Proto[]) => {
      const b = huberFit(tr.map(priceFeatures), tr.map(logMcap));
      return medianMiss(te.map((p) => predict(b, priceFeatures(p)) - logMcap(p)));
    };
    return [round6(run(A, B)), round6(run(B, A))];
  };
  const huberHo = (() => {
    const A = peers94.filter((p) => djb2(p.slug) % 2 === 0);
    const B = peers94.filter((p) => djb2(p.slug) % 2 === 1);
    const fold = (tr: Proto[], te: Proto[]) => {
      const b = huberFit(tr.map(priceFeatures), tr.map(logMcap));
      const errs = te.map((p) => predict(b, priceFeatures(p)) - logMcap(p));
      return { rmse: rmse(errs), mm: medianMiss(errs) };
    };
    const f1 = fold(A, B);
    const f2 = fold(B, A);
    return { rmse: (f1.rmse + f2.rmse) / 2, mm: (f1.mm + f2.mm) / 2 };
  })();
  const huberWf = (cutoff: string) => {
    const tr = peers94.filter((p) => p.listed_at !== null && p.listed_at < cutoff);
    const te = peers94.filter((p) => p.listed_at !== null && p.listed_at >= cutoff);
    const b = huberFit(tr.map(priceFeatures), tr.map(logMcap));
    const errs = te.map((p) => predict(b, priceFeatures(p)) - logMcap(p));
    const trainMed = median(tr.map(logMcap));
    return {
      mm: medianMiss(errs),
      naive: medianMiss(te.map((p) => logMcap(p) - trainMed)),
      n: [tr.length, te.length],
    };
  };

  const v128 = val(peers128, priceFeatures, beta128);
  v128.hoFolds = foldMm(peers128, priceFeatures);
  const v94 = val(peers94, priceFeatures, beta94);
  v94.hoFolds = foldMm(peers94, priceFeatures);
  const vSize128 = val(peers128, sizeFeatures, size128);
  vSize128.hoFolds = foldMm(peers128, sizeFeatures);
  const vSize94 = val(peers94, sizeFeatures, size94);
  vSize94.hoFolds = foldMm(peers94, sizeFeatures);
  const huberLooRes = huberLoo(peers94, priceFeatures);
  const hw01 = huberWf("2024-01-01");
  const hw07 = huberWf("2024-07-01");
  const vHuber = {
    beta: huber94.map(round6),
    n: 94,
    r2: round6(rSquared(peers94, priceFeatures, huber94)),
    hoRmse: round6(huberHo.rmse),
    hoMm: round6(huberHo.mm),
    hoFolds: huberFoldMm(peers94),
    looRmse: round6(huberLooRes.rmse),
    looMm: round6(huberLooRes.medianMiss),
    looNaiveMm: round6(v94.looNaiveMm),
    wf0101Mm: round6(hw01.mm),
    wf0101Naive: round6(hw01.naive),
    wf0101N: hw01.n,
    wf0701Mm: round6(hw07.mm),
    wf0701Naive: round6(hw07.naive),
    wf0701N: hw07.n,
  };

  // LOO bands from the shipped fit's residuals.
  const loo128 = looStats(peers128, priceFeatures);
  const bands128 = looBands(loo128.residuals);
  const loo94 = looStats(peers94, priceFeatures);
  const bands94 = looBands(loo94.residuals);
  const bandFactors = {
    p10: Math.pow(10, bands128.p10),
    p25: Math.pow(10, bands128.p25),
    p75: Math.pow(10, bands128.p75),
    p90: Math.pow(10, bands128.p90),
  };

  // ---- odds refit ------------------------------------------------------
  const oddsBeta = logisticFit(all);
  const oddsDrift = checkDrift("odds", oddsBeta, OFFLINE_ODDS, 5e-3);
  const hoBrier = heldOutBrier(all);
  const wfBrier = walkForwardBrier(all, "2024-07-01");
  const base = baseBrier(all);

  // ---- board -----------------------------------------------------------
  const rows = boardRows(all, snap.watchlist);
  if (rows.length !== 196) fail(`board has ${rows.length} rows, expected 196`);
  const built: BoardRow[] = rows.map((p) => {
    const launch128 = Math.pow(10, predict(beta128, priceFeatures(p)));
    const launch94 = Math.pow(10, predict(beta94, priceFeatures(p)));
    const fitted = oddsProb(oddsBeta, p);
    return buildRow(
      {
        proto: p,
        launch128,
        launch94,
        fittedOdds: fitted,
        override: overrides.get(p.slug) ?? null,
        bandFactors,
        peerRatio: peerFdvTvl(all, p.category),
      },
      watch.has(p.slug),
    );
  });
  applyComposite(built);
  const ranked = sortByImplied(built);

  const counts = { FARM: 0, MARGINAL: 0, THIN: 0, SKIP: 0, LAUNCHED: 0 };
  for (const r of ranked) counts[r.verdict]++;
  const boardTotal = ranked.reduce((s, r) => s + Math.round(r.implied_usd), 0);
  const bestFarm = ranked
    .filter((r) => r.verdict === "FARM")
    .sort((a, b) => b.net_per_hour_usd - a.net_per_hour_usd)[0] ?? null;

  // ---- board.json ------------------------------------------------------
  const boardJsonRows = ranked.map((r, i) => {
    const p = all.find((x) => x.slug === r.slug) as Proto;
    const chain = p.chains[0] ?? null;
    const age = r.age_days;
    const deposit = planDeposit(r.min_ticket_usd);
    const steps = NODE.farmSteps(r.category, chain ?? "its home chain", deposit, holdDaysFor(age));
    // Thesis uses the 4-decimal peer ratio and 4-decimal odds, the same
    // values data.js carries, so the page and board.json print the
    // identical thesis string.
    const peer4 = r.peer_fdv_tvl === null ? null : Math.round(r.peer_fdv_tvl * 10000) / 10000;
    const odds4 = Math.round(r.odds * 10000) / 10000;
    const thesis = NODE.thesisFor(
      r.tvl_usd,
      r.launch_usd,
      peer4,
      odds4,
      r.implied_usd,
      r.band_p25_usd,
      r.band_p75_usd,
    );
    return {
      slug: r.slug,
      name: r.name,
      rank: i + 1,
      implied_value_usd: Math.round(r.implied_usd),
      farm_steps: steps,
      category: r.category,
      tvl_usd: r.tvl_usd,
      age_days: r.age_days,
      n_chains: r.n_chains,
      watchlist: r.watchlist,
      launch_value_usd: Math.round(r.launch_usd),
      launch_f8_94_usd: Math.round(r.launch_f8_94_usd),
      odds: round6(r.odds),
      odds_source: r.odds_source,
      odds_range: r.odds_range,
      already_launched: r.already_launched,
      band_p25_usd: Math.round(r.band_p25_usd),
      band_p75_usd: Math.round(r.band_p75_usd),
      band_p10_usd: Math.round(r.band_p10_usd),
      band_p90_usd: Math.round(r.band_p90_usd),
      verdict: r.verdict,
      net_usd: Math.round(r.net_usd * 100) / 100,
      net_per_hour_usd: Math.round(r.net_per_hour_usd * 100) / 100,
      min_ticket_usd: r.min_ticket_usd,
      break_even_odds: r.break_even_odds === null ? null : round6(r.break_even_odds),
      composite_score: Math.round(r.composite * 10) / 10,
      peer_fdv_tvl: r.peer_fdv_tvl === null ? null : round6(r.peer_fdv_tvl),
      launch_tvl_ratio: round6(r.launch_tvl_ratio),
      plan_deposit_usd: deposit,
      plan_cost_usd: Math.round(totalCost(deposit, chain, age) * 100) / 100,
      step_costs_usd: stepCosts(deposit, chain, age).map((c) => Math.round(c * 100) / 100),
      thesis,
      tags: NODE.tagsFor(r.age_days, r.tvl_usd, r.verdict),
    };
  });

  const withToken = all.filter((p) => hasToken(p) === 1).length;
  const meta = {
    model: "F8-128 OLS (price) + fitted logistic (odds) + sourced odds overrides",
    snapshot_md5: snapMd5,
    snapshot_as_of: snap.as_of,
    n_protocols: all.length,
    n_board: ranked.length,
    n_watchlist: snap.watchlist.length,
    watchlist_covered: snap.watchlist.length,
    board_implied_total_usd: boardTotal,
    top_implied_usd: Math.round(ranked[0].implied_usd),
    farm_counts: counts,
    best_farm_slug: bestFarm ? bestFarm.slug : null,
    best_farm_net_per_hour_usd: bestFarm ? Math.round(bestFarm.net_per_hour_usd * 100) / 100 : null,
    census: {
      total: all.length,
      records_token: withToken,
      records_no_token: all.length - withToken,
      watchlist: snap.watchlist.length,
      board: ranked.length,
      rankable_only: ranked.length - snap.watchlist.length,
    },
    drift: { f8_128: drift128, f8_94: drift94, odds: oddsDrift },
    validation: { f8_128: v128, f8_94: v94, size_128: vSize128, size_94: vSize94, huber_94: vHuber },
    bands_128: {
      p10: round6(bands128.p10),
      p25: round6(bands128.p25),
      p75: round6(bands128.p75),
      p90: round6(bands128.p90),
      cover_25_75: round6(bands128.cover2575),
      cover_10_90: round6(bands128.cover1090),
    },
    bands_94: {
      p10: round6(bands94.p10),
      p25: round6(bands94.p25),
      p75: round6(bands94.p75),
      p90: round6(bands94.p90),
      cover_25_75: round6(bands94.cover2575),
      cover_10_90: round6(bands94.cover1090),
    },
    odds: {
      beta: oddsBeta.map(round6),
      brier_held_out: round6(hoBrier.brier),
      brier_fold_a: round6(hoBrier.foldA),
      brier_fold_b: round6(hoBrier.foldB),
      brier_walk_forward_0701: round6(wfBrier),
      brier_base: round6(base),
    },
    farm_assumptions: FARM_ASSUMPTIONS,
  };

  // ---- output ----------------------------------------------------------
  const dashOut = join(outDir, "dashboard");
  const shotsOut = join(outDir, "screenshots");
  mkdirSync(dashOut, { recursive: true });
  mkdirSync(shotsOut, { recursive: true });
  writeFileSync(join(outDir, "board.json"), JSON.stringify({ meta, rows: boardJsonRows }));

  const dashSrc = join(ROOT, "dashboard");
  for (const f of readdirSync(dashSrc)) {
    const src = join(dashSrc, f);
    if (statSync(src).isFile()) copyFileSync(src, join(dashOut, f));
  }
  const shotsSrc = join(ROOT, "screenshots");
  for (const f of readdirSync(shotsSrc)) {
    const src = join(shotsSrc, f);
    if (statSync(src).isFile()) copyFileSync(src, join(shotsOut, f));
  }

  // Compact dashboard data: rows as arrays, bands derived client-side.
  const cats: string[] = [];
  const catIdx = (c: string | null): number => {
    const key = c ?? "";
    let i = cats.indexOf(key);
    if (i < 0) {
      cats.push(key);
      i = cats.length - 1;
    }
    return i;
  };
  const vcode = (v: string): string =>
    v === "FARM" ? "F" : v === "MARGINAL" ? "M" : v === "THIN" ? "T" : v === "LAUNCHED" ? "L" : "S";
  const dataRows = ranked.map((r) => [
    r.slug,
    r.name,
    catIdx(r.category),
    r.tvl_usd,
    r.age_days === null ? -1 : r.age_days,
    r.n_chains,
    Math.round(r.launch_usd),
    Math.round(r.implied_usd),
    Math.round(r.odds * 10000) / 10000,
    r.odds_source === "sourced" ? 1 : 0,
    vcode(r.verdict),
    Math.round(r.net_per_hour_usd * 10) / 10,
    r.min_ticket_usd ?? 0,
    Math.round(r.composite * 10) / 10,
    r.peer_fdv_tvl === null ? 0 : Math.round(r.peer_fdv_tvl * 10000) / 10000,
    r.watchlist ? 1 : 0,
    (all.find((x) => x.slug === r.slug) as Proto).chains[0] ?? "",
  ]);
  const sourced = overridesRaw.overrides.map((o: any) => ({
    slug: o.slug,
    name: (all.find((p) => p.slug === o.slug) as Proto).name,
    odds: o.odds,
    fitted: round6(oddsProb(oddsBeta, all.find((p) => p.slug === o.slug) as Proto)),
    range: o.range,
    already_launched: o.already_launched,
    source_label: o.source_label,
    source: o.source,
    source_date: o.source_date,
    quote: o.quote,
    reason: o.reason,
    second_label: o.second_source_label,
    second_source: o.second_source,
    second_date: o.second_source_date,
    second_quote: o.second_quote,
  }));
  const dataJs =
    "window.RADAR=" +
    JSON.stringify({
      meta: {
        asOf: snap.as_of,
        nBoard: ranked.length,
        nWatch: snap.watchlist.length,
        boardTotal,
        topImplied: Math.round(ranked[0].implied_usd),
        farmCounts: counts,
        census: meta.census,
        validation: meta.validation,
        bands128: meta.bands_128,
        odds: meta.odds,
        farmAssumptions: FARM_ASSUMPTIONS,
        bandFactors: {
          p10: round6(bandFactors.p10),
          p25: round6(bandFactors.p25),
          p75: round6(bandFactors.p75),
          p90: round6(bandFactors.p90),
        },
      },
      cats,
      rows: dataRows,
      sourced,
    }) +
    ";\n";
  writeFileSync(join(dashOut, "data.js"), dataJs);

  writeFileSync(join(outDir, "dossier.json"), buildDossier(outDir, { text_max_bytes: 65536 }));
  console.log(
    `token-radar v6: ${ranked.length} rows, board ${money(boardTotal)}, ` +
      `top ${ranked[0].slug} ${money(ranked[0].implied_usd)}, ` +
      `FARM ${counts.FARM} MARGINAL ${counts.MARGINAL} THIN ${counts.THIN} SKIP ${counts.SKIP} LAUNCHED ${counts.LAUNCHED}`,
  );
}

main();
