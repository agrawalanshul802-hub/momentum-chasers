/**
 * Refresh Quarterly Financials & Earnings Dates from Yahoo Finance (100% Free, Zero Scraping)
 * Updates:
 *  - data/market-earnings.json (+ data/screeningmantis-earnings.json)
 *  - profit, rev, pe, pb, mcapCr, high52 in data/stocks-universe.json
 *
 * Uses a rotating batch cursor (default 450 stocks/run) so daily GitHub Actions runs
 * complete in ~45 seconds without Yahoo rate-limit blocks.
 */
const fs = require('fs');
const path = require('path');
const https = require('https');

function fetchText(url, headers = {}) {
  return new Promise((resolve) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        ...headers
      },
      timeout: 10000
    }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', () => resolve({ ok: false, status: 0, headers: {}, body: '' }));
    req.on('timeout', function () { this.destroy(); resolve({ ok: false, status: 0, headers: {}, body: '' }); });
  });
}

async function getYahooSession() {
  const cRes = await fetchText('https://fc.yahoo.com');
  const setCookie = cRes.headers['set-cookie'];
  const cookie = Array.isArray(setCookie) ? setCookie.map(s => s.split(';')[0]).join('; ') : '';
  if (!cookie) return null;
  const kRes = await fetchText('https://query1.finance.yahoo.com/v1/test/getcrumb', { Cookie: cookie });
  if (!kRes.ok || !kRes.body || kRes.body.includes('<')) return null;
  return { cookie, crumb: kRes.body.trim() };
}

async function fetchYahooSummary(sym, session) {
  const ticker = `${sym}.NS`;
  const modules = 'financialData,defaultKeyStatistics,calendarEvents,summaryDetail';
  const url = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(ticker)}?modules=${modules}&crumb=${encodeURIComponent(session.crumb)}`;
  const res = await fetchText(url, { Cookie: session.cookie });
  if (!res.ok) return null;
  try {
    const json = JSON.parse(res.body);
    const result = json?.quoteSummary?.result?.[0];
    if (!result) return null;
    const fin = result.financialData || {};
    const stats = result.defaultKeyStatistics || {};
    const cal = result.calendarEvents || {};
    const sum = result.summaryDetail || {};

    const earnGrowth = fin.earningsGrowth?.raw != null ? Number((fin.earningsGrowth.raw * 100).toFixed(1)) : null;
    const revGrowth = fin.revenueGrowth?.raw != null ? Number((fin.revenueGrowth.raw * 100).toFixed(1)) : null;
    const opMargin = fin.operatingMargins?.raw != null ? Number((fin.operatingMargins.raw * 100).toFixed(1)) : null;
    const pe = sum.trailingPE?.raw != null ? Number(sum.trailingPE.raw.toFixed(1)) : null;
    const pb = stats.priceToBook?.raw != null ? Number(stats.priceToBook.raw.toFixed(2)) : null;
    const mcapCr = sum.marketCap?.raw != null ? Math.round(sum.marketCap.raw / 1e7) : null;
    const high52 = sum.fiftyTwoWeekHigh?.raw != null ? Number(sum.fiftyTwoWeekHigh.raw.toFixed(2)) : null;

    let nextEarningsDate = null;
    const edArr = cal.earnings?.earningsDate;
    if (Array.isArray(edArr) && edArr[0]?.fmt) {
      nextEarningsDate = edArr[0].fmt;
    }

    return { earnGrowth, revGrowth, opMargin, pe, pb, mcapCr, high52, nextEarningsDate };
  } catch (_) {
    return null;
  }
}

async function main() {
  const args = process.argv.slice(2);
  let limit = 450;
  for (const a of args) {
    if (a.startsWith('--limit=')) limit = Math.max(50, parseInt(a.split('=')[1], 10) || 450);
  }

  const dataDir = path.join(__dirname, '..', 'data');
  const uPath = path.join(dataDir, 'stocks-universe.json');
  const ePath = path.join(dataDir, 'market-earnings.json');
  const sePath = path.join(dataDir, 'screeningmantis-earnings.json');
  const cursorPath = path.join(dataDir, 'earnings-sync-cursor.json');

  if (!fs.existsSync(uPath)) {
    console.log('stocks-universe.json not found; skipping.');
    return;
  }

  const session = await getYahooSession();
  if (!session) {
    console.warn('Could not establish Yahoo Finance session; skipping earnings sync cleanly.');
    return;
  }

  const uRaw = JSON.parse(fs.readFileSync(uPath, 'utf8'));
  const stocks = Array.isArray(uRaw) ? uRaw : (uRaw.stocks || []);
  let earningsMap = {};
  try {
    if (fs.existsSync(ePath)) earningsMap = JSON.parse(fs.readFileSync(ePath, 'utf8'));
  } catch (_) { earningsMap = {}; }

  let offset = 0;
  try {
    if (fs.existsSync(cursorPath)) {
      const c = JSON.parse(fs.readFileSync(cursorPath, 'utf8'));
      offset = Number(c.offset) || 0;
    }
  } catch (_) { offset = 0; }
  if (offset >= stocks.length) offset = 0;

  const slice = [];
  for (let i = 0; i < Math.min(limit, stocks.length); i++) {
    const idx = (offset + i) % stocks.length;
    slice.push({ idx, row: stocks[idx] });
  }
  const nextOffset = (offset + slice.length) % stocks.length;

  console.log(`Refreshing Yahoo Finance quarterly financials for ${slice.length} stocks (offset ${offset}/${stocks.length})...`);
  let updated = 0;
  const BATCH = 15;
  for (let i = 0; i < slice.length; i += BATCH) {
    const batch = slice.slice(i, i + BATCH);
    const results = await Promise.all(batch.map(item => fetchYahooSummary(item.row[0], session)));
    for (let j = 0; j < batch.length; j++) {
      const res = results[j];
      if (!res) continue;
      const row = batch[j].row;
      const sym = row[0];
      const meta = (row[8] && typeof row[8] === 'object') ? row[8] : (row[8] = {});

      if (res.earnGrowth !== null) meta.profit = res.earnGrowth;
      if (res.revGrowth !== null) meta.rev = res.revGrowth;
      if (res.opMargin !== null) meta.opMargin = res.opMargin;
      if (res.pe !== null && res.pe > 0) meta.pe = res.pe;
      if (res.pb !== null && res.pb > 0) meta.pb = res.pb;
      if (res.mcapCr !== null && res.mcapCr > 0) meta.mcapCr = res.mcapCr;
      if (res.high52 !== null && res.high52 > 0) meta.high52 = res.high52;

      if (res.nextEarningsDate) {
        if (!earningsMap[sym] || typeof earningsMap[sym] !== 'object') {
          earningsMap[sym] = { date: res.nextEarningsDate, pastDate: null, priorChange: null, dayChange: null, nextChange: null };
        } else {
          earningsMap[sym].date = res.nextEarningsDate;
        }
      }
      updated++;
    }
  }

  if (updated > 0) {
    fs.writeFileSync(uPath, JSON.stringify(uRaw), 'utf8');
    const eStr = JSON.stringify(earningsMap, null, 2);
    fs.writeFileSync(ePath, eStr, 'utf8');
    if (fs.existsSync(sePath)) fs.writeFileSync(sePath, eStr, 'utf8');
  }
  fs.writeFileSync(cursorPath, JSON.stringify({ offset: nextOffset, total: stocks.length, lastRun: new Date().toISOString() }, null, 2) + '\n', 'utf8');
  console.log(`✓ Updated ${updated}/${slice.length} stocks. Next cursor offset: ${nextOffset}.`);
}

main().catch((err) => {
  console.error('Earnings sync warning:', err.message);
  process.exit(0); // Non-fatal so EOD pipeline never fails on partial Yahoo hiccups
});
