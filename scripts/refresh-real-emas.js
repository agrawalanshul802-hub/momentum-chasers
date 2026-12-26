const fs = require('fs');
const path = require('path');

function getIstSessionInfo() {
  const ist = new Date(Date.now() + 19800 * 1000);
  const todayIst = ist.toISOString().slice(0, 10);
  const day = ist.getUTCDay();
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const isWeekday = day >= 1 && day <= 5;
  const isBeforeEodCutoff = isWeekday && mins < (15 * 60 + 40);
  return { todayIst, isBeforeEodCutoff };
}

function calcEmaSeries(arr, period) {
  if (!Array.isArray(arr) || arr.length < 5) return [];
  const k = 2 / (period + 1);
  const seedLen = Math.min(period, arr.length);
  let sum = 0;
  for (let i = 0; i < seedLen; i++) sum += arr[i];
  let ema = sum / seedLen;
  const out = new Array(arr.length).fill(null);
  out[seedLen - 1] = ema;
  for (let i = seedLen; i < arr.length; i++) {
    ema = arr[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function getIsoWeekKey(tsSec) {
  const d = new Date(tsSec * 1000);
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((utc - yearStart) / 86400000) + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function computeSideAndCandles(e50Series, e200Series, pts) {
  let lastIdx = -1;
  for (let i = Math.min(e50Series.length, e200Series.length) - 1; i >= 0; i--) {
    if (e50Series[i] != null && e200Series[i] != null) {
      lastIdx = i;
      break;
    }
  }
  if (lastIdx < 0) return { cross: null, candles: null, crossDate: null };
  const side = e50Series[lastIdx] >= e200Series[lastIdx] ? 'bull' : 'bear';
  let candles = 0;
  let crossIdx = lastIdx;
  for (let i = lastIdx; i >= 0; i--) {
    if (e50Series[i] == null || e200Series[i] == null) break;
    if ((e50Series[i] >= e200Series[i] ? 'bull' : 'bear') === side) {
      candles++;
      crossIdx = i;
    } else break;
  }
  const crossTs = pts && pts[crossIdx] ? pts[crossIdx].t : null;
  const crossDate = crossTs ? new Date((crossTs + 19800) * 1000).toISOString().slice(0, 10) : null;
  return { cross: side, candles, crossDate };
}

async function fetchOne(sym) {
  for (const suffix of ['.NS', '.BO']) {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym + suffix)}?range=5y&interval=1d&events=split`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        headers: { 'User-Agent': 'Mozilla/5.0' }
      });
      if (!res.ok) continue;
      const json = await res.json();
      const result = json?.chart?.result?.[0];
      if (!result) continue;
      const ts = result.timestamp || [];
      const opensRaw = result.indicators?.quote?.[0]?.open || [];
      const closesRaw = result.indicators?.quote?.[0]?.close || [];
      const highsRaw = result.indicators?.quote?.[0]?.high || [];
      const lowsRaw = result.indicators?.quote?.[0]?.low || [];
      const volsRaw = result.indicators?.quote?.[0]?.volume || [];
      const { todayIst, isBeforeEodCutoff } = getIstSessionInfo();
      const daily = [];
      for (let i = 0; i < Math.min(ts.length, closesRaw.length); i++) {
        const c = closesRaw[i];
        if (typeof c === 'number' && isFinite(c) && c > 0) {
          if (isBeforeEodCutoff) {
            const cDate = new Date((ts[i] + 19800) * 1000).toISOString().slice(0, 10);
            if (cDate >= todayIst) continue;
          }
          const o = (typeof opensRaw[i] === 'number' && isFinite(opensRaw[i]) && opensRaw[i] > 0) ? opensRaw[i] : c;
          const h = (typeof highsRaw[i] === 'number' && isFinite(highsRaw[i]) && highsRaw[i] > 0) ? highsRaw[i] : Math.max(o, c);
          const l = (typeof lowsRaw[i] === 'number' && isFinite(lowsRaw[i]) && lowsRaw[i] > 0) ? lowsRaw[i] : Math.min(o, c);
          const v = (typeof volsRaw[i] === 'number' && isFinite(volsRaw[i]) && volsRaw[i] >= 0) ? Math.round(volsRaw[i]) : 0;
          daily.push({ t: ts[i], o, c, h, l, v });
        }
      }
      if (daily.length < 5) continue;
      daily.sort((a, b) => a.t - b.t);

      // If Yahoo range=5y candle array lags behind meta.regularMarketTime after market close, append settled meta price
      if (!isBeforeEodCutoff && result.meta && typeof result.meta.regularMarketPrice === 'number' && result.meta.regularMarketPrice > 0 && result.meta.regularMarketTime) {
        const lastDateIst = new Date((daily[daily.length - 1].t + 19800) * 1000).toISOString().slice(0, 10);
        const metaDateIst = new Date((result.meta.regularMarketTime + 19800) * 1000).toISOString().slice(0, 10);
        if (metaDateIst > lastDateIst) {
          const mp = result.meta.regularMarketPrice;
          const mh = (typeof result.meta.regularMarketDayHigh === 'number' && result.meta.regularMarketDayHigh > 0) ? result.meta.regularMarketDayHigh : mp;
          const ml = (typeof result.meta.regularMarketDayLow === 'number' && result.meta.regularMarketDayLow > 0) ? result.meta.regularMarketDayLow : mp;
          daily.push({ t: result.meta.regularMarketTime, o: mp, c: mp, h: Math.max(mh, mp), l: Math.min(ml, mp), v: Number(result.meta.regularMarketVolume) || 0 });
        }
      }

      // Normalize partial/unadjusted splits or demergers in Yahoo OHLC history
      const splitEvents = Object.values(result.events?.splits || {}).map(sp => ({
        date: Number(sp.date) || 0,
        factor: (Number(sp.numerator) > 0 && Number(sp.denominator) > 0) ? (Number(sp.numerator) / Number(sp.denominator)) : 1
      })).filter(sp => sp.factor >= 1.15);
      let hasRecentSplit = splitEvents.length > 0;
      for (let i = daily.length - 1; i >= 1; i--) {
        const cliff = daily[i - 1].c / daily[i].c;
        if (cliff >= 1.15) {
          const matchedSplit = splitEvents.find(sp => Math.abs(cliff - sp.factor) / sp.factor <= 0.18);
          const factor = matchedSplit ? matchedSplit.factor : (cliff >= 2.2 ? Number(cliff.toFixed(4)) : 0);
          if (factor > 1) {
            hasRecentSplit = true;
            for (let k = 0; k < i; k++) {
              daily[k].o /= factor;
              daily[k].c /= factor;
              daily[k].h /= factor;
              daily[k].l /= factor;
            }
          }
        }
      }

      const dCloses = daily.map(x => x.c);
      const last252 = daily.slice(-252);
      const meta52H = result.meta?.fiftyTwoWeekHigh;
      const meta52L = result.meta?.fiftyTwoWeekLow;
      const high52 = Number(((typeof meta52H === 'number' && isFinite(meta52H) && meta52H > 0) ? meta52H : Math.max(...last252.map(x => x.h))).toFixed(2));
      const low52 = Number(((typeof meta52L === 'number' && isFinite(meta52L) && meta52L > 0) ? meta52L : Math.min(...last252.map(x => x.l))).toFixed(2));
      const ath5y = Number(Math.max(...daily.map(x => x.h), high52).toFixed(2));
      const cur = Number(dCloses[dCloses.length - 1].toFixed(2));
      const prev = dCloses.length >= 2 ? dCloses[dCloses.length - 2] : cur;
      const chg1d = prev ? Number((((cur - prev) / prev) * 100).toFixed(2)) : 0;

      const d10 = calcEmaSeries(dCloses, 10);
      const d20 = calcEmaSeries(dCloses, 20);
      const d50 = calcEmaSeries(dCloses, 50);
      const d150 = calcEmaSeries(dCloses, 150);
      const d200 = calcEmaSeries(dCloses, 200);
      const dCross = computeSideAndCandles(d50, d200, daily);

      // Aggregate to weekly closes
      const weekMap = new Map();
      for (const pt of daily) {
        weekMap.set(getIsoWeekKey(pt.t), pt);
      }
      const wPts = Array.from(weekMap.values());
      const wCloses = wPts.map(x => x.c);
      const w10 = calcEmaSeries(wCloses, 10);
      const w20 = calcEmaSeries(wCloses, 20);
      const w50 = calcEmaSeries(wCloses, 50);
      const w200 = calcEmaSeries(wCloses, 200);
      const wCross = computeSideAndCandles(w50, w200, wPts);

      const lastVal = (s) => (s.length && s[s.length - 1] != null) ? Number(s[s.length - 1].toFixed(2)) : null;

      const SHOW_CANDLES = 120;
      const startIdx = Math.max(0, daily.length - SHOW_CANDLES);
      const r2 = (n) => Math.round(n * 100) / 100;
      const chartCandles = daily.slice(startIdx).map(pt => [pt.t, r2(pt.o), r2(Math.max(pt.h, pt.o, pt.c)), r2(Math.min(pt.l, pt.o, pt.c)), r2(pt.c), pt.v]);
      const sliceEma = (arr) => arr.length ? arr.slice(startIdx).map(v => v != null ? r2(v) : null) : [];

      // Exact Shakeout Entry: fell >5% from recent configurable swing high, recovered >=60% from low, within -20% of 52W/ATH
      const shakeoutLookback = (Number.isFinite(Number(process.env.SHAKEOUT_LOOKBACK)) && Number(process.env.SHAKEOUT_LOOKBACK) >= 3)
        ? Math.floor(Number(process.env.SHAKEOUT_LOOKBACK))
        : 25;
      let shakeoutPass = false;
      let shakeoutSwingHigh = null;
      let shakeoutSwingHighDate = null;
      let shakeoutLow = null;
      let shakeoutLowDate = null;
      let shakeoutDropPct = null;
      let shakeoutRecoveryPct = null;
      let shakeoutAthDistPct = null;
      const athRef = Math.max(Number(high52) || 0, Number(ath5y) || 0);
      if (athRef > 0 && cur > 0 && daily.length >= Math.min(3, shakeoutLookback)) {
        const athDist = ((cur - athRef) / athRef) * 100;
        if (athDist >= -20) {
          const win = daily.slice(-shakeoutLookback);
          const lastIdx = win.length - 1;
          // Include up to win.length - 2 (yesterday); only exclude the latest candle itself.
          // Use >= so tied highs resolve to the most recent swing high before the pullback.
          let peak = -1;
          let peakIdx = -1;
          for (let wi = 0; wi < lastIdx; wi++) {
            const hi = Math.max(Number(win[wi].h) || 0, Number(win[wi].c) || 0);
            if (hi > 0 && hi >= peak) { peak = hi; peakIdx = wi; }
          }
          // Pullback low strictly AFTER swing high
          let trough = Infinity;
          let troughIdx = -1;
          if (peakIdx >= 0) {
            for (let wi = peakIdx + 1; wi < win.length; wi++) {
              const lo = Math.min(Number(win[wi].l) || Infinity, Number(win[wi].c) || Infinity);
              if (lo > 0 && lo < trough) { trough = lo; troughIdx = wi; }
            }
          }
          if (peak > 0 && troughIdx >= 0 && trough < peak) {
            const dropPct = ((peak - trough) / peak) * 100;
            const recoveryPct = ((cur - trough) / (peak - trough)) * 100;
            if (dropPct > 5 && recoveryPct >= 60 && recoveryPct <= 150) {
              shakeoutPass = true;
              shakeoutSwingHigh = Number(peak.toFixed(2));
              shakeoutSwingHighDate = new Date(win[peakIdx].t * 1000).toISOString().slice(0, 10);
              shakeoutLow = Number(trough.toFixed(2));
              shakeoutLowDate = new Date(win[troughIdx].t * 1000).toISOString().slice(0, 10);
              shakeoutDropPct = Number(dropPct.toFixed(1));
              shakeoutRecoveryPct = Math.round(recoveryPct);
              shakeoutAthDistPct = Number(athDist.toFixed(2));
            }
          }
        }
      }

      return {
        currentClose: cur,
        chg1d,
        shakeoutPass,
        shakeoutSwingHigh,
        shakeoutSwingHighDate,
        shakeoutLow,
        shakeoutLowDate,
        shakeoutDropPct,
        shakeoutRecoveryPct,
        shakeoutAthDistPct,
        shakeoutLookback: shakeoutPass ? shakeoutLookback : null,
        ema10: lastVal(d10),
        ema20: lastVal(d20),
        ema50: lastVal(d50),
        ema150: lastVal(d150),
        ema200: lastVal(d200),
        aboveEma10: lastVal(d10) != null ? cur >= lastVal(d10) : undefined,
        aboveEma20: lastVal(d20) != null ? cur >= lastVal(d20) : undefined,
        aboveEma50: lastVal(d50) != null ? cur >= lastVal(d50) : undefined,
        aboveEma200: lastVal(d200) != null ? cur >= lastVal(d200) : undefined,
        emaCross: dCross.cross,
        emaCrossCandles: dCross.candles,
        emaCrossDate: dCross.crossDate,
        wEma10: lastVal(w10),
        wEma20: lastVal(w20),
        wEma50: lastVal(w50),
        wEma200: lastVal(w200),
        wAboveEma10: lastVal(w10) != null ? cur >= lastVal(w10) : undefined,
        wAboveEma20: lastVal(w20) != null ? cur >= lastVal(w20) : undefined,
        wAboveEma50: lastVal(w50) != null ? cur >= lastVal(w50) : undefined,
        wAboveEma200: lastVal(w200) != null ? cur >= lastVal(w200) : undefined,
        wEmaCross: wCross.cross,
        wEmaCrossCandles: wCross.candles,
        wEmaCrossDate: wCross.crossDate,
        _high52: high52,
        _low52: low52,
        _ath5y: ath5y,
        _hasRecentSplit: hasRecentSplit,
        _chartPayload: {
          c: chartCandles,
          e10: sliceEma(d10),
          e20: sliceEma(d20),
          e50: sliceEma(d50),
          e200: sliceEma(d200),
          h52: high52,
          l52: low52
        }
      };
    } catch (_) {
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

async function main() {
  const mPath = path.join(__dirname, '..', 'data', 'market-emas.json');
  const sPath = path.join(__dirname, '..', 'data', 'screeningmantis-emas.json');
  const uPath = path.join(__dirname, '..', 'data', 'stocks-universe.json');
  const map = JSON.parse(fs.readFileSync(mPath, 'utf8'));
  if (fs.existsSync(uPath)) {
    const u = JSON.parse(fs.readFileSync(uPath, 'utf8'));
    const st = Array.isArray(u) ? u : (u.stocks || []);
    for (const row of st) {
      if (Array.isArray(row) && row[0] && !map[row[0]]) {
        map[row[0]] = {};
      }
    }
  }
  const syms = Object.keys(map);
  console.log(`Refreshing real Daily + Weekly EMAs for ${syms.length} symbols...`);

  const uList = fs.existsSync(uPath) ? JSON.parse(fs.readFileSync(uPath, 'utf8')) : [];
  const uBySym = new Map();
  if (Array.isArray(uList)) {
    for (const row of uList) {
      if (Array.isArray(row) && row[0]) uBySym.set(String(row[0]).toUpperCase(), row);
    }
  }

  const BATCH = 30;
  const chartBuckets = {};
  let updated = 0;
  for (let i = 0; i < syms.length; i += BATCH) {
    const slice = syms.slice(i, i + BATCH);
    const res = await Promise.all(slice.map(s => fetchOne(s)));
    for (let j = 0; j < slice.length; j++) {
      const u = res[j];
      if (!u) continue;
      const symKey = slice[j];
      const rec = map[symKey];
      const { _high52, _low52, _ath5y, _hasRecentSplit, _chartPayload, ...emaFields } = u;
      if (_chartPayload && _chartPayload.c && _chartPayload.c.length) {
        const ch = String(symKey || '').trim().toUpperCase().charAt(0);
        const bucket = /^[A-Z]$/.test(ch) ? ch : '_';
        if (!chartBuckets[bucket]) chartBuckets[bucket] = {};
        chartBuckets[bucket][String(symKey).toUpperCase()] = _chartPayload;
      }
      for (const [k, v] of Object.entries(emaFields)) {
        if (v !== undefined && v !== null) rec[k] = v;
        else if (k === 'ema200' || k === 'emaCross' || k === 'emaCrossCandles' || k === 'wEma200' || k === 'wEmaCross' || k === 'wEmaCrossCandles') {
          rec[k] = null;
        }
      }
      if (rec.ema20) rec.emaDistPct = Number((((rec.currentClose - rec.ema20) / rec.ema20) * 100).toFixed(2));
      const uRow = uBySym.get(String(symKey).toUpperCase());
      if (uRow) {
        uRow[3] = emaFields.currentClose;
        uRow[4] = emaFields.chg1d;
        if (uRow[8] && typeof uRow[8] === 'object') {
          if (_high52 > 0) uRow[8].high52 = _high52;
          if (_low52 > 0) uRow[8].low52 = _low52;
          if (_ath5y > 0) {
            const existingAth = Number(uRow[8].ath) || 0;
            // Reset to split-adjusted 5y ATH whenever a split/demerger occurred or existing ATH is >1.8x stale
            uRow[8].ath = (!_hasRecentSplit && existingAth > 0 && existingAth <= _ath5y * 1.8) ? Math.max(existingAth, _ath5y) : _ath5y;
          }
        }
      }
      updated++;
    }
    if ((i + BATCH) % 300 === 0 || i + BATCH >= syms.length) {
      console.log(`Progress: ${Math.min(i + BATCH, syms.length)}/${syms.length} (updated ${updated})`);
    }
  }

  const outStr = JSON.stringify(map);
  fs.writeFileSync(mPath, outStr, 'utf8');
  if (fs.existsSync(sPath)) fs.writeFileSync(sPath, outStr, 'utf8');
  if (Array.isArray(uList) && uList.length > 0) fs.writeFileSync(uPath, JSON.stringify(uList), 'utf8');
  const jsPath = path.join(__dirname, '..', 'data', 'screeningmantis-emas.js');
  fs.writeFileSync(jsPath, `window._screeningMantisEmaMap = ${outStr};\n`, 'utf8');
  const chartsDir = path.join(__dirname, '..', 'data', 'charts');
  if (!fs.existsSync(chartsDir)) fs.mkdirSync(chartsDir, { recursive: true });
  let chartBucketCount = 0;
  for (const [bucket, payload] of Object.entries(chartBuckets)) {
    fs.writeFileSync(path.join(chartsDir, `${bucket}.json`), JSON.stringify(payload), 'utf8');
    chartBucketCount++;
  }
  console.log(`Done! Updated ${updated}/${syms.length} stocks and ${chartBucketCount} EOD chart shards.`);
}

if (require.main === module) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { refreshAllRealEmas: main };
