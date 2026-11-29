// Farm arithmetic and plan generation. Every number is slice arithmetic
// on the row's own figures — no invented vault names, funding, TGE dates
// or multipliers. Stated assumptions live in FARM_ASSUMPTIONS and are
// printed in the Method view, so a reader can re-do the math.
//
// Constants are the v5 exacts: gas priced per chain, hold by protocol
// age, transaction count and work time from weekly touches.

export const DROP_SHARE = 0.1; // assumed airdrop slice of implied value
export const TICKET_USD = 10000;
export const DEFAULT_TICKET = TICKET_USD;
export const TBILL_RATE = 0.04; // per year
export const CAPITAL_FEE_RATE = 0.01; // 1% of deposit
export const FARM_BAR_PER_HOUR = 25; // dollars per hour to earn FARM
export const FARM_HOURLY = FARM_BAR_PER_HOUR;

export const FARM_ASSUMPTIONS =
  "Slice = 10% drop share x implied value x deposit / TVL. Gas per transaction " +
  "by chain: Ethereum $6, Solana $0.25, any other chain $1.50. Hold by age: " +
  "unlisted 45 days, under 180 days 90 days, under 365 days 60 days, else 30 days. " +
  "Weekly touches = min(ceil(hold / 7), 12); transactions = 4 + touches; " +
  "work = 55 + 5 x touches minutes. Costs = gas x transactions + 1% of capital + " +
  "T-bill 4%/yr over the hold, at a $10,000 ticket unless the what-if controls " +
  "say otherwise. FARM clears costs and $25/h; MARGINAL clears costs; THIN covers " +
  "cash gas only; SKIP does not cover gas.";

// Gas dollars per transaction on a chain (first chain of the protocol).
export function gasPerTx(chain: string | null | undefined): number {
  if (chain === "Ethereum") return 6;
  if (chain === "Solana") return 0.25;
  return 1.5;
}

// Hold in days from the protocol's age in days (null = unlisted).
export function holdDaysFor(ageDays: number | null): number {
  if (ageDays === null) return 45;
  if (ageDays < 180) return 90;
  if (ageDays < 365) return 60;
  return 30;
}

export function weeklyTouches(holdDays: number): number {
  return Math.min(Math.ceil(holdDays / 7), 12);
}

export function txCountFor(holdDays: number): number {
  return 4 + weeklyTouches(holdDays);
}

// Work hours for one row: 55 minutes base + 5 per weekly touch.
export function workHoursFor(holdDays: number): number {
  return (55 + 5 * weeklyTouches(holdDays)) / 60;
}

// Cash gas for one row: gas per tx times the transaction count.
export function gasCash(chain: string | null | undefined, ageDays: number | null): number {
  return gasPerTx(chain) * txCountFor(holdDaysFor(ageDays));
}

// Capital charge per dollar deposited: 1% fee + T-bill over the hold.
export function capitalRate(ageDays: number | null): number {
  return CAPITAL_FEE_RATE + (TBILL_RATE * holdDaysFor(ageDays)) / 365;
}

export function sliceValue(impliedUsd: number, tvlUsd: number, deposit: number): number {
  return DROP_SHARE * impliedUsd * (deposit / tvlUsd);
}

export function totalCost(
  deposit: number,
  chain: string | null | undefined,
  ageDays: number | null,
): number {
  return gasCash(chain, ageDays) + deposit * capitalRate(ageDays);
}

export function netValue(
  impliedUsd: number,
  tvlUsd: number,
  deposit: number,
  chain: string | null | undefined,
  ageDays: number | null,
): number {
  return sliceValue(impliedUsd, tvlUsd, deposit) - totalCost(deposit, chain, ageDays);
}

export type Verdict = "FARM" | "MARGINAL" | "THIN" | "SKIP";

export function verdictFor(
  impliedUsd: number,
  tvlUsd: number,
  deposit: number,
  chain: string | null | undefined,
  ageDays: number | null,
): Verdict {
  const net = netValue(impliedUsd, tvlUsd, deposit, chain, ageDays);
  if (net > 0 && net / workHoursFor(holdDaysFor(ageDays)) >= FARM_BAR_PER_HOUR) return "FARM";
  if (net > 0) return "MARGINAL";
  if (sliceValue(impliedUsd, tvlUsd, deposit) > gasCash(chain, ageDays)) return "THIN";
  return "SKIP";
}

// Smallest deposit whose slice covers its own costs. Null when no size
// breaks even (slice rate below the capital rate). No upper bound here —
// the plan deposit clamps the result into $50-$10,000 instead.
export function minTicket(
  impliedUsd: number,
  tvlUsd: number,
  chain: string | null | undefined,
  ageDays: number | null,
): number | null {
  const hold = holdDaysFor(ageDays);
  const rate =
    (DROP_SHARE * impliedUsd) / tvlUsd -
    CAPITAL_FEE_RATE -
    (TBILL_RATE * hold) / 365;
  if (rate <= 0) return null;
  return Math.round(gasCash(chain, ageDays) / rate);
}

// Plan deposit for a row: $1,000 when no size breaks even, else the
// minimum ticket clamped to $50-$10,000.
export function planDeposit(minTicketUsd: number | null): number {
  if (minTicketUsd === null) return 1000;
  return Math.min(10000, Math.max(50, minTicketUsd));
}

// Launch odds this row would need to break even at the given ticket.
export function breakEvenOdds(
  launchUsd: number,
  tvlUsd: number,
  deposit: number,
  chain: string | null | undefined,
  ageDays: number | null,
): number | null {
  const denom = DROP_SHARE * launchUsd * (deposit / tvlUsd);
  if (denom <= 0) return null;
  return totalCost(deposit, chain, ageDays) / denom;
}

export function money(n: number): string {
  if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
  if (n >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
  return "$" + n.toFixed(0);
}

export function moneyFull(n: number): string {
  return "$" + Math.round(n).toLocaleString("en-US");
}

// Per-step costs for a plan of the given deposit. They add up exactly to
// totalCost(deposit, chain, age): gas is split 2 tx on the bridge step,
// 1 on the confirm step (plus the 1% capital fee), one per weekly touch
// on the check step, and 1 on the exit step (plus the T-bill charge) —
// 4 + touches transactions in total. The read and deposit steps cost $0.
export function stepCosts(
  deposit: number,
  chain: string | null | undefined,
  ageDays: number | null,
): number[] {
  const gas = gasPerTx(chain);
  const hold = holdDaysFor(ageDays);
  const touches = weeklyTouches(hold);
  const capFee = deposit * CAPITAL_FEE_RATE;
  const tbill = (deposit * TBILL_RATE * hold) / 365;
  return [0, 2 * gas, 0, gas + capFee, gas * touches, gas + tbill];
}
