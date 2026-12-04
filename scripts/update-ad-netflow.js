const https = require('https');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function fetchBuffer(url) {
  return new Promise((resolve) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': '*/*'
      },
      timeout: 12000
    }, res => {
      if (res.statusCode !== 200) {
        res.resume();
        return resolve(null);
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

// Pure-Node single-entry ZIP extractor using Central Directory (handles bit-3 data descriptor)
function unzipFirstFile(zipBuf) {
  if (!zipBuf || zipBuf.length < 30) return null;
  // Locate End of Central Directory (PK\x05\x06)
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= Math.max(0, zipBuf.length - 65558); i--) {
    if (zipBuf[i] === 0x50 && zipBuf[i + 1] === 0x4b && zipBuf[i + 2] === 0x05 && zipBuf[i + 3] === 0x06) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset !== -1) {
    const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
    if (cdOffset + 46 <= zipBuf.length && zipBuf.readUInt32LE(cdOffset) === 0x02014b50) {
      const method = zipBuf.readUInt16LE(cdOffset + 10);
      const compSize = zipBuf.readUInt32LE(cdOffset + 20);
      const localHdrOffset = zipBuf.readUInt32LE(cdOffset + 42);
      const fnameLen = zipBuf.readUInt16LE(localHdrOffset + 26);
      const extraLen = zipBuf.readUInt16LE(localHdrOffset + 28);
      const dataStart = localHdrOffset + 30 + fnameLen + extraLen;
      const compSlice = zipBuf.subarray(dataStart, dataStart + compSize);
      if (method === 0) return compSlice.toString('utf8');
      if (method === 8) return zlib.inflateRawSync(compSlice).toString('utf8');
    }
  }
  return null;
}

function parseBhavcopyCsv(csvText, allowedSet) {
  const map = {};
  if (!csvText) return map;
  const lines = csvText.trim().split(/\r?\n/);
  if (lines.length < 2) return map;
  const hdr = lines[0].split(',').map(h => h.trim());
  const idxSym = hdr.indexOf('TckrSymb');
  const idxSrs = hdr.indexOf('SctySrs');
  const idxCls = hdr.indexOf('ClsPric');
  const idxPrev = hdr.indexOf('PrvsClsgPric');
  if (idxSym < 0 || idxCls < 0 || idxPrev < 0) return map;

  const validSeries = new Set(['EQ', 'BE', 'SM', 'ST', 'BZ']);
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    const srs = idxSrs >= 0 ? (cols[idxSrs] || '').trim() : 'EQ';
    if (!validSeries.has(srs)) continue;
    const sym = (cols[idxSym] || '').trim().toUpperCase();
    if (!sym) continue;
    if (allowedSet && !allowedSet.has(sym)) continue;
    const cls = parseFloat(cols[idxCls]);
    const prev = parseFloat(cols[idxPrev]);
    if (!Number.isFinite(cls) || !Number.isFinite(prev) || prev <= 0) continue;
    // Prefer EQ series if symbol already recorded
    if (map[sym] && srs !== 'EQ') continue;
    const chgPct = Number((((cls - prev) / prev) * 100).toFixed(2));
    map[sym] = [Number(cls.toFixed(2)), chgPct];
  }
  return map;
}

async function runAdNetFlowUpdate(targetDays = 21) {
  console.log('[AdNetFlowUpdater] Fetching official NSE Equity Bhavcopy archives (last 21 trading days)...');

  // Build allowed symbol set from data/stocks-universe.json to keep JSON lean & fast
  let allowedSet = null;
  try {
    const uniPath = path.join(__dirname, '..', 'data', 'stocks-universe.json');
    if (fs.existsSync(uniPath)) {
      const uni = JSON.parse(fs.readFileSync(uniPath, 'utf8'));
      const arr = Array.isArray(uni) ? uni : (uni.stocks || []);
      if (arr.length > 100) {
        allowedSet = new Set(arr.map(x => String(Array.isArray(x) ? x[0] : (x.symbol || '')).toUpperCase()).filter(Boolean));
        // Common ticker aliases used in sector constituents
        allowedSet.add('LTF');
        allowedSet.add('TMPV');
        allowedSet.add('ETERNAL');
      }
    }
  } catch (e) { }

  const candidates = [];
  const nowIst = new Date(Date.now() + 5.5 * 3600 * 1000);
  for (let i = 0; i < 40 && candidates.length < 32; i++) {
    const dt = new Date(nowIst);
    dt.setUTCDate(nowIst.getUTCDate() - i);
    const dow = dt.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const yyyy = dt.getUTCFullYear();
    candidates.push({
      iso: `${yyyy}-${mm}-${dd}`,
      url: `https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_${yyyy}${mm}${dd}_F_0000.csv.zip`
    });
  }

  const sessions = [];
  for (let i = 0; i < candidates.length && sessions.length < targetDays; i += 5) {
    const batch = candidates.slice(i, i + 5);
    const resList = await Promise.all(batch.map(async c => {
      try {
        const buf = await fetchBuffer(c.url);
        if (!buf) return null;
        const csv = unzipFirstFile(buf);
        const quotes = parseBhavcopyCsv(csv, allowedSet);
        if (Object.keys(quotes).length < 200) return null;
        return { iso: c.iso, quotes };
      } catch (e) {
        return null;
      }
    }));
    for (const r of resList) {
      if (r && sessions.length < targetDays) sessions.push(r);
    }
  }

  if (sessions.length < 5) {
    throw new Error(`Only ${sessions.length} Bhavcopy sessions fetched from NSE`);
  }

  const dates = sessions.map(s => s.iso);
  const quotesByDate = {};
  for (const s of sessions) {
    quotesByDate[s.iso] = s.quotes;
  }

  const outPath = path.join(__dirname, '..', 'data', 'ad-netflow-history.json');
  fs.writeFileSync(outPath, JSON.stringify({
    generatedAt: new Date().toISOString(),
    source: 'NSE Official Equity Bhavcopy (nsearchives.nseindia.com)',
    dates,
    quotesByDate
  }), 'utf8');

  const sizeKb = Math.round(fs.statSync(outPath).size / 1024);
  console.log(`[AdNetFlowUpdater] Saved ${dates.length} trading days (${sizeKb} KB) to data/ad-netflow-history.json (Latest: ${dates[0]}).`);
  return { dates, sizeKb };
}

if (require.main === module) {
  runAdNetFlowUpdate(21).catch(err => {
    console.error('[AdNetFlowUpdater] Error:', err);
    process.exit(1);
  });
}

module.exports = { runAdNetFlowUpdate };
