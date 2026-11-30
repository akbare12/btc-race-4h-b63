import { runBars } from './vendor/makefun-bars.ts';
// Apex-Ultra V8 V59 — BTC scalp race bot, 1m bars, CBBTC. L1 anti-chop, L2 trend+pure-LP, L3 scale-in $300/bar, L4 stop 74 / trailing 110 from peak (arms >=30bps) + trim $214 on gain >= $300 then re-buy $211, L5 quota engine: micro-probe $208.50 with 12-bar cooldown + stale-exit (entryBar<220 && held>=60 bars) staged $100/bar. All money math BigInt-vs-BigInt (suffix n).
const MIC = 1000000n;
let SYM = 'CBBTC', qs = 6, ps = 5, qts = 8;
const cl = [], hi = [], lo = [], pl = [];
let emaF = 0, emaS = 0, filled = 0, entryBar = null, peakGain = -1e18, rebuyPending = false, rebuyDue = -1, probeActive = false, probeExit = false, probeId = '', lastProbeBar = -100;
function roc(n) { const L = cl.length; if (L <= n) return -1e9; return (cl[L - 1] - cl[L - 1 - n]) / cl[L - 1 - n] * 10000; }
function range30() { const L = cl.length; if (L < 30) return 0; let mx = -1e18, mn = 1e18; for (let k = L - 30; k < L; k++) { if (hi[k] > mx) mx = hi[k]; if (lo[k] < mn) mn = lo[k]; } return (mx - mn) / cl[L - 1] * 10000; }
function er30() { const L = cl.length; if (L < 31) return 0; let s = 0; for (let k = L - 30; k < L; k++) s += Math.abs(cl[k] - cl[k - 1]); if (s === 0) return 0; return Math.abs(cl[L - 1] - cl[L - 31]) / s; }
function pureRise() { const L = pl.length; if (L < 19 || pl[L - 19] <= 0) return -1e9; return (pl[L - 1] - pl[L - 19]) / pl[L - 19] * 10000; }
function l1ok() { return range30() >= 54 && er30() >= 0.31; }
function l2ok() { return emaF > emaS && roc(35) >= 45 && pureRise() >= 7 && roc(10) < 74; }
function qtyForValue(state, V) { const c = state.close(SYM); if (c === null || c === 0n) return 0n; return V * 10n ** BigInt(qts + ps) / (c * 10n ** BigInt(qs)); }
function buyAmt(state, nominal) { let a = nominal; if (a > state.cash) a = state.cash; const room = state.weightRoom(SYM); if (a > room) a = room; return a; }
await runBars({
  onHello(state) { SYM = state.symbols.has('CBBTC') ? 'CBBTC' : [...state.symbols.keys()][0]; const s = state.symbols.get(SYM); qs = state.hello.capital.quote_scale; ps = s.price_scale; qts = s.qty_scale; },
  onBatch(state, batch) {
    for (const f of batch.fills) { if (f.status === 'filled') filled++; if (f.client_id === probeId) { if (f.status === 'filled') probeExit = true; else { probeActive = false; probeExit = false; } } }
    const i = state.seq - state.warmupBars;
    const bar = batch.bars.find((b) => b.symbol === SYM);
    if (bar) { const c = Number(bar.c); cl.push(c); hi.push(Number(bar.h)); lo.push(Number(bar.l)); const d = bar.c_depth && bar.c_depth.length ? Number(BigInt(bar.c_depth[0])) : 0; pl.push(d / Math.sqrt(c)); if (emaF === 0) { emaF = c; emaS = c; } else { emaF += (2 / 16) * (c - emaF); emaS += (2 / 39) * (c - emaS); } }
    if (state.warmingUp || i < 0 || !bar) return [];
    const held = state.positions.get(SYM); const qty = held ? held.qty : 0n; const cost = held ? held.cost : 0n;
    const close = state.close(SYM); if (close === null) return [];
    const val = held ? state.value(SYM, qty) : 0n; const gainUsd = val - cost; const gainBps = cost > 0n ? Number(gainUsd * 10000n / cost) : 0;
    const buy = (a) => ({ side: 'buy', symbol: SYM, notional_quote_units: a, max_slippage_bps: 12 });
    const sellAll = () => ({ side: 'sell', symbol: SYM, qty, max_slippage_bps: 100 });
    const sellQ = (q) => (q <= 0n || q >= qty ? sellAll() : { side: 'sell', symbol: SYM, qty: q, max_slippage_bps: 100 });
    if (held) {
      if (entryBar === null) entryBar = i; if (gainBps > peakGain) peakGain = gainBps;
      if (probeActive && probeExit) { probeActive = false; probeExit = false; return [sellAll()]; }
      if (gainBps <= -74) return [sellAll()];
      if (peakGain >= 30 && gainBps <= peakGain - 110) return [sellAll()];
      if (rebuyPending && i >= rebuyDue) { rebuyPending = false; const a = buyAmt(state, 211n * MIC); if (a >= 100n * MIC) return [buy(a)]; } // rebuyPending checked BEFORE trim so a trim never repeats while gain stays >= $300
      if (!rebuyPending && gainUsd >= 300n * MIC) { rebuyPending = true; rebuyDue = i + 1; return [sellQ(qtyForValue(state, 214n * MIC))]; }
      if (entryBar !== null && entryBar < 220 && i - entryBar >= 60 && gainUsd < 100n * MIC) return [sellQ(qtyForValue(state, 100n * MIC))];
      if (l1ok() && l2ok() && val < 990n * MIC && i <= 1435) { const a = buyAmt(state, 300n * MIC); if (a >= 100n * MIC) return [buy(a)]; }
      return [];
    }
    entryBar = null; peakGain = -1e18; rebuyPending = false; probeActive = false; probeExit = false;
    if (l1ok() && l2ok() && i <= 1435) { const a = buyAmt(state, 300n * MIC); if (a >= 100n * MIC) return [buy(a)]; }
    if (i >= 200 && filled < 20 && i - lastProbeBar >= 12 && i <= 1438) { const a = buyAmt(state, 208500000n); if (a >= 100n * MIC) { probeActive = true; probeExit = false; probeId = 'probe' + i; lastProbeBar = i; return [{ side: 'buy', symbol: SYM, notional_quote_units: a, max_slippage_bps: 12, client_id: probeId }]; } }
    return [];
  },
});
