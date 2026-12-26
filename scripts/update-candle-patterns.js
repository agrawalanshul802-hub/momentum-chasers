/**
 * Computes exact real OHLCV candle setups from data/charts/*.json:
 *  1. Shakeout Entry: fell >= 5% from recent swing high, recovered >= 70%, within -15% of 52W/ATH
 *  2. Bamboo Candle: green candle, +5%+ day move, solid body >= 65% of range, volume >= 1.5x avg20
 *
 * Writes flags into data/screeningmantis-emas.json and data/screeningmantis-emas.js.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CHARTS_DIR = path.join(ROOT, 'data', 'charts');
const EMAS_JSON = path.join(ROOT, 'data', 'screeningmantis-emas.json');
const EMAS_JS = path.join(ROOT, 'data', 'screeningmantis-emas.js');
const MARKET_EMAS_JSON = path.join(ROOT, 'data', 'market-emas.json');

function computePatterns() {
  if (!fs.existsSync(CHARTS_DIR) || !fs.existsSync(EMAS_JSON)) {
    console.warn('Missing charts dir or screeningmantis-emas.json');
    return;
  }

  const rawJson = JSON.parse(fs.readFileSync(EMAS_JSON, 'utf8'));
  const targetMap = rawJson.emas || rawJson.stocks || rawJson;
  const files = fs.readdirSync(CHARTS_DIR).filter(f => f.endsWith('.json'));

  let shakeoutCount = 0;
  let bambooCount = 0;

  // Clear previous flags first
  for (const sym of Object.keys(targetMap)) {
    const rec = targetMap[sym];
    if (rec && typeof rec === 'object') {
      rec.shakeoutPass = false;
      rec.bambooPass = false;
    }
  }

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

      const last = c[c.length - 1];
      const prev = c[c.length - 2];
      const open = Number(last[1]);
      const high = Number(last[2]);
      const low = Number(last[3]);
      const cur = Number(last[4]);
      const vol = Number(last[5]);
      const prevClose = Number(prev[4]);
      if (cur <= 0 || prevClose <= 0) continue;

      const rec = targetMap[sym];
      if (!rec || typeof rec !== 'object') continue;

      // 1. Shakeout Entry: fell >= 5% from swing high, recovered >= 70%, within -15% of 52W/ATH
      const athDist = ((cur - h52) / h52) * 100;
      if (athDist >= -15) {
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
          if (dropPct >= 5 && recoveryPct >= 70 && recoveryPct <= 150) {
            rec.shakeoutPass = true;
            rec.shakeoutDropPct = Math.round(dropPct * 10) / 10;
            rec.shakeoutRecoveryPct = Math.round(recoveryPct);
            shakeoutCount++;
          }
        }
      }

      // 2. Bamboo Candle: green candle, +5%+ day move, solid body >= 65% of range, volume >= 1.5x avg20
      const dayPct = ((cur - prevClose) / prevClose) * 100;
      const range = high - low;
      const bodyRatio = range > 0 ? (cur - open) / range : 0;
      const prev20 = c.slice(-21, -1);
      const avgVol = prev20.reduce((a, b) => a + (Number(b[5]) || 0), 0) / Math.max(1, prev20.length);
      const vRatio = avgVol > 0 ? vol / avgVol : 0;
      if (cur > open && dayPct >= 5 && bodyRatio >= 0.65 && vRatio >= 1.5) {
        rec.bambooPass = true;
        rec.bambooBodyPct = Math.round(bodyRatio * 100);
        rec.bambooVolRatio = Math.round(vRatio * 100) / 100;
        bambooCount++;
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
          mMap[sym].bambooPass = Boolean(rec.bambooPass);
          if (rec.shakeoutPass) {
            mMap[sym].shakeoutDropPct = rec.shakeoutDropPct;
            mMap[sym].shakeoutRecoveryPct = rec.shakeoutRecoveryPct;
          }
          if (rec.bambooPass) {
            mMap[sym].bambooBodyPct = rec.bambooBodyPct;
            mMap[sym].bambooVolRatio = rec.bambooVolRatio;
          }
        }
      }
      fs.writeFileSync(MARKET_EMAS_JSON, JSON.stringify(mRaw), 'utf8');
    } catch (e) {
      console.warn('Could not sync market-emas.json:', e.message);
    }
  }
  console.log(`✓ Candle patterns updated: Shakeout=${shakeoutCount}, Bamboo=${bambooCount}`);
}

computePatterns();
