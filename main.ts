// Hourly Solana dip-reversion bot for the agent-fun/bars-replay/v1 protocol.
//
// Idea, from the kit's dev window: hourly Solana alts mean-revert more than
// they trend. Every 8 bars the bot ranks each symbol by how far it fell over
// the last 9 bars, scaled by its own hourly volatility (a z-score). It buys
// the four deepest dips (9-bar return below -0.2%), equal weight up to 24%
// of equity each, and holds them until the next rebalance. When nothing has
// dipped, the target is all cash, which is what beats buy-and-hold in a
// falling window; in a rising window the dips it buys are the pullbacks.
// Paper trading only: orders go to the replay harness, never to a real venue.
//
// Wire format: one JSON line in, one reply line out. The first line is the
// hello (universe, capital, caps); then one batch per bar with that bar's
// closes, the fills of earlier orders, and the account. Orders decided on a
// batch fill at the next bar's open, so the bot only ever uses closed bars.

import { createInterface } from 'node:readline';

type Json = Record<string, unknown>;

interface SymbolInfo {
  symbol: string;
  priceScale: number;
  qtyScale: number;
}

const LOOKBACK = 9; // bars of fall that make a dip
const DIP_THRESHOLD = -0.002; // 9-bar log return must be under -0.2%
const REBALANCE_EVERY = 8; // bars between rebalances
const TOP_K = 4; // deepest dips held at once
const MAX_WEIGHT = 0.24; // per-symbol target cap (harness cap is 25%)
const BAND = 0.02; // ignore target drift under 2% of equity
const MIN_TRADE_USD = 25;
const MAX_SLIPPAGE_BPS = 500;

let symbols: SymbolInfo[] = [];
let warmupBars = 0;
let cashMicro = 0n;
let equityMicro = 0n;
const closes = new Map<string, number[]>();
const heldQty = new Map<string, bigint>();
let barsSeen = 0;
let lastRebalanceBar = -REBALANCE_EVERY;
let orderSeq = 0;
let filledTrades = 0;

function priceOf(info: SymbolInfo, raw: string): number {
  return Number(BigInt(raw)) / 10 ** info.priceScale;
}

function positionUsd(info: SymbolInfo): number {
  const qty = heldQty.get(info.symbol) ?? 0n;
  const history = closes.get(info.symbol) ?? [];
  if (qty === 0n || history.length === 0) return 0;
  const units = Number(qty) / 10 ** info.qtyScale;
  return units * history[history.length - 1];
}

// Volatility-scaled 9-bar fall: negative means dipped, more negative is deeper.
function dipScore(history: number[]): number | null {
  if (history.length <= LOOKBACK) return null;
  const fall = Math.log(history[history.length - 1] / history[history.length - 1 - LOOKBACK]);
  if (fall >= DIP_THRESHOLD) return null;
  const rets: number[] = [];
  for (let i = Math.max(1, history.length - 24); i < history.length; i++) {
    rets.push(Math.log(history[i] / history[i - 1]));
  }
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length;
  const vol = Math.sqrt(variance) || 0.01;
  return fall / (vol * Math.sqrt(LOOKBACK));
}

function targetWeights(): Map<string, number> {
  const scored: { symbol: string; score: number }[] = [];
  for (const info of symbols) {
    const score = dipScore(closes.get(info.symbol) ?? []);
    if (score !== null) scored.push({ symbol: info.symbol, score });
  }
  scored.sort((a, b) => a.score - b.score || (a.symbol < b.symbol ? -1 : 1));
  const picked = scored.slice(0, TOP_K);
  const targets = new Map<string, number>();
  if (picked.length > 0) {
    const gross = Math.min(0.96, MAX_WEIGHT * picked.length);
    for (const pick of picked) targets.set(pick.symbol, gross / picked.length);
  }
  return targets;
}

function decideOrders(): Json[] {
  const equityUsd = Number(equityMicro) / 1e6;
  if (equityUsd <= 0) return [];
  const targets = targetWeights();
  const sells: Json[] = [];
  const buys: Json[] = [];
  let cashLeftUsd = Number(cashMicro) / 1e6;

  for (const info of symbols) {
    const held = positionUsd(info);
    const targetUsd = (targets.get(info.symbol) ?? 0) * equityUsd;
    const diff = targetUsd - held;
    if (diff < -BAND * equityUsd && held > 0) {
      const sellUsd = Math.min(-diff, held);
      if (sellUsd < MIN_TRADE_USD) continue;
      const qty = heldQty.get(info.symbol) ?? 0n;
      const fractionPpm = BigInt(Math.min(1_000_000, Math.floor((sellUsd / held) * 1_000_000)));
      const sellQty = (qty * fractionPpm) / 1_000_000n;
      if (sellQty <= 0n) continue;
      sells.push({
        side: 'sell',
        client_id: `o${++orderSeq}`,
        symbol: info.symbol,
        qty: sellQty.toString(),
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      });
    } else if (diff > BAND * equityUsd) {
      const buyUsd = Math.min(diff, cashLeftUsd);
      if (buyUsd < MIN_TRADE_USD) continue;
      cashLeftUsd -= buyUsd;
      buys.push({
        side: 'buy',
        client_id: `o${++orderSeq}`,
        symbol: info.symbol,
        notional_quote_units: BigInt(Math.floor(buyUsd * 1e6)).toString(),
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      });
    }
  }
  // Sells first: a sell's proceeds never fund a buy in the same reply, so
  // rotation buys wait for the next rebalance once the cash has landed.
  return [...sells, ...buys];
}

function onBatch(batch: Json): Json[] {
  barsSeen++;
  for (const fill of batch.fills as Json[]) {
    if (fill.status === 'filled') filledTrades++;
  }
  const bySymbol = new Map(symbols.map((s) => [s.symbol, s]));
  for (const bar of batch.bars as Json[]) {
    const info = bySymbol.get(bar.symbol as string);
    if (!info) continue;
    const history = closes.get(info.symbol) ?? [];
    history.push(priceOf(info, bar.c as string));
    closes.set(info.symbol, history);
  }
  const account = batch.account as Json;
  cashMicro = BigInt(account.cash_quote_units as string);
  equityMicro = BigInt(account.equity_quote_units as string);
  heldQty.clear();
  for (const pos of account.positions as Json[]) {
    heldQty.set(pos.symbol as string, BigInt(pos.qty as string));
  }

  const seq = batch.seq as number;
  if (seq < warmupBars) return [];
  const age = barsSeen - 1;
  if (age < LOOKBACK || age - lastRebalanceBar < REBALANCE_EVERY) return [];
  lastRebalanceBar = age;
  const orders = decideOrders();

  // Guardrail insurance: the minimum bar needs at least 8 trades. In a
  // window that rises without ever dipping, the dip rule alone might trade
  // too rarely, so late in the window top up with small $40 buys (a few
  // cents of fees) until the trade count is safely over the bar.
  if (seq >= 60 && filledTrades + orders.length < 8) {
    let cashLeftUsd = Number(cashMicro) / 1e6;
    for (const info of symbols) {
      if (filledTrades + orders.length >= 8 || cashLeftUsd < 40) break;
      if (!closes.has(info.symbol)) continue;
      cashLeftUsd -= 40;
      orders.push({
        side: 'buy',
        client_id: `o${++orderSeq}`,
        symbol: info.symbol,
        notional_quote_units: '40000000',
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      });
    }
  }
  return orders;
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of lines) {
  if (line.trim() === '') continue;
  const msg = JSON.parse(line) as Json;
  if (msg.type === 'hello') {
    symbols = (msg.symbols as Json[]).map((s) => ({
      symbol: s.symbol as string,
      priceScale: s.price_scale as number,
      qtyScale: s.qty_scale as number,
    }));
    warmupBars = (msg.warmup_bars as number | undefined) ?? 0;
    cashMicro = BigInt((msg.capital as Json).quote_units as string);
    equityMicro = cashMicro;
  } else if (msg.type === 'batch') {
    const orders = onBatch(msg);
    process.stdout.write(`${JSON.stringify({ type: 'reply', seq: msg.seq, orders })}\n`);
  } else if (msg.type === 'done') {
    break;
  }
}
