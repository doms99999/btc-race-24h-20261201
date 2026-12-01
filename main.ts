// BTC 24h race bot — slow trend rider with a chop gate.
//
// Design (from the lab search over the four published cbBTC dev windows merged into one
// timeline, 39 rolling 24h windows, plus mirrored and block-shuffled stress paths):
// 1-minute cbBTC bars are mostly noise; a fast EMA cross (the house ema-cross baseline)
// whipsaws itself to -107 USDC on this dev window, paying 27 USDC of fees. What survives
// the 26 bps full-size round-trip cost is a slow trend state with hysteresis: long only
// while EMA(40) sits more than 0.2% above EMA(160), flat once it falls 0.2% below. Two
// guards keep the bot out of the trades that lose money in the stress paths: an
// efficiency-ratio gate (net 120-bar move over summed 120-bar moves must exceed 0.15, so
// directionless chop never opens a position) and exits that cap a bad ride — a 1% trail
// from the highest close since entry and a 0.8% stop under the entry close. Position size
// is the whole account: the race ranks by net PnL, the drawdown bar is 25%, and this
// strategy's worst simulated 24h drawdown is ~2.5%, so fractional sizing would only
// dilute the trend capture the ranking rewards.
//
// Determinism: indicators run on float64 + - * / only, seeded from the first close seen
// (warm-up bars included), so the same bars always produce the same orders.

import { runBars, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const FAST = 40;
const SLOW = 160;
const BAND = 0.002; // hysteresis: enter above +0.2%, exit below -0.2% of the slow EMA
const ER_BARS = 120;
const ER_MIN = 0.15;
const TRAIL = 0.01; // exit 1% under the highest close since entry
const STOP = 0.008; // exit 0.8% under the entry close
const MAX_SLIPPAGE_BPS = 300;

interface Series {
  closes: number[];
  emaFast: number;
  emaSlow: number;
  entryClose: number;
  peakClose: number;
}

const series = new Map<string, Series>();

function step(symbol: string, close: number): Series {
  let s = series.get(symbol);
  if (s === undefined) {
    s = { closes: [], emaFast: close, emaSlow: close, entryClose: 0, peakClose: 0 };
    series.set(symbol, s);
  }
  s.closes.push(close);
  if (s.closes.length > 1) {
    s.emaFast += (2 / (FAST + 1)) * (close - s.emaFast);
    s.emaSlow += (2 / (SLOW + 1)) * (close - s.emaSlow);
  }
  return s;
}

/** Efficiency ratio over the last ER_BARS closes: net move / summed absolute moves. */
function efficiency(s: Series): number {
  const n = s.closes.length;
  if (n <= ER_BARS) return 0;
  const net = Math.abs(s.closes[n - 1]! - s.closes[n - 1 - ER_BARS]!);
  let tot = 0;
  for (let k = n - ER_BARS; k < n; k++) tot += Math.abs(s.closes[k]! - s.closes[k - 1]!);
  return tot > 0 ? net / tot : 0;
}

await runBars({
  onBatch(state: BarsState, batch) {
    const fresh = new Set<string>();
    for (const bar of batch.bars) {
      const sym = state.symbols.get(bar.symbol);
      if (sym === undefined) continue;
      step(bar.symbol, Number(bar.c) / 10 ** sym.price_scale);
      fresh.add(bar.symbol);
    }
    if (state.warmingUp) return [];

    const orders: (BuyInput | SellInput)[] = [];
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
    let cash = state.cash;

    for (const { symbol } of state.hello.symbols) {
      if (!fresh.has(symbol)) continue;
      const s = series.get(symbol)!;
      const close = s.closes[s.closes.length - 1]!;
      const held = state.positions.get(symbol);

      if (held !== undefined && held.qty > 0n) {
        if (close > s.peakClose) s.peakClose = close;
        const stopped = s.entryClose > 0 && close < s.entryClose * (1 - STOP);
        const trailed = s.peakClose > 0 && close < s.peakClose * (1 - TRAIL);
        const trendOff = s.emaFast < s.emaSlow * (1 - BAND);
        if (stopped || trailed || trendOff) {
          orders.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
          s.entryClose = 0;
          s.peakClose = 0;
        }
        continue;
      }

      const trendOn = s.emaFast > s.emaSlow * (1 + BAND);
      if (trendOn && efficiency(s) > ER_MIN) {
        const room = state.weightRoom(symbol);
        const spend = cash < room ? cash : room;
        if (spend >= minNotional && spend > 0n) {
          orders.push({ side: 'buy', symbol, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS });
          cash -= spend;
          s.entryClose = close;
          s.peakClose = 0;
        }
      }
    }
    return orders.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
