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

function computePatterns() {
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
      rec.shakeoutPass = false;
      delete rec.shakeoutDropPct;
      delete rec.shakeoutRecoveryPct;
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
        if (c.length < 25 || h52 <= 0) continue;

        const rec = targetMap[sym];
        if (!rec || typeof rec !== 'object') continue;

        const cur = Number(c[c.length - 1][4]);
        if (cur <= 0) continue;

        const athDist = ((cur - h52) / h52) * 100;
        if (athDist < -15) continue;

        const win = c.slice(-25);
        let peak = -1;
        let peakIdx = 0;
        for (let i = 0; i < win.length - 2; i++) {
          const hi = Number(win[i][2]);
          if (hi > peak) { peak = hi; peakIdx = i; }
        }
        let trough = peak;
        for (let i = peakIdx + 1; i < win.length; i++) {
          const lo = Number(win[i][3]);
          if (lo > 0 && lo < trough) trough = lo;
        }
        if (peak > 0 && trough < peak) {
          const dropPct = ((peak - trough) / peak) * 100;
          const recoveryPct = ((cur - trough) / (peak - trough)) * 100;
          if (dropPct > 5 && recoveryPct >= 70 && recoveryPct <= 150) {
            rec.shakeoutPass = true;
            rec.shakeoutDropPct = Math.round(dropPct * 10) / 10;
            rec.shakeoutRecoveryPct = Math.round(recoveryPct);
            shakeoutCount++;
          }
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
          mMap[sym].shakeoutPass = Boolean(rec.shakeoutPass);
          if (rec.shakeoutPass) {
            mMap[sym].shakeoutDropPct = rec.shakeoutDropPct;
            mMap[sym].shakeoutRecoveryPct = rec.shakeoutRecoveryPct;
          } else {
            delete mMap[sym].shakeoutDropPct;
            delete mMap[sym].shakeoutRecoveryPct;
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
  console.log(`✓ Exact OHLCV Shakeout updated: ${shakeoutCount} verified matches (no approximation)`);
}

computePatterns();
