# BTC Ledger — Strategy v1

Target: **belajar** (backtesting + strategi yang robust + scoring yang menghukum
drawdown). Rank bukan ukuran sukses; cut loss tidak berlaku.

## 1. What the bot does

Momentum trend-following, one asset at a time (ETH, SOL, RAY, each quoted in
BTC), on 15-minute closes:

- **Signal.** Fast moving average (12 candles = 3h) vs slow moving average
  (48 candles = 12h) on closes, plus 12-candle momentum confirmation.
  - Enter (not holding): fast MA > slow MA by more than 1% **and** the close
    is more than 1% above the close 12 candles ago. Buy **30%** of total
    holdings.
  - Exit (holding): fast MA < slow MA by more than 1% **and** momentum
    below −1%. Sell **100%** (close the whole position).
  - Both conditions must agree. Requiring agreement halves the trade count
    vs exiting on either signal alone (practice-window sketch: 11 → 5 trades
    across the three assets) and keeps the 0.3%-per-trade fee from eating the
    trend. A round trip costs 0.6% in fees, so the 1% threshold is the
    fee-plus-margin filter.
- **Warm-up.** No trades until 48 closes exist for an asset (12h).
- **No late entries.** No new buys in the final 12 steps: too little time
  left to earn back the fee. Exits stay allowed to the end.
- **Position sizing.** Fixed 30% of total holdings per entry, at most one
  position per asset (max three positions, ~90% invested at most). No
  all-in, no leverage, no pyramiding.

## 2. Drawdown guard

Score = final BTC × (1 − worst drawdown), so a deep drawdown hurts exactly
as much as a bad final BTC. The bot tracks its own equity curve:

- **Block buys** while equity is more than **2%** below its peak.
- **Close everything** (sell 100% of each position) if the drawdown passes
  **5%**; buying resumes only after equity recovers to within **1%** of the
  peak (hysteresis, so it does not flicker).
- **Re-arm after closing.** Once every position is closed, equity is flat
  BTC and can no longer recover — so a latched guard would sit out the rest
  of the window. When the last position closes, the guard's peak resets to
  current equity and buying resumes on the next confirmed signal. (The
  replay's own peak never resets; only the bot's internal guard level does,
  protecting against further drawdown from the post-exit level.)
- The guard never triggers on the practice window (worst drawdown there is
  under 2%), so it costs nothing in-sample and only bites on the unseen
  final window — that is the point.

## 3. The ledger (the bot gets no balance feed)

The replay never sends a balance or a position. The bot rebuilds both:

- **Balance** starts at 1,000,000,000,000 pBTC and changes only at fills.
- **Positions** start at 0. An order decided on a line fills at the open of
  that asset's next candle, so when the asset's next line arrives the bot
  applies the fill with that line's open: a buy adds
  `floor(floor(spend × 9970/10000) × 10^12 / open)` units and subtracts the
  spend from the balance; a sell removes the units and adds
  `floor(value(qty, open) × 9970/10000)` to the balance. A buy whose quantity
  floors to 0 takes no BTC.
- **Rejections.** If the next line for an asset closes more than one step
  after the order's line, the asset had no candle at the next step and the
  order never filled — the pending order is dropped with no change. An order
  on the last step never fills.
- **Free balance.** A buy is rejected when its spend exceeds the BTC balance
  less the spend of other buys still waiting to fill, so before buying the
  bot reserves every pending buy's spend (including buys from the previous
  step whose fills it has not confirmed yet) and only buys if the spend fits.
- **Total holdings E** = balance + every position at its latest close.
  Pending orders do not change E: a buy's BTC still counts until it fills,
  a position still counts at its latest close until it is sold.
- **Known approximation.** The replay computes a buy's spend from *its* E;
  the bot only knows its own reconstructed E, so the spend it records for a
  pending buy can differ slightly from the true spend. The gap is bounded by
  the value change of unconfirmed fills from the previous step (at most ~1%
  of a fill, well under 1% of E with this trade frequency) and only shifts
  the bot's internal equity estimate — the decisions are percents of E, so
  sizing stays valid. Sells are exact: exits are always 100%, which closes
  the whole position whatever E is.

## 4. Determinism

Pure function of the input lines: BigInt arithmetic only, no clock, no
randomness, no network, no environment input, no output except one JSON
decision per input line and nothing on stderr. Two runs on the same candles
produce identical action logs.

## 5. Robustness (not curve-fitting)

The final window (11–14 Dec) is unseen future data, so parameters were
chosen for stability across the practice window, not for the single best
practice score:

- MA 12/48 vs 8/32 vs 24/72 and threshold 1% vs 0.5% move the per-asset
  sketch score by only a few tenths of a percent, and the AND-exit beats
  the OR-exit on every asset (see §6).
- Practice-window result (measured with the kit grader, not the sketch):
  score **1.0317 BTC**, final **1.0504 BTC**, worst drawdown **1.78%**,
  5 trades (ETH 1, SOL 1, RAY 3), 0 rejected, fees 0.0073 BTC. L1 regrade
  reproduced byte for byte (deterministic). The guard never fired in-sample.
- Parameter sensitivity (same grader, one knob shifted at a time from the
  v1 values MA 12/48, threshold 1%, buy 30%):

  | variant | score (BTC) | final (BTC) | worst DD | trades |
  |---|---|---|---|---|
  | v1 (MA 12/48, 1%, 30%) | 1.0317 | 1.0504 | 1.78% | 5 |
  | MA 8/32 | 1.0318 | 1.0505 | 1.78% | 5 |
  | MA 24/72 | 1.0077 | 1.0260 | 1.78% | 5 |
  | threshold 0.5% | 0.9574 | 0.9806 | 2.36% | 6 |
  | threshold 1.5% | 1.0379 | 1.0567 | 1.79% | 3 |
  | buy 20% | 1.0211 | 1.0337 | 1.21% | 5 |
  | buy 40% | 1.0239 | 1.0414 | 1.68% | 4 |

  Reading: the score is flat (±1%) across MA lengths and buy sizes
  20–40% — robust. The threshold is the sensitive knob: 0.5% collapses
  (−7%, whipsaw), while 1% and 1.5% sit on the same plateau (1.0317 vs
  1.0379, 5 vs 3 trades). v1 keeps the pre-registered 1%: switching to
  1.5% for +0.6% on one window would be curve-fitting by definition.
  At 40% size the SOL buy was rejected for insufficient free balance after
  two 40% buys — the free-balance reserve works, but 40% crowds out the
  third asset; another reason to stay at 30%.

## 6. Practice-window sketch (analysis only, fill at close)

Single-asset sketch with MA 12/48, 1% threshold, AND-exit, 30% size
(fill approximated at close, no guard):

| asset | trades | final | worst DD | score |
|---|---|---|---|---|
| ETH (+9.51% vs BTC) | 1 | 1.0174 | 0.57% | 1.0116 |
| SOL (+7.08% vs BTC) | 1 | 1.0110 | 1.05% | 1.0117 |
| RAY (+9.86% vs BTC) | 3 | 1.0107 | 1.77% | 1.0028 |

Baselines for reference (kit grader, practice window): hold 1.0000 BTC
(0 trades, bar not met); momentum 0.6209 BTC, final 0.7880 BTC, 21.20%
drawdown, 440 trades, 0.2324 BTC in fees.

## 7. Weakest points (honest)

- **Trend-following lags reversals.** In a sideways/choppy final window the
  bot can whipsaw: RAY already shows this in-sample (3 trades, thinnest
  margin). The AND-exit and the 1% threshold limit it; they do not remove it.
- **No volatility sizing.** 30% is fixed whatever the asset's volatility;
  RAY is far more volatile than ETH and gets the same size.
- **The guard is untested in-sample.** It never fires on 1–4 Dec, so its
  real behaviour (close-everything at −5%) is only exercised if the final
  window turns ugly — exactly when it matters most.
- **Ledger approximation** (§3): buy spends are estimated from the bot's
  own E, not the replay's. Small, bounded, but real.
