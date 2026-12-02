// btc-race-24h-1800: long-only cbBTC breakout trend-rider for make.fun
// "Race a BTC trading bot live for 24 hours" (agent-fun/bars-replay/v1).
//
// Strategy, picked by a grid search on the published dev window
// (1 Dec 18:00 UTC - 2 Dec 18:00 UTC, 1440 one-minute bars):
//   - Buy one $300 slice when the close prints a new 45-bar high, i.e.
//     above the max close of the previous 45 bars. At most 3 slices
//     ($900 max exposure), so the bot pyramids into a running leg.
//   - Each slice exits on its own: take profit +400 bps or stop-loss
//     -100 bps from its own fill price, judged on each bar's close.
//   - No order on a warm-up batch, and none on the last batch (its
//     orders would be rejected after_end).
//   - Pace insurance: if no slice has ever opened by bar 720, buy one
//     slice at market so the entry clears min_trades = 1 even in a flat
//     window (see PACE_INSURANCE_BAR).
//
// Why this shape: the dev window trends up (+287 bps) in legs, with
// 1-minute noise of only ~7 bps stdev against a ~26 bps full-size round
// trip, so scalping the noise loses and riding the legs wins. A grid
// over lookback {45,60,90,120} x slice {200,300} x TP {275,325,400} x
// SL {60,100} put every breakout variant in profit ($15-$33); the
// winner (45 / $300 / +400 / -100) made +$32.98 on the dev window with
// 9 trades and 1.69% max drawdown, on a flat plateau (L 30-60, TP
// 350-400, SL 80-150 all land at $29-$33), not a spike. An EMA-cross
// family lost money on the same window (-$7 to -$20, 54-94 trades:
// fees eat it) and an RSI/Bollinger mean-reversion family made less
// (+$9 to +$22), so the breakout rider is the entry.
//
// Deterministic: no clock, no environment, no randomness; every decision
// is a pure function of the bars seen so far. Costs per fill are 4 bps
// fee + 2 bps slippage + ~1.6 bps impact at $300 on ~$700k depth.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
// The window is 1,440 one-minute bars (RULES.txt, Windows).
const WINDOW_BARS = 1440;
// Buy when the close beats the max close of the previous LOOKBACK bars.
const LOOKBACK = 45;
// One slice, in micro-USDC ($300 = 300_000_000).
const SLICE_USDC = 300_000_000n;
const MAX_SLICES = 3;
// Pace insurance: if no slice has ever opened by this bar, buy one slice
// anyway so the entry clears the race's min_trades = 1 guardrail even in
// a flat window. On the dev window the bot already trades 9 times, so
// this never fires there; in a flat live window it risks one slice
// (~$3-4 worst case) to keep the entry eligible.
const PACE_INSURANCE_BAR = 720;
// Per-slice exits, in bps from the slice's own fill price.
const TAKE_PROFIT_BPS = 400n;
const STOP_LOSS_BPS = 100n;
// A fill 5% away from the latest close is a broken market, not a trade.
const MAX_SLIPPAGE_BPS = 500;

interface Slice {
  id: number;
  qty: bigint;
  entry: bigint;
}

const closes: bigint[] = [];
const slices: Slice[] = [];
let nextSliceId = 1;
let nextBuyNo = 1;
// Sell attempts per slice, so a re-sent sell never reuses a client id.
const sellAttempts = new Map<number, number>();

function batchHasBar(batch: Batch): boolean {
  for (const bar of batch.bars) {
    if (bar.symbol === SYMBOL) return true;
  }
  return false;
}

function onBatch(state: BarsState, batch: Batch): OrderInput[] {
  // Fold in the fills of the orders decided on the previous batch.
  for (const fill of batch.fills) {
    if (fill.status !== 'filled' || fill.symbol !== SYMBOL) continue;
    if (fill.side === 'buy' && fill.client_id.startsWith('b')) {
      slices.push({ id: nextSliceId++, qty: BigInt(fill.qty), entry: BigInt(fill.price) });
    } else if (fill.side === 'sell' && fill.client_id.startsWith('s')) {
      const idText = fill.client_id.slice(1).split('x')[0] ?? '';
      const id = Number(idText);
      const at = slices.findIndex((s) => s.id === id);
      if (at >= 0) slices.splice(at, 1);
    }
  }

  // No bar for the symbol this minute: nothing to decide on.
  if (!batchHasBar(batch)) return [];
  const close = state.close(SYMBOL);
  if (close === null) return [];
  closes.push(close);

  // Warm-up batches reject every order; the last batch does too.
  if (state.warmingUp) return [];
  if (state.seq >= state.warmupBars + (WINDOW_BARS - 1)) return [];

  const orders: OrderInput[] = [];

  // Exits first: each open slice leaves at its own TP or SL.
  for (const slice of slices) {
    const up = (slice.entry * (10_000n + TAKE_PROFIT_BPS)) / 10_000n;
    const down = (slice.entry * (10_000n - STOP_LOSS_BPS)) / 10_000n;
    if (close >= up || close <= down) {
      const attempt = (sellAttempts.get(slice.id) ?? 0) + 1;
      sellAttempts.set(slice.id, attempt);
      orders.push({
        side: 'sell',
        symbol: SYMBOL,
        qty: slice.qty,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
        client_id: `s${slice.id}x${attempt}`,
      });
    }
  }

  // Entry: a new 45-bar high, room for another slice, cash for a full one.
  // Pace insurance: once past the halfway bar with no slice ever opened
  // (nextSliceId still 1 means no buy has ever filled), take one slice
  // at market so the entry clears min_trades = 1.
  const paceInsurance =
    nextSliceId === 1 && closes.length >= PACE_INSURANCE_BAR;
  if (closes.length > LOOKBACK && slices.length < MAX_SLICES) {
    let prevMax = 0n;
    for (let k = closes.length - 1 - LOOKBACK; k < closes.length - 1; k++) {
      if (closes[k]! > prevMax) prevMax = closes[k]!;
    }
    if (
      (close > prevMax || paceInsurance) &&
      state.cash >= SLICE_USDC &&
      state.weightRoom(SYMBOL) >= SLICE_USDC
    ) {
      orders.push({
        side: 'buy',
        symbol: SYMBOL,
        notional_quote_units: SLICE_USDC,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
        client_id: `b${nextBuyNo++}`,
      });
    }
  }

  return orders;
}

await runBars({ onBatch });
