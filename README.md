# btc-race-24h-1800

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/Totoiswanto23/btc-race-24h-20261201-1800/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/Totoiswanto23/btc-race-24h-20261201-1800/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

A long-only cbBTC breakout bot for the make.fun "Race a BTC trading bot
live for 24 hours" bounty — bars-replay/v1 harness (Node 22, TypeScript,
stdlib only, no network, no wall clock, deterministic).

## Strategy

- **Breakout:** buy a $300 slice when the close prints a new 45-bar high
  (above the max close of the previous 45 bars), at most 3 slices ($900
  max exposure). Each new-high bar can add another slice, so the bot
  pyramids into a running leg instead of chasing one entry.
- **Exits:** each slice exits on its own, take profit +400 bps or
  stop-loss −100 bps from its fill price. The wide target lets a leg pay;
  the stop caps a whipsaw at roughly a dollar per slice.
- **Why not a dip scalper:** the dev window trends up (+287 bps) in legs
  but its 1-minute noise is only ~7 bps stdev against a ~26 bps
  full-size round trip, so scalping the noise loses; riding the legs wins.
- **Pace insurance:** if no slice has ever opened by bar 720, the bot buys one slice at market so the entry clears the race's min_trades = 1 guardrail even in a flat window (never fires on the dev window, where it already trades 9 times).
- **Costs:** every fill pays 4 bps fee + 2 bps slippage + ~1.6 bps impact
  at $300 size on ~$700k depth, so a round trip is ~15 bps — far below
  the +400 bps target.

## How the parameters were picked

Grid-searched on the published dev window (1 Dec 18:00 UTC – 2 Dec
18:00 UTC, 1,440 bars) with a backtester replicating the harness fill
math exactly (fee, slippage, constant-product impact, 1-bar latency),
then confirmed with the kit's `grade-local`:

| lookback | slice | TP | SL | net PnL | trades | max DD |
| --- | --- | --- | --- | --- | --- | --- |
| 45 | $300 | +400 | −100 | **+$32.98** | 9 | 1.69% |
| 60 | $300 | +400 | −100 | +$32.57 | 9 | 1.69% |
| 45 | $300 | +400 | −60 | +$31.21 | 11 | 1.69% |
| 45 | $300 | +275 | −60 | +$27.89 | 9 | 1.71% |
| 90 | $300 | +325 | −100 | +$25.98 | 9 | 1.70% |

Every breakout variant in the grid was profitable ($15–$33, max DD
≤2.1%), and the winner sits on a flat plateau (lookback 30–60, TP
350–400, SL 80–150 all land at $29–$33) rather than a spike. Two other
families were tried on the same window for comparison: an EMA-cross
momentum family lost money (−$7 to −$20, 54–94 trades — fees eat it)
and an RSI/Bollinger mean-reversion family made less (+$9 to +$22).

## Grade (dev window, local)

- Net PnL: **+$32.98** (grade-local, see below)
- Trades: 9, rejected orders: 0, max drawdown: 1.69%
- Two runs produce byte-identical action logs (deterministic).

## Run it

```sh
node cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```
