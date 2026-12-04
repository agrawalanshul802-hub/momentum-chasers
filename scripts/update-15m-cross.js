const fs = require('fs');
const path = require('path');

function calcEmaArr(arr, period) {
  if (!Array.isArray(arr) || arr.length < period) return [];
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += arr[i];
  let ema = sum / period;
  const out = new Array(arr.length).fill(null);
  out[period - 1] = ema;
  for (let i = period; i < arr.length; i++) {
    ema = arr[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

async function fetch15mCross(sym) {
  for (const suffix of ['.NS', '.BO']) {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym + suffix)}?range=60d&interval=15m`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7500);
    try {
      const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!res.ok) continue;
      const json = await res.json();
      const result = json?.chart?.result?.[0];
      const tsArr = result?.timestamp || [];
      const rawCloses = result?.indicators?.quote?.[0]?.close || [];
      const pts = [];
      for (let i = 0; i < Math.min(tsArr.length, rawCloses.length); i++) {
        const c = rawCloses[i];
        if (typeof c === 'number' && isFinite(c) && c > 0) pts.push({ t: tsArr[i], c });
      }
      if (pts.length < 200) continue;
      const closes = pts.map(p => p.c);
      const e50 = calcEmaArr(closes, 50);
      const e200 = calcEmaArr(closes, 200);
      const last = closes.length - 1;
      const v50 = e50[last] != null ? Number(e50[last].toFixed(2)) : null;
      const v200 = e200[last] != null ? Number(e200[last].toFixed(2)) : null;
      if (v50 == null || v200 == null) continue;

      const side = v50 >= v200 ? 'bull' : 'bear';
      let candles = 0;
      let crossIdx = last;
      for (let i = last; i >= 0; i--) {
        if (e50[i] == null || e200[i] == null) break;
        if ((e50[i] >= e200[i] ? 'bull' : 'bear') === side) {
          candles++;
          crossIdx = i;
        } else break;
      }
      const crossTs = pts[crossIdx] ? pts[crossIdx].t : null;
      const crossDate = crossTs ? new Date((crossTs + 19800) * 1000).toISOString().slice(0, 10) : null;
      return { v50, v200, side, candles, crossDate };
    } catch (_) {
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

async function run15mCrossUpdate() {
  const smPath = path.join(__dirname, '..', 'data', 'screeningmantis-emas.json');
  const mktPath = path.join(__dirname, '..', 'data', 'market-emas.json');
  const jsPath = path.join(__dirname, '..', 'data', 'screeningmantis-emas.js');
  if (!fs.existsSync(smPath)) return { updated: 0 };

  const smMap = JSON.parse(fs.readFileSync(smPath, 'utf8'));
  const mktMap = fs.existsSync(mktPath) ? JSON.parse(fs.readFileSync(mktPath, 'utf8')) : null;
  const syms = Object.keys(smMap);
  console.log(`[15mCrossUpdater] Updating EOD 15-Min 50x200 crossovers for ${syms.length} symbols...`);

  let updated = 0;
  const CONCURRENCY = 28;
  for (let i = 0; i < syms.length; i += CONCURRENCY) {
    const batch = syms.slice(i, i + CONCURRENCY);
    const resList = await Promise.all(batch.map(async sym => ({ sym, data: await fetch15mCross(sym) })));
    for (const { sym, data } of resList) {
      if (!data) continue;
      const target = smMap[sym];
      if (target) {
        target.ema15m50 = data.v50;
        target.ema15m200 = data.v200;
        target.ema15mCross = data.side;
        target.ema15mCrossCandles = data.candles;
        target.ema15mCrossDate = data.crossDate;
        updated++;
      }
      if (mktMap && mktMap[sym]) {
        mktMap[sym].ema15m50 = data.v50;
        mktMap[sym].ema15m200 = data.v200;
        mktMap[sym].ema15mCross = data.side;
        mktMap[sym].ema15mCrossCandles = data.candles;
        mktMap[sym].ema15mCrossDate = data.crossDate;
      }
    }
  }

  fs.writeFileSync(smPath, JSON.stringify(smMap), 'utf8');
  fs.writeFileSync(jsPath, `window._screeningMantisEmaMap = ${JSON.stringify(smMap)};\n`, 'utf8');
  if (mktMap) fs.writeFileSync(mktPath, JSON.stringify(mktMap), 'utf8');
  console.log(`[15mCrossUpdater] Updated ${updated} symbols with verified EOD 15m 50x200 crossovers!`);
  return { updated };
}

if (require.main === module) {
  run15mCrossUpdate().catch(err => {
    console.error('[15mCrossUpdater] Error:', err);
    process.exit(1);
  });
}

module.exports = { run15mCrossUpdate };
