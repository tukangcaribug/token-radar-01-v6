[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/tukangcaribug/token-radar-01-v6/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/tukangcaribug/token-radar-01-v6/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# Launch Radar v6 — pre-token value, fitted and tested

A radar for protocols that record no token yet: it prices what a token
would be worth if the protocol launched one, ranks the board by that
value, and shows whether farming each protocol pays.

v6 revises the v5 entry in three ways: the price model is fitted on all
128 token-bearing peers instead of 94; the top launch odds are
overridden with sourced evidence instead of the fitted value alone; and
the farm arithmetic uses the same constants as v5, so the verdicts are
comparable across versions. Nothing on the board is invented: every
number below is computed by the program from the snapshot, and the
validation table reports the misses as well as the hits.

## The model

Launch value is an OLS fit of log10(market cap) on log10(TVL),
log10(age+1) and log10(chain count), fitted on all 128 peers with
market cap above zero in the snapshot (as of 2026-11-14, 758
protocols; snapshot md5 `fabd8e62c3024f5a7d0e2a060863c494`). A null
listing date counts as 1000 days, the peer median. The program refits
the four coefficients at run time and refuses to write a board when
any of them drifts from the offline fit by more than 1e-6; measured
drift is 3.7e-07.

```
log10(launch value) = 3.685129 + 0.506587·log10(TVL)
                      − 0.200213·log10(age+1) + 0.106534·log10(chains)
```

Ranking value is launch value × launch odds, and the board's default
sort is the Composite Opportunity Score (mean of the implied-value
percentile and the net $/h percentile, 0–100, recomputed live under
the what-if controls).

## Launch odds — fitted logistic + sourced overrides

The odds come from a logistic model on all 758 protocols (age, size,
7-day growth, chain count), refit by IRLS at run time (L2 1.0; full-fit
drift vs the offline beta is 4.7e-05). Held-out Brier 0.1488 (folds
0.1547 / 0.1428), base rate 0.1650, walk-forward 0.1054. Growth is
banned from the price model and allowed in the odds model only.

```
logit(p) = −3.8744 + 1.6570·log10(age+1) + 0.9500·null-age flag
           − 0.3425·log10(TVL) − 0.9664·growth + 0.6228·log10(chains)
```

Seven rows carry a sourced override, researched 29 Nov 2026 and stored
in `data/sourced-odds.json` (slug, odds, range, source URL, date,
quote). The program reads them at run time; no protocol name appears
in the code.

| Row | Fitted | Sourced | Range |
|---|---|---|---|
| Veda | 16.7% | **25%** | 20–30% |
| DeFi Saver | 36.4% | **20%** | 15–25% |
| Steakhouse Financial | 13.0% | **8%** | 5–10% |
| Sentora Curator | 8.1% | **5%** | 3–6% |
| Gauntlet | 13.8% | **4%** | 3–5% |
| Bittensor dTAO | 2.1% | **1%** | 0–2%, already launched |
| Kava Mint | 36.4% | **1%** | 0–2%, already launched |

Veda is the only honest odds increase (a multi-season points program);
the rest are cuts. Bittensor dTAO and Kava Mint already launched — they
stay on the board for audit only and are excluded from the farm
verdict counts. Sourced odds cannot be fitted or validated from the
snapshot, and this entry does not claim the 46–85% odds some winning
boards show for these rows: no public source was found for them.

## Sensitivity and robustness

The shipped F8-128 fit sits beside three companions in the Method view,
so the trade of moving from 94 to 128 peers is visible, not hidden:

- F8-94 (same fit as v5): `5.314531 + 0.366288·log10(TVL) −
  0.363803·log10(age+1) − 0.132635·log10(chains)` (drift 4.2e-07).
- Size-only-128: `3.024673 + 0.522266·log10(TVL)`; size-only-94:
  `3.907676 + 0.404868·log10(TVL)`.
- Huber-F8-94 (robustness row, not the model): `4.635440 +
  0.395721·log10(TVL) − 0.196313·log10(age+1) −
  0.188354·log10(chains)` (Huber IRLS c=1.345, s=1.4826·MAD).

## How good it is, honestly

| Fit | HO RMSE | HO miss | LOO miss | LOO RMSE | WF 2024-01-01 | WF 2024-07-01 | R² |
|---|---|---|---|---|---|---|---|
| **F8-128 shipped** | 0.9087 | ×3.52 | **×3.76** | 0.9271 | ×2.86 (naive ×3.57) | **×3.87** (naive ×4.05) | 0.1981 |
| F8-94 sensitivity | 0.8614 | ×3.24 | **×3.31** | 0.8902 | ×3.15 (naive ×2.52) | **×2.21** (naive ×2.87) | 0.1222 |
| Size-only-128 | 0.9108 | ×3.52 | ×3.40 | 0.9152 | ×2.91 (naive ×3.57) | ×3.16 (naive ×4.05) | 0.1939 |
| Size-only-94 | 0.8555 | ×3.46 | ×3.65 | 0.8783 | ×2.08 (naive ×2.52) | ×2.17 (naive ×2.87) | 0.1026 |
| Huber-F8-94 | 0.8579 | ×3.12 | **×3.27** | 0.8869 | ×2.71 (naive ×2.52) | ×2.94 (naive ×2.87) | 0.1191 |

Held-out is the mean of the two djb2-parity folds. Three things do not
pass and are printed on the dashboard rather than hidden: the shipped
F8-128 leave-one-out median miss is ×3.76 against a ×3.3 target, and
its walk-forward 2024-07-01 median miss is ×3.87 against a ×2.7 target
(barely beating the naive ×4.05). The 2024-01-01 walk-forward does beat
its naive (×2.86 vs ×3.57). In-sample R² is 0.1981 — four-fifths of log
market-cap variance is unexplained, and the typical implied value is
uncertain by about ×9.

Every row carries a P25–P75 and P10–P90 band from the leave-one-out
residuals of the shipped fit (×0.292 / ×4.546 and ×0.063 / ×8.907);
coverage is 50.0% inside P25–P75 and 79.7% inside P10–P90, stated on
the cover card, not rounded up. The F8-94 sensitivity passes
leave-one-out (×3.31) and walk-forward 2024-07-01 (×2.21) with the
smaller peer set — the cost of the 128-peer headline is visible in
the table above.

## The board

196 rows (40 watchlist + 156 rankable pre-token), census 758/758.
Rank 1 is Veda at $19,882,139 — odds-adjusted, so it is no longer the
biggest launch value on the board. Board implied total is
$325,321,002 (fitted-only total would be $341,805,859 — the sourced
overrides cut a net ~$16.5M).

| # | Row | Launch | Odds | Implied |
|---|---|---|---|---|
| 1 | Veda | $79,528,556 | 25% sourced | **$19,882,139** |
| 2 | Steakhouse Financial | $107,283,266 | 8% sourced | $8,582,661 |
| 3 | Upshift | $44,240,798 | 18.6% fitted | $8,229,312 |
| 4 | USDD | $56,136,166 | 11.7% fitted | $6,555,086 |
| 5 | Lagoon | $25,428,464 | 25.2% fitted | $6,397,040 |

Farm verdicts net a slice of the drop (10% of implied value to
depositors, deposit share of TVL) against fees and T-bill at a $10,000
ticket: FARM 4, MARGINAL 5, THIN 121, SKIP 64, LAUNCHED 2. Best per
hour is Steer Protocol at +$78.85/h (#23, minimum ticket $1,138),
followed by Nucleus at +$59.02/h (#91, minimum ticket $1,464);
BTCFi CDP (+$40.15/h) and SyncSwap (+$36.41/h) are the other two FARM
rows. Costs are gas per chain (Ethereum $6, Solana $0.25, other $1.50
per transaction) × (4 + weekly touches) transactions + 1% of capital +
T-bill 4%/yr over the hold; hold by age is 45 days unlisted, 90 days
under 180 days, 60 days under 365 days, else 30 days; work is 55 +
5×touches minutes. FARM clears costs and $25/h; MARGINAL clears
costs; THIN covers cash gas only; SKIP does not cover gas. Each row
also reports its minimum viable ticket and the launch odds it would
need to break even. Every farm step is generated from the row's own
chains, category, TVL and age by a stated rule; the snapshot carries
no vault names, point multipliers, funding figures, TGE dates or
farmer counts, and none are invented — anything that is a proxy is
labelled one.

## Run it

```
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
node gate-check.mjs out
```

Node 22, standard library only. Two runs write byte-identical outputs.
The program writes `board.json`, `data.js`, `dashboard/` and
`screenshots/` into the output directory, plus `dossier.json` from the
kit's vendored library (507,371 bytes). The dashboard renders with no
network; open `out/dashboard/index.html`. Views: Board (default),
protocol detail (click a row, or `?view=detail&slug=…`), Method &
evidence, and filtered board
(`?view=filtered&conviction=High&capital=low`). What-if controls
(ticket, drop share, T-bill) recompute verdicts live. The local gate
replica (`gate-check.mjs`) runs eight checks plus determinism: **8/8
pass**.

## Files

- `main.ts` — entrypoint: read snapshot, build, self-check, write outputs
- `lib/fit.ts` — price fit, held-out / leave-one-out / walk-forward tests
- `lib/odds.ts` — launch-odds logistic model
- `lib/board.ts` — board assembly, term tables, evidence object
- `lib/farm.ts` — farm cost model, slice arithmetic, playbook steps
- `lib/` — no protocol names anywhere in the code; every name on the page comes from the snapshot
- `data/sourced-odds.json` — the seven sourced odds overrides
- `dashboard/` — index.html, app.css, app.js, steps.js (34,253 bytes total)
- `screenshots/` — 1-board, 2-detail, 3-filtered (1440×900)
- `gate-check.mjs` — local replica of the eight gate checks + determinism
- `vendor/makefun-board.ts` — the kit's dossier library, copied byte for byte
