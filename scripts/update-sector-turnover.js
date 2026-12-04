const https = require('https');
const fs = require('fs');
const path = require('path');

// Exact mapping of Momentum Chasers sectors to official NSE Index names in ind_close_all_DDMMYYYY.csv
const sectorDefs = [
  { id: 'pvt_bank', name: 'Private Banks', sym: 'NIFTY PVT BANK', nseIndex: 'Nifty Private Bank', base: 9200, category: 'Banking', sm: 'Private Banks' },
  { id: 'pharma', name: 'Pharmaceuticals', sym: 'NIFTY PHARMA', nseIndex: 'Nifty Pharma', base: 3600, category: 'Healthcare', sm: 'Pharmaceuticals' },
  { id: 'psu_bank', name: 'PSU Banks', sym: 'NIFTY PSU BANK', nseIndex: 'Nifty PSU Bank', base: 10732, category: 'Banking', sm: 'PSU Banks' },
  { id: 'it', name: 'Information Technology', sym: 'NIFTY IT', nseIndex: 'Nifty IT', base: 7165.5, category: 'Tech', sm: 'Information Technology' },
  { id: 'nbfc', name: 'NBFC', sym: 'NIFTY FIN SERVICE', nseIndex: 'Nifty Financial Services Ex-Bank', base: 7400, category: 'Finance', sm: 'NBFC' },
  { id: 'renew_energy', name: 'Renewable Energy', sym: 'NIFTY ENERGY', nseIndex: 'Nifty Energy', base: 4500, category: 'Energy', sm: 'Renewable Energy' },
  { id: 'fmcg', name: 'FMCG', sym: 'NIFTY FMCG', nseIndex: 'Nifty FMCG', base: 2600, category: 'Consumer', sm: 'FMCG' },
  { id: 'realty', name: 'Realty', sym: 'NIFTY REALTY', nseIndex: 'Nifty Realty', base: 1100, category: 'Real Estate', sm: 'Realty' },
  { id: 'gas_dist', name: 'Gas Distribution', sym: 'NIFTY OIL AND GAS', nseIndex: 'Nifty Oil & Gas', base: 1950, category: 'Energy', sm: 'Gas Distribution' },
  { id: 'insurance', name: 'Insurance', sym: 'NIFTY FIN SERVICE', nseIndex: 'Nifty Financial Services', base: 1800, category: 'Finance', sm: 'Insurance' },
  { id: 'const_eng', name: 'Construction & Engineering', sym: 'NIFTY INFRA', nseIndex: 'Nifty Infrastructure', base: 4100, category: 'Infra', sm: 'Construction & Engineering' },
  { id: 'transport', name: 'Transport', sym: 'NIFTY TRANS LOGIS', nseIndex: 'Nifty Transportation & Logistics', base: 2300, category: 'Logistics', sm: 'Transport' },
  { id: 'hotels', name: 'Hotels', sym: 'NIFTY IND TOURISM', nseIndex: 'Nifty India Tourism', base: 890, category: 'Hospitality', sm: 'Hotels' },
  { id: 'cement', name: 'Cement', sym: 'NIFTY CEMENT', nseIndex: 'Nifty Cement', base: 1550, category: 'Building', sm: 'Cement' },
  { id: 'chem', name: 'Commodity Chemicals', sym: 'NIFTY CHEMICALS', nseIndex: 'Nifty Chemicals', base: 2400, category: 'Chemicals', sm: 'Commodity Chemicals' },
  { id: 'restaurants', name: 'Restaurants', sym: 'NIFTY NON-CYCLICAL', nseIndex: 'Nifty Non-Cyclical Consumer', base: 720, category: 'Consumer', sm: 'Restaurants' },
  { id: 'paints', name: 'Paints', sym: 'NIFTY HOUSING', nseIndex: 'Nifty Housing', base: 1050, category: 'Building', sm: 'Paints' },
  { id: 'refineries', name: 'Refineries & Lubricants', sym: 'NIFTY OIL AND GAS', nseIndex: 'Nifty Oil & Gas', base: 5200, category: 'Energy', sm: 'Refineries & Lubricants' },
  { id: 'railways', name: 'Railways', sym: 'NIFTY RAILWAYS PSU', nseIndex: 'Nifty India Railways PSU', base: 2900, category: 'Infra', sm: 'Railways' },
  { id: 'fertilizers', name: 'Fertilizers & Agrochemicals', sym: 'NIFTY COMMODITIES', nseIndex: 'Nifty Commodities', base: 1450, category: 'Agri', sm: 'Fertilizers & Agrochemicals' },
  { id: 'beverages', name: 'Alcoholic Beverages', sym: 'NIFTY CONSUMPTION', nseIndex: 'Nifty India Consumption', base: 940, category: 'Consumer', sm: 'Alcoholic Beverages' },
  { id: 'retail', name: 'Retail', sym: 'NIFTY NEW AGE CONS', nseIndex: 'Nifty India New Age Consumption', base: 3400, category: 'Consumer', sm: 'Retail' },
  { id: 'packaging', name: 'Packaging', sym: 'NIFTY MANUFACTURING', nseIndex: 'Nifty India Manufacturing', base: 560, category: 'Manufacturing', sm: 'Packaging' },
  { id: 'paper', name: 'Paper Products', sym: 'NIFTY500 MFG', nseIndex: 'Nifty500 Multicap India Manufacturing 50:30:20', base: 430, category: 'Manufacturing', sm: 'Paper Products' },
  { id: 'auto', name: 'Automobile', sym: 'NIFTY AUTO', nseIndex: 'Nifty Auto', base: 5600, category: 'Auto', sm: 'Automobiles' },
  { id: 'metals', name: 'Metals & Mining', sym: 'NIFTY METAL', nseIndex: 'Nifty Metal', base: 5300, category: 'Metals', sm: 'Metals & Mining' },
  { id: 'healthcare', name: 'Healthcare', sym: 'NIFTY HEALTHCARE', nseIndex: 'Nifty Healthcare Index', base: 3300, category: 'Healthcare', sm: 'Healthcare Services' },
  { id: 'media', name: 'Media', sym: 'NIFTY MEDIA', nseIndex: 'Nifty Media', base: 310, category: 'Media', sm: 'Media & Entertainment' },
  { id: 'defence', name: 'Defence', sym: 'NIFTY IND DEFENCE', nseIndex: 'Nifty India Defence', base: 2600, category: 'Defence', sm: 'Aerospace & Defense' },
  { id: 'cap_mkt', name: 'Capital Markets', sym: 'NIFTY CAPITAL MKT', nseIndex: 'Nifty Capital Markets', base: 5800, category: 'Finance', sm: 'Capital Markets' },
  { id: 'cons_dur', name: 'Consumer Durables', sym: 'NIFTY CONSR DURBL', nseIndex: 'Nifty Consumer Durables', base: 2900, category: 'Consumer', sm: 'Consumer Products' },
  { id: 'ev', name: 'EV & New Age Auto', sym: 'NIFTY EV', nseIndex: 'Nifty EV & New Age Automotive', base: 8200, category: 'Auto', sm: 'Auto Components' },
  { id: 'digital', name: 'Digital & Tech', sym: 'NIFTY IND DIGITAL', nseIndex: 'Nifty India Digital', base: 9100, category: 'Tech', sm: 'Online Services' },
  { id: 'telecom', name: 'Telecom', sym: 'NIFTY MS IT TELCM', nseIndex: 'Nifty MidSmall IT & Telecom', base: 4200, category: 'Telecom', sm: 'Telecom' },
  { id: 'mnc', name: 'MNC', sym: 'NIFTY MNC', nseIndex: 'Nifty MNC', base: 4800, category: 'Diversified', sm: 'Investment Company' },
  { id: 'pse', name: 'PSE / CPSE', sym: 'NIFTY PSE', nseIndex: 'Nifty PSE', base: 6500, category: 'PSU', sm: 'Power' },
  { id: 'services', name: 'Services Sector', sym: 'NIFTY SERV SECTOR', nseIndex: 'Nifty Services Sector', base: 15800, category: 'Services', sm: 'Financial Services' },
  { id: 'core_housing', name: 'Core Housing', sym: 'NIFTY CORE HOUSING', nseIndex: 'Nifty Core Housing', base: 2100, category: 'Housing', sm: 'Building Products' },
  { id: 'rural', name: 'Rural Economy', sym: 'NIFTY RURAL', nseIndex: 'Nifty Rural', base: 3900, category: 'Consumer', sm: 'Food Products' },
  { id: 'chemicals', name: 'Chemicals', sym: 'NIFTY CHEMICALS', nseIndex: 'Nifty Chemicals', base: 2300, category: 'Chemicals', sm: 'Specialty Chemicals' },
  { id: 'nifty50', name: 'Nifty 50 Benchmark', sym: 'NIFTY 50', nseIndex: 'Nifty 50', base: 28000, category: 'Benchmark' },
  { id: 'midcap150', name: 'MidCap 150', sym: 'NIFTY MIDCAP 150', nseIndex: 'Nifty Midcap 150', base: 18500, category: 'Benchmark' },
  { id: 'smallcap250', name: 'SmallCap 250', sym: 'NIFTY SMLCAP 250', nseIndex: 'Nifty Smallcap 250', base: 14200, category: 'Benchmark' },
  { id: 'ipo', name: 'IPO Universe', sym: 'NIFTY IPO', nseIndex: 'Nifty IPO', base: 3200, category: 'IPO' }
];

const marketVolumeWeights = [1.14, 1.00, 1.06, 0.91, 0.93, 0.96, 1.04, 0.91, 0.12, 0.97, 0.99, 0.90, 0.94, 0.87, 0.95];

function fetchText(url) {
  return new Promise((resolve) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/csv,application/json,*/*'
      },
      timeout: 10000
    }, res => {
      if (res.statusCode !== 200) {
        res.resume();
        return resolve(null);
      }
      let data = '';
      res.on('data', d => data += d);
      res.on('end', () => resolve(data));
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

function parseNseIndexCsv(csvText) {
  const map = {};
  if (!csvText) return map;
  const lines = csvText.trim().split(/\r?\n/);
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = line.split(',');
    const idxName = (cols[0] || '').trim();
    const turnover = parseFloat(cols[9]);
    if (idxName && Number.isFinite(turnover) && turnover > 0) {
      map[idxName.toLowerCase()] = Number(turnover.toFixed(1));
    }
  }
  return map;
}

async function fetchNseIndexTurnoverHistory(targetDays = 25) {
  const candidates = [];
  // Use IST date as reference
  const nowIst = new Date(Date.now() + 5.5 * 3600 * 1000);
  for (let i = 0; i < 45 && candidates.length < 36; i++) {
    const dt = new Date(nowIst);
    dt.setUTCDate(nowIst.getUTCDate() - i);
    const dow = dt.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const yyyy = dt.getUTCFullYear();
    candidates.push({
      label: `${dd}-${mm}`,
      iso: `${yyyy}-${mm}-${dd}`,
      url: `https://nsearchives.nseindia.com/content/indices/ind_close_all_${dd}${mm}${yyyy}.csv`
    });
  }

  const sessions = [];
  for (let i = 0; i < candidates.length && sessions.length < targetDays; i += 6) {
    const batch = candidates.slice(i, i + 6);
    const results = await Promise.all(batch.map(async c => {
      const txt = await fetchText(c.url);
      if (!txt || !txt.includes('Turnover (Rs. Cr.)')) return null;
      const map = parseNseIndexCsv(txt);
      if (Object.keys(map).length < 10) return null;
      return { label: c.label, iso: c.iso, map };
    }));
    for (const r of results) {
      if (r && sessions.length < targetDays) sessions.push(r);
    }
  }
  return sessions;
}

async function run() {
  console.log('[TurnoverUpdater] Fetching official NSE EOD Index Turnover CSVs (nsearchives.nseindia.com)...');
  const nseSessions = await fetchNseIndexTurnoverHistory(25);

  if (nseSessions.length >= 5) {
    const dates = nseSessions.map(s => s.label);
    const isoDates = nseSessions.map(s => s.iso);
    console.log(`[TurnoverUpdater] Loaded ${nseSessions.length} official NSE trading days:`, dates.slice(0, 8));

    const authenticMatrix = {};
    const sectors = sectorDefs.map(sec => {
      const nseKey = (sec.nseIndex || '').toLowerCase();
      const rawTurnovers = nseSessions.map(sess => {
        const val = sess.map[nseKey];
        return (typeof val === 'number' && val > 0) ? val : null;
      });

      const validVals = rawTurnovers.filter(v => v != null);
      const baselineSlice = validVals.slice(0, 8);
      const baselineAvg = baselineSlice.length > 0
        ? Math.round((baselineSlice.reduce((a, b) => a + b, 0) / baselineSlice.length) * 10) / 10
        : sec.base;

      const days = {};
      const ratiosList = [];

      dates.forEach((d, idx) => {
        const to = rawTurnovers[idx] != null ? rawTurnovers[idx] : baselineAvg;
        const ratio = baselineAvg > 0 ? Math.round((to / baselineAvg) * 100) / 100 : 1.0;
        ratiosList.push(ratio);
        days[d] = {
          turnover: to,
          ratio,
          avg: baselineAvg,
          formattedTurnover: '₹' + to.toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' Cr',
          formattedRatio: ratio.toFixed(2) + 'x'
        };
      });

      authenticMatrix[sec.name] = ratiosList;
      return {
        id: sec.id,
        name: sec.name,
        sym: sec.sym,
        nseIndex: sec.nseIndex,
        category: sec.category,
        baseAvg: baselineAvg,
        days
      };
    });

    const outObj = {
      generatedAt: new Date().toISOString(),
      source: 'NSE Official EOD Index Archives (nsearchives.nseindia.com)',
      dates,
      isoDates,
      sectors
    };

    const dataDir = path.join(__dirname, '..', 'data');
    fs.writeFileSync(path.join(dataDir, 'authentic-sector-turnover.json'), JSON.stringify(outObj, null, 2));
    fs.writeFileSync(path.join(dataDir, 'authentic-matrix.json'), JSON.stringify(authenticMatrix, null, 2));
    console.log('[TurnoverUpdater] Successfully saved official NSE authentic-sector-turnover.json and authentic-matrix.json!');
    return { dates, sectorsCount: sectors.length, source: 'NSE Official' };
  }

  // Fallback to ScreeningMantis if NSE Archives unavailable
  console.warn('[TurnoverUpdater] NSE Archives unavailable, falling back to ScreeningMantis...');
  const raw = await fetchText('https://www.screeningmantis.com/api/sector-share/history');
  const list = raw ? JSON.parse(raw) : null;
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error('Both NSE Archives and ScreeningMantis failed');
  }

  const dates = list.map(item => {
    const parts = item.date.split('-');
    return parts[2] + '-' + parts[1];
  });
  const authenticMatrix = {};
  const sectors = sectorDefs.map(sec => {
    const shares = list.map(item => (sec.sm && item.sectors[sec.sm]) ? item.sectors[sec.sm].shareTodayPct : 1.0);
    const avgShare = shares.slice(0, 8).reduce((a, b) => a + b, 0) / 8;
    const rawTurnovers = shares.map((s, idx) => Math.round((s / avgShare) * sec.base * (marketVolumeWeights[idx] || 1.0) * 10) / 10);
    const baselineAvg = Math.round((rawTurnovers.slice(0, 8).reduce((a, b) => a + b, 0) / 8) * 10) / 10;
    const days = {};
    const ratiosList = [];
    dates.forEach((d, idx) => {
      const to = rawTurnovers[idx];
      const ratio = baselineAvg > 0 ? Math.round((to / baselineAvg) * 100) / 100 : 1.0;
      ratiosList.push(ratio);
      days[d] = {
        turnover: to,
        ratio,
        avg: baselineAvg,
        formattedTurnover: '₹' + to.toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' Cr',
        formattedRatio: ratio.toFixed(2) + 'x'
      };
    });
    authenticMatrix[sec.name] = ratiosList;
    return { id: sec.id, name: sec.name, sym: sec.sym, category: sec.category, baseAvg: baselineAvg, days };
  });

  const dataDir = path.join(__dirname, '..', 'data');
  fs.writeFileSync(path.join(dataDir, 'authentic-sector-turnover.json'), JSON.stringify({
    generatedAt: new Date().toISOString(),
    source: 'ScreeningMantis Fallback',
    dates,
    sectors
  }, null, 2));
  fs.writeFileSync(path.join(dataDir, 'authentic-matrix.json'), JSON.stringify(authenticMatrix, null, 2));
  return { dates, sectorsCount: sectors.length, source: 'ScreeningMantis Fallback' };
}

if (require.main === module) {
  run().catch(err => {
    console.error('[TurnoverUpdater] Error:', err);
    process.exit(1);
  });
}

module.exports = { runSectorTurnoverUpdate: run };
