// BTC Ledger v1 — momentum trend-following with a drawdown guard.
//
// Strategy (see STRATEGY.md): per asset, buy 30% of total holdings when the
// 12-period (3h) moving average of closes is >1% above the 48-period (12h)
// moving average AND the 12-period momentum is >+1%; sell the whole position
// when both are < -1%. New buys are blocked while the bot's own equity is
// >2% below its peak, and every position is closed if the drawdown passes 5%.
// No new buys in the final 12 steps: too little time to earn back the fee.
//
// The bot gets no balance feed, so it rebuilds its ledger from its own
// decisions plus the opens and closes it observes (STRATEGY.md section 2).
// All arithmetic on prices and money is BigInt; there is no clock, no
// randomness, no network and no environment input, so the answers are a pure
// function of the lines read and two runs agree byte for byte.
//
// The protocol (agent-fun/btc-ledger/v1), one JSON object per line each way:
//   - In: {"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//     Prices are decimal integer strings in pBTC (10^-12 BTC) per whole unit.
//     One line per asset per 15-minute step, in the order ETH, SOL, RAY.
//   - Out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
//     N a whole number 20 to 100. Anything else counts as a hold.
//   - Read lines until end of input, then exit. Lines are split on "\n" alone;
//     every line read is answered, an empty one or one it cannot read with a hold.

const STEP_MS = 15 * 60_000;
const SCALE = 1_000_000_000_000n; // 1e12: pBTC per BTC, and 1e-12 units per asset unit
const START_PBTC = 1_000_000_000_000n;
const FEE_NUM = 9970n; // a 0.3% fee leaves 9970/10000 of the traded value
const FEE_DEN = 10000n;

const FAST = 12; // fast moving average, in candles (3h)
const SLOW = 48; // slow moving average, in candles (12h)
const MOM = 12; // momentum lookback, in candles (3h)
const THR_BPS = 100; // signal threshold: 1%
const BUY_PCT = 30; // buy size, percent of total holdings
const SELL_PCT = 100; // exits always close the whole position
const BLOCK_BPS = 200; // block new buys past a 2% equity drawdown
const EXIT_BPS = 500; // close every position past a 5% equity drawdown
const RESUME_BPS = 100; // resume buying once back within 1% of the peak
const LAST_BUY_STEP = 276; // no new buys in the final 12 of 288 steps
const ASSETS = ["ETH", "SOL", "RAY"] as const;
const HOLD = { action: "hold" } as const;

interface Pending {
  side: "buy" | "sell";
  spend: bigint; // buy: pBTC the replay spends (estimated from the bot's own equity)
  qty: bigint; // sell: asset units to sell (the whole position for a 100% sell)
  t: number; // the close time of the line the order was decided on
}

interface AssetState {
  closes: bigint[];
  qty: bigint; // position, in 1e-12 units of the asset
  lastClose: bigint; // 0n until the first line for this asset
  pending: Pending | null;
}

const assets = new Map<string, AssetState>();
let btc = START_PBTC; // BTC balance after all fills the bot has confirmed
let peak = START_PBTC; // highest equity the bot has seen
let stepIndex = -1; // 0 on the first step, one higher per new close time
let lastT = -1;
let riskOff = false; // true while the drawdown guard has closed everything

/** Total holdings E: BTC balance plus every position at its latest close. */
function equity(): bigint {
  return btc + positionValue();
}

/** The BTC value of every open position at its latest close. */
function positionValue(): bigint {
  let v = 0n;
  for (const a of assets.values()) {
    if (a.qty > 0n && a.lastClose > 0n) v += (a.qty * a.lastClose) / SCALE;
  }
  return v;
}

/**
 * Apply the order decided on this asset's previous line, if it filled. An
 * order fills at the open of the asset's next candle, so it filled exactly
 * when this line closes one step after the order's line; a later line means
 * the asset had no candle at the next step and the order was rejected.
 * A buy whose quantity floors to 0 is rejected at the fill and takes no BTC.
 */
function applyPending(a: AssetState, t: number, open: bigint): void {
  const p = a.pending;
  a.pending = null;
  if (p === null) return;
  if (t !== p.t + STEP_MS) return; // rejected: no fill
  if (p.side === "buy") {
    const net = (p.spend * FEE_NUM) / FEE_DEN;
    const q = (net * SCALE) / open;
    if (q > 0n) {
      a.qty += q;
      btc -= p.spend;
    }
  } else {
    const sellQty = p.qty > a.qty ? a.qty : p.qty;
    if (sellQty > 0n) {
      const proceeds = (((sellQty * open) / SCALE) * FEE_NUM) / FEE_DEN;
      a.qty -= sellQty;
      btc += proceeds;
    }
  }
}

function average(xs: bigint[], n: number): bigint {
  let s = 0n;
  for (let i = xs.length - n; i < xs.length; i++) s += xs[i];
  return s / BigInt(n);
}

/**
 * The decision for one candle line. A line it cannot read (never sent by the
 * replay: not JSON, an unknown asset, a bad timestamp or a price that is not
 * a U64 decimal of at most 20 digits) is answered hold, so the bot stays in
 * lockstep whatever comes.
 */
function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== "object") return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== "string" ||
    !(ASSETS as readonly string[]).includes(asset) ||
    !Number.isSafeInteger(t) ||
    typeof open !== "string" ||
    typeof close !== "string" ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  let st = assets.get(asset);
  if (st === undefined) {
    st = { closes: [], qty: 0n, lastClose: 0n, pending: null };
    assets.set(asset, st);
  }
  const o = BigInt(open);
  const k = BigInt(close);
  applyPending(st, t as number, o);
  st.closes.push(k);
  st.lastClose = k;
  if (t !== lastT) {
    stepIndex++;
    lastT = t as number;
  }

  // Equity, peak and drawdown from the bot's own ledger (per line; the peak
  // it keeps is therefore never below the replay's step-close peak, so the
  // guard below fires a touch early, never late).
  const e = equity();
  if (e > peak) peak = e;
  const ddBps = e >= peak ? 0 : Number(((peak - e) * 10000n) / peak);
  if (ddBps > EXIT_BPS) riskOff = true;
  else if (ddBps < RESUME_BPS) riskOff = false;
  // Once everything is closed, the loss is realized and equity can no longer
  // recover while the bot holds only BTC — so a latched riskOff would sit out
  // the rest of the window. Re-arm the guard from the new level instead:
  // the peak the guard watches resets to current equity, and buying resumes
  // on the next confirmed signal. (The replay's own peak never resets; this
  // is only the bot's internal guard level, protecting against further
  // drawdown from the post-exit level.)
  if (riskOff && positionValue() === 0n) {
    peak = e;
    riskOff = false;
  }

  const closes = st.closes;
  if (closes.length < SLOW) return HOLD;
  const fast = average(closes, FAST);
  const slow = average(closes, SLOW);
  const ago = closes[closes.length - 1 - MOM];
  const crossUp = fast * 10000n > slow * (10000n + BigInt(THR_BPS));
  const crossDown = fast * 10000n < slow * (10000n - BigInt(THR_BPS));
  const momUp = k * 10000n > ago * (10000n + BigInt(THR_BPS));
  const momDown = k * 10000n < ago * (10000n - BigInt(THR_BPS));

  if (st.qty > 0n) {
    // Holding: exit on a confirmed downtrend (both signals), or at once
    // while the drawdown guard has closed everything.
    if (riskOff || (crossDown && momDown)) {
      st.pending = { side: "sell", spend: 0n, qty: st.qty, t: t as number };
      return { action: "sell", pct: SELL_PCT };
    }
    return HOLD;
  }

  // Not holding: only enter on a confirmed uptrend (both signals), while the
  // guard allows it and early enough for the trade to earn back its fee.
  if (riskOff || ddBps > BLOCK_BPS) return HOLD;
  if (stepIndex >= LAST_BUY_STEP) return HOLD;
  if (crossUp && momUp) {
    // A buy is rejected when its spend is more than the BTC balance less the
    // spend of other buys still waiting to fill, so reserve those first.
    let reserved = 0n;
    for (const a of assets.values()) {
      if (a.pending !== null && a.pending.side === "buy") reserved += a.pending.spend;
    }
    const spend = (e * BigInt(BUY_PCT)) / 100n;
    if (spend <= 0n) return HOLD;
    if (spend > btc - reserved) return HOLD;
    st.pending = { side: "buy", spend, qty: 0n, t: t as number };
    return { action: "buy", pct: BUY_PCT };
  }
  return HOLD;
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays
 * inside its line (the replay never sends one), an empty line is a line, and
 * a last line with no newline is yielded too. Each is answered before the
 * next is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString("utf8");
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString("utf8");
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per
  // line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once("drain", resolve));
  }
}
