# BTC 24h Race Bot — Slow Trend Rider with a Chop Gate

[![make.fun](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/doms99999/btc-race-24h-20261201/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/doms99999/btc-race-24h-20261201/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800)

A bot that trades cbBTC minute by minute for the 24-hour live race: it rides slow trends
at full size and refuses to trade chop, so its fees stay near zero while its exposure
sits in the moves that actually pay.

## Strategy

- **Trend state with hysteresis.** Long while EMA(40) is more than 0.2% above EMA(160);
  flat once it falls 0.2% below. The dead band is the whole edge: on 1-minute bars a
  plain crossover whipsaws (the house ema-cross baseline loses 107 USDC on this dev
  window), while the band keeps the bot in one position through the noise.
- **Chop gate.** A position opens only when the 120-bar efficiency ratio (net move over
  summed absolute moves) exceeds 0.15, so directionless sideways bars never trigger an
  entry.
- **Exits that cap a bad ride.** A 1% trailing exit from the highest close since entry
  and a 0.8% stop under the entry close sit under the trend exit.
- **Full size.** The race ranks by net PnL with a 25% drawdown bar; this strategy's
  worst simulated 24h drawdown is ~2.5%, so fractional sizing would only dilute the
  trend capture the ranking rewards.

## Dev-window results (official local grade)

| Metric | This bot | buy-and-hold | momentum | ema-cross |
| --- | ---: | ---: | ---: | ---: |
| Net PnL (USDC) | **+31.69** | +25.26 | +29.67 | −107.37 |
| Max drawdown | 1.22% | 1.94% | 1.94% | 11.43% |
| Fees (USDC) | 0.81 | 0.81 | 0.81 | 27.49 |
| PnL at 2× fees | +30.87 | +24.44 | +28.84 | −131.87 |

## Robustness (lab backtests, same fill model as the harness)

- **39 rolling 24h windows** over the four published cbBTC dev windows merged into one
  timeline: median +17.68 USDC, mean +22.29, 39/39 positive, worst window +8.22, no
  drawdown-bar failures.
- **Split-half dev:** first 12h +26.85, second 12h −3.62 (the choppier half; the bot
  mostly sat out).
- **Mirrored path** (the same bars inverted into a downtrend): median −13.26, mean
  −11.95 — long-only, so a falling race window loses, but roughly half of buy-and-hold's
  mirrored loss, with drawdown far under the 25% bar.
- **Block-shuffled chop** (20 paths): median +8.91, 16/20 positive.

## Honest caveats

The rolling windows all come from one ~2.6-day uptrend regime, so the window statistics
flatter any long trend strategy; the mirrored and shuffled paths are the counterweight,
and they are why the efficiency gate and the stop exist. In a hard falling race window
this bot will finish negative — every long-only bot will — but it should finish above
the whipsawing and buy-and-hold entries, which is where the paid places are decided.

## How a bar is decided

Each batch updates EMA(40), EMA(160) and the 120-bar efficiency ratio from the bar's
close (warm-up bars included, so the indicators are already seeded when trading opens).
While flat, the bot buys with its whole cash balance — capped by the harness weight
limit — only when the fast EMA is over 0.2% above the slow EMA **and** the efficiency
ratio clears 0.15. While long, it tracks the highest close since entry and sells the
whole position on the first of: close 0.8% under the entry close, close 1% under that
peak, or the fast EMA falling 0.2% under the slow EMA. Orders are decided on a bar's
close and fill at the next open, exactly as the replay prices them; the 300 bps
slippage cap only refuses fills in a one-minute air pocket, which the strategy then
simply re-decides on the next bar.

## Layout

- `main.ts` — the strategy (Node 22, standard library only, deterministic).
- `vendor/makefun-bars.ts` — the bars-replay/v1 shim from the competition kit.
