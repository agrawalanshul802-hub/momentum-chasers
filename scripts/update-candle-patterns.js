/**
 * Computes exact Shakeout Entry setup strictly from real daily OHLCV candles
 * in data/charts/*.json (NO approximate fallback):
 *   - Fell > 5% from recent 25-day swing high
 *   - Recovered >= 70% from that swing low
 *   - Trading within -15% of 52W/ATH
 *
 * Writes flags into:
 *   - data/screeningmantis-emas.json
 *   - data/screeningmantis-emas.js
 *   - data/market-emas.json
 *
 * Note: Full 2,706-stock real OHLCV Shakeout scanning also runs directly inside
 * scripts/refresh-real-emas.js during the daily EOD pipeline.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CHARTS_DIR = path.join(ROOT, 'data', 'charts');
const EMAS_JSON = path.join(ROOT, 'data', 'screeningmantis-emas.json');
const EMAS_JS = path.join(ROOT, 'data', 'screeningmantis-emas.js');
const MARKET_EMAS_JSON = path.join(ROOT, 'data', 'market-emas.json');

const DEFAULT_LOOKBACK = 25;

function parseCliLookback() {
  const arg = process.argv.find(a => a.startsWith('--lookback='));
  if (arg) {
    const val = Number(arg.split('=')[1]);
    if (Number.isFinite(val) && val >= 3) return Math.floor(val);
  }
  const envVal = Number(process.env.SHAKEOUT_LOOKBACK);
  if (Number.isFinite(envVal) && envVal >= 3) return Math.floor(envVal);
  return DEFAULT_LOOKBACK;
}

function fmtDate(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return null;
  const ms = n > 1e12 ? n : n * 1000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Evaluates Shakeout Entry strictly from daily OHLCV candles [t, o, h, l, c, v].
 * - swing_high = most recent highest high inside lookback window BEFORE latest candle
 * - pullback_low = lowest low strictly AFTER that swing_high
 * - fall % = (swing_high - pullback_low) / swing_high * 100 > minDropPct (default 5)
 * - recovery % = (latest_close - pullback_low) / (swing_high - pullback_low) * 100 >= minRecoveryPct (default 70)
 * - latest_close within maxAthDistPct (default -15%) of 52W/ATH
 */
function evaluateShakeout(candles, athRef, options = {}) {
  const lookback = (Number.isFinite(Number(options.lookback)) && Number(options.lookback) >= 3)
    ? Math.floor(Number(options.lookback))
    : DEFAULT_LOOKBACK;
  const minDropPct = Number.isFinite(Number(options.minDropPct)) ? Number(options.minDropPct) : 5;
  const minRecoveryPct = Number.isFinite(Number(options.minRecoveryPct)) ? Number(options.minRecoveryPct) : 70;
  const maxRecoveryPct = Number.isFinite(Number(options.maxRecoveryPct)) ? Number(options.maxRecoveryPct) : 150;
  const maxAthDistPct = Number.isFinite(Number(options.maxAthDistPct)) ? Number(options.maxAthDistPct) : -15;

  if (!Array.isArray(candles) || candles.length < Math.min(3, lookback) || !(athRef > 0)) {
    return { pass: false };
  }

  const win = candles.slice(-lookback);
  const lastIdx = win.length - 1;
  const cur = Number(win[lastIdx][4]);
  if (!(cur > 0)) return { pass: false };

  const athDistPct = ((cur - athRef) / athRef) * 100;
  if (athDistPct < maxAthDistPct) return { pass: false, athDistPct: Number(athDistPct.toFixed(2)) };

  // Include up to win.length - 2 (yesterday); only exclude the latest candle itself.
  // Use >= so tied highs resolve to the most recent swing high before the pullback.
  let peak = -1;
  let peakIdx = -1;
  for (let i = 0; i < lastIdx; i++) {
    const hi = Math.max(Number(win[i][2]) || 0, Number(win[i][4]) || 0);
    if (hi > 0 && hi >= peak) {
      peak = hi;
      peakIdx = i;
    }
  }
  if (peakIdx < 0 || peak <= 0) return { pass: false };

  // Pullback low strictly AFTER the swing high
  let trough = Infinity;
  let troughIdx = -1;
  for (let i = peakIdx + 1; i < win.length; i++) {
    const lo = Math.min(Number(win[i][3]) || Infinity, Number(win[i][4]) || Infinity);
    if (lo > 0 && lo < trough) {
      trough = lo;
      troughIdx = i;
    }
  }
  if (troughIdx < 0 || trough >= peak) return { pass: false };

  const dropPct = ((peak - trough) / peak) * 100;
  const recoveryPct = ((cur - trough) / (peak - trough)) * 100;
  const pass = (dropPct > minDropPct) && (recoveryPct >= minRecoveryPct) && (recoveryPct <= maxRecoveryPct) && (athDistPct >= maxAthDistPct);

  return {
    pass,
    lookback,
    swingHigh: Number(peak.toFixed(2)),
    swingHighDate: fmtDate(win[peakIdx][0]),
    pullbackLow: Number(trough.toFixed(2)),
    pullbackLowDate: fmtDate(win[troughIdx][0]),
    latestClose: Number(cur.toFixed(2)),
    latestDate: fmtDate(win[lastIdx][0]),
    dropPct: Number(dropPct.toFixed(2)),
    recoveryPct: Math.round(recoveryPct),
    recoveryPctExact: Number(recoveryPct.toFixed(2)),
    athDistPct: Number(athDistPct.toFixed(2)),
    athRef: Number(athRef.toFixed(2))
  };
}

const SHAKEOUT_FIELDS = [
  'shakeoutSwingHigh',
  'shakeoutSwingHighDate',
  'shakeoutLow',
  'shakeoutLowDate',
  'shakeoutDropPct',
  'shakeoutRecoveryPct',
  'shakeoutAthDistPct',
  'shakeoutLookback'
];

function clearShakeoutFields(rec) {
  rec.shakeoutPass = false;
  for (const key of SHAKEOUT_FIELDS) delete rec[key];
}

function computePatterns(options = {}) {
  const lookback = options.lookback || parseCliLookback();
  if (!fs.existsSync(EMAS_JSON)) {
    console.warn('Missing screeningmantis-emas.json');
    return;
  }

  const rawJson = JSON.parse(fs.readFileSync(EMAS_JSON, 'utf8'));
  const targetMap = rawJson.emas || rawJson.stocks || rawJson;
  let shakeoutCount = 0;

  // Reset flags so NO unverified/approximate matches leak through
  for (const sym of Object.keys(targetMap)) {
    const rec = targetMap[sym];
    if (rec && typeof rec === 'object') {
      clearShakeoutFields(rec);
      delete rec.bambooPass;
      delete rec.bambooBodyPct;
      delete rec.bambooVolRatio;
    }
  }

  if (fs.existsSync(CHARTS_DIR)) {
    const files = fs.readdirSync(CHARTS_DIR).filter(f => f.endsWith('.json'));
    for (const f of files) {
      let data = {};
      try {
        data = JSON.parse(fs.readFileSync(path.join(CHARTS_DIR, f), 'utf8'));
      } catch (_) {
        continue;
      }
      for (const [sym, o] of Object.entries(data)) {
        const c = o && Array.isArray(o.c) ? o.c : [];
        const h52 = Number(o && o.h52) || 0;
        if (c.length < Math.min(3, lookback) || h52 <= 0) continue;

        const rec = targetMap[sym];
        if (!rec || typeof rec !== 'object') continue;

        const athRef = Math.max(h52, Number(rec.ath5y) || 0);
        const res = evaluateShakeout(c, athRef, { lookback });
        if (res.pass) {
          rec.shakeoutPass = true;
          rec.shakeoutSwingHigh = res.swingHigh;
          rec.shakeoutSwingHighDate = res.swingHighDate;
          rec.shakeoutLow = res.pullbackLow;
          rec.shakeoutLowDate = res.pullbackLowDate;
          rec.shakeoutDropPct = Number(res.dropPct.toFixed(1));
          rec.shakeoutRecoveryPct = res.recoveryPct;
          rec.shakeoutAthDistPct = res.athDistPct;
          rec.shakeoutLookback = res.lookback;
          shakeoutCount++;
        }
      }
    }
  }

  fs.writeFileSync(EMAS_JSON, JSON.stringify(rawJson), 'utf8');
  if (fs.existsSync(EMAS_JS)) {
    const existingJs = fs.readFileSync(EMAS_JS, 'utf8');
    const prefixMatch = existingJs.match(/^([\s\S]*?=\s*)/);
    if (prefixMatch) {
      fs.writeFileSync(EMAS_JS, `${prefixMatch[1]}${JSON.stringify(rawJson)};\n`, 'utf8');
    }
  }
  if (fs.existsSync(MARKET_EMAS_JSON)) {
    try {
      const mRaw = JSON.parse(fs.readFileSync(MARKET_EMAS_JSON, 'utf8'));
      const mMap = mRaw.emas || mRaw.stocks || mRaw;
      for (const [sym, rec] of Object.entries(targetMap)) {
        if (mMap[sym] && typeof mMap[sym] === 'object' && rec && typeof rec === 'object') {
          if (rec.shakeoutPass) {
            mMap[sym].shakeoutPass = true;
            for (const key of SHAKEOUT_FIELDS) mMap[sym][key] = rec[key];
          } else {
            clearShakeoutFields(mMap[sym]);
          }
          delete mMap[sym].bambooPass;
          delete mMap[sym].bambooBodyPct;
          delete mMap[sym].bambooVolRatio;
        }
      }
      fs.writeFileSync(MARKET_EMAS_JSON, JSON.stringify(mRaw), 'utf8');
    } catch (e) {
      console.warn('Could not sync market-emas.json:', e.message);
    }
  }
  console.log(`✓ Exact OHLCV Shakeout updated (lookback=${lookback}): ${shakeoutCount} verified matches (no approximation)`);
}

if (require.main === module) {
  computePatterns();
}

module.exports = { evaluateShakeout, computePatterns, DEFAULT_LOOKBACK };
