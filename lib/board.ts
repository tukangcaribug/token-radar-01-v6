// Board construction: which rows rank, the odds-adjusted ranking, the
// per-row bands, the peer ratios and the composite score. No protocol
// name appears anywhere in this file — rows are picked by rule only.

import { ageDays, median, type Proto } from "./fit.ts";
import {
  breakEvenOdds,
  holdDaysFor,
  minTicket,
  netValue,
  verdictFor,
  workHoursFor,
  type Verdict,
} from "./farm.ts";

export const EXCLUDED_CATS = new Set([
  "Bridge",
  "Canonical Bridge",
  "Liquid Staking",
  "Liquid Restaking",
  "Restaked BTC",
  "CEX",
]);

const EXCHANGE_PREFIXES = [
  "Binance",
  "Coinbase",
  "Bybit",
  "Kraken",
  "Bitget",
  "OKX",
  "Bitfinex",
  "Gemini",
];

function isVersionedName(name: string): boolean {
  return /\s(v\d+|\d+\.\d+)\s*$/i.test(name);
}

function hasWrappedWord(name: string): boolean {
  return /\b(wrapped|staked|staking)\b/i.test(name);
}

function hasExchangePrefix(name: string): boolean {
  return EXCHANGE_PREFIXES.some((p) => name.startsWith(p));
}

function isBridgeLike(category: string | null): boolean {
  if (category === null) return false;
  const c = category.toLowerCase();
  return c.includes("bridge") || c.includes("wrapper");
}

// A protocol is rankable when it records no token, is not in an excluded
// category, is not a bridge/wrapper product, has no versioned or wrapped
// name, and does not start with an exchange name.
export function isRankable(p: Proto): boolean {
  if (p.gecko_id !== null || p.symbol !== null) return false;
  if (p.category !== null && EXCLUDED_CATS.has(p.category)) return false;
  if (isBridgeLike(p.category)) return false;
  if (isVersionedName(p.name)) return false;
  if (hasWrappedWord(p.name)) return false;
  if (hasExchangePrefix(p.name)) return false;
  return true;
}

export function boardRows(all: Proto[], watchlist: string[]): Proto[] {
  const watch = new Set(watchlist);
  return all.filter((p) => watch.has(p.slug) || isRankable(p));
}

// Median market-value / TVL of the traded peers in one category.
export function peerFdvTvl(all: Proto[], category: string | null): number | null {
  const ratios: number[] = [];
  for (const p of all) {
    if (p.category !== category) continue;
    if (p.mcap_usd === null || p.mcap_usd <= 0) continue;
    ratios.push(p.mcap_usd / p.tvl_usd);
  }
  if (ratios.length === 0) return null;
  return median(ratios);
}

export interface SourcedOdds {
  slug: string;
  odds: number;
  range: [number, number];
  already_launched: boolean;
}

export interface RowInput {
  proto: Proto;
  launch128: number;
  launch94: number;
  fittedOdds: number;
  override: SourcedOdds | null;
  bandFactors: { p10: number; p25: number; p75: number; p90: number };
  peerRatio: number | null;
}

export interface BoardRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  age_days: number | null;
  n_chains: number;
  watchlist: boolean;
  launch_usd: number;
  launch_f8_94_usd: number;
  odds: number;
  odds_source: "fitted" | "sourced";
  odds_range: [number, number] | null;
  already_launched: boolean;
  implied_usd: number;
  band_p25_usd: number;
  band_p75_usd: number;
  band_p10_usd: number;
  band_p90_usd: number;
  verdict: Verdict | "LAUNCHED";
  net_usd: number;
  net_per_hour_usd: number;
  min_ticket_usd: number | null;
  break_even_odds: number | null;
  composite: number;
  peer_fdv_tvl: number | null;
  launch_tvl_ratio: number;
}

export function buildRow(inp: RowInput, watch: boolean): BoardRow {
  const p = inp.proto;
  const odds = inp.override !== null ? inp.override.odds : inp.fittedOdds;
  const implied = inp.launch128 * odds;
  const f = inp.bandFactors;
  const launched = inp.override !== null && inp.override.already_launched;
  const chain = p.chains[0] ?? null;
  const age = ageDays(p);
  const net = netValue(implied, p.tvl_usd, 10000, chain, age);
  const verdict: Verdict | "LAUNCHED" = launched
    ? "LAUNCHED"
    : verdictFor(implied, p.tvl_usd, 10000, chain, age);
  return {
    slug: p.slug,
    name: p.name,
    category: p.category,
    tvl_usd: p.tvl_usd,
    age_days: age,
    n_chains: p.chains.length,
    watchlist: watch,
    launch_usd: inp.launch128,
    launch_f8_94_usd: inp.launch94,
    odds,
    odds_source: inp.override !== null ? "sourced" : "fitted",
    odds_range: inp.override !== null ? inp.override.range : null,
    already_launched: launched,
    implied_usd: implied,
    band_p25_usd: implied * f.p25,
    band_p75_usd: implied * f.p75,
    band_p10_usd: implied * f.p10,
    band_p90_usd: implied * f.p90,
    verdict,
    net_usd: net,
    net_per_hour_usd: net / workHoursFor(holdDaysFor(age)),
    min_ticket_usd: minTicket(implied, p.tvl_usd, chain, age),
    break_even_odds: breakEvenOdds(inp.launch128, p.tvl_usd, 10000, chain, age),
    composite: 0,
    peer_fdv_tvl: inp.peerRatio,
    launch_tvl_ratio: inp.launch128 / p.tvl_usd,
  };
}

// Composite Opportunity Score: mean of the row's implied-value percentile
// and its net $/h percentile over the board, 0-100.
export function applyComposite(rows: BoardRow[]): void {
  const pct = (vals: number[], v: number): number => {
    const below = vals.filter((x) => x < v).length;
    const equal = vals.filter((x) => x === v).length;
    return ((below + 0.5 * equal) / vals.length) * 100;
  };
  const impliedVals = rows.map((r) => r.implied_usd);
  const netVals = rows.map((r) => r.net_per_hour_usd);
  for (const r of rows) {
    r.composite = (pct(impliedVals, r.implied_usd) + pct(netVals, r.net_per_hour_usd)) / 2;
  }
}

export function sortByImplied(rows: BoardRow[]): BoardRow[] {
  return [...rows].sort((a, b) => {
    if (b.implied_usd !== a.implied_usd) return b.implied_usd - a.implied_usd;
    return a.slug < b.slug ? -1 : 1;
  });
}
