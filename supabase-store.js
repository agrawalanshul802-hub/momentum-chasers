/**
 * Unified Supabase & Clerk Sync Layer (Zero external npm dependencies)
 * Automatically syncs all app data (Users, Purchases, Waitlist, Coupons, Ideas,
 * Gateway Settings, Feedback, Launch Settings, and User Preferences) to Supabase
 * whenever SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are configured.
 */

function getSupabaseConfig() {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || '').trim();
  return { url, key, enabled: Boolean(url && key) };
}

async function supabaseFetch(pathWithQuery, options = {}) {
  const cfg = getSupabaseConfig();
  if (!cfg.enabled) return null;
  const headers = {
    'apikey': cfg.key,
    'Authorization': `Bearer ${cfg.key}`,
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };
  const res = await fetch(`${cfg.url}/rest/v1/${pathWithQuery}`, {
    ...options,
    headers
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Supabase ${res.status}: ${errText.slice(0, 180)}`);
  }
  const text = await res.text().catch(() => '');
  return text ? JSON.parse(text) : null;
}

async function upsertRows(table, rows, onConflict = 'id') {
  const cfg = getSupabaseConfig();
  if (!cfg.enabled || !Array.isArray(rows) || rows.length === 0) return;
  try {
    await supabaseFetch(`${table}?on_conflict=${encodeURIComponent(onConflict)}`, {
      method: 'POST',
      headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(rows)
    });
  } catch (e) {
    console.warn(`[Supabase] upsert ${table} notice:`, e.message);
  }
}

async function selectAll(table) {
  const cfg = getSupabaseConfig();
  if (!cfg.enabled) return null;
  try {
    return await supabaseFetch(`${table}?select=*`, { method: 'GET' });
  } catch (e) {
    console.warn(`[Supabase] select ${table} notice:`, e.message);
    return null;
  }
}

async function syncKv(key, value) {
  return upsertRows('mc_kv_config', [{
    key: String(key),
    value: value ?? {},
    updated_at: new Date().toISOString()
  }], 'key');
}

async function syncPurchases(list) {
  const cfg = getSupabaseConfig();
  if (!cfg.enabled || !Array.isArray(list)) return;
  const rows = list.filter(p => p && p.id).map(p => ({
    id: String(p.id),
    email: p.email ? String(p.email).toLowerCase() : null,
    mobile: p.mobile ? String(p.mobile) : null,
    user_name: p.userName ? String(p.userName) : null,
    tier_key: p.tierKey ? String(p.tierKey) : null,
    plan_tier: p.planTier ? String(p.planTier) : null,
    amount: Number(p.amount) || 0,
    status: p.status ? String(p.status) : null,
    utr: p.utr ? String(p.utr) : null,
    tx_ref: p.txRef ? String(p.txRef) : null,
    secret_pin: p.secretPin ? String(p.secretPin) : null,
    device_lock: p.deviceLock ? String(p.deviceLock) : null,
    issued_at: p.issuedAt ? String(p.issuedAt) : null,
    expires_at: p.expiresAt ? String(p.expiresAt) : null,
    payload: p,
    updated_at: new Date().toISOString()
  }));
  if (rows.length > 0) await upsertRows('mc_purchases', rows, 'id');
  // Prune deleted records in Supabase
  try {
    const existing = await selectAll('mc_purchases');
    if (Array.isArray(existing)) {
      const keepIds = new Set(rows.map(r => r.id));
      for (const row of existing) {
        if (row.id && !keepIds.has(String(row.id))) {
          await supabaseFetch(`mc_purchases?id=eq.${encodeURIComponent(String(row.id))}`, { method: 'DELETE' });
        }
      }
    }
  } catch (_) { }
}

async function syncWaitlist(list) {
  if (!Array.isArray(list) || list.length === 0) return;
  const rows = list
    .map(w => typeof w === 'string' ? { email: w } : w)
    .filter(w => w && w.email)
    .map(w => ({
      email: String(w.email).trim().toLowerCase(),
      source: String(w.source || 'coming-soon'),
      created_at: w.createdAt || new Date().toISOString()
    }));
  if (rows.length > 0) await upsertRows('mc_waitlist', rows, 'email');
}

async function syncFeedback(list) {
  if (!Array.isArray(list) || list.length === 0) return;
  const rows = list.filter(f => f && (f.id || f.createdAt)).map((f, idx) => ({
    id: String(f.id || `fb_${idx}_${Date.now()}`),
    email: f.email ? String(f.email).toLowerCase() : null,
    rating: Number(f.rating) || null,
    category: f.category ? String(f.category) : null,
    message: f.message ? String(f.message) : null,
    payload: f,
    created_at: f.createdAt || new Date().toISOString()
  }));
  if (rows.length > 0) await upsertRows('mc_feedback', rows, 'id');
}

async function syncUserPref(userKey, pref) {
  if (!userKey || !pref) return;
  await upsertRows('mc_user_preferences', [{
    user_key: String(userKey).toLowerCase(),
    watchlist: Array.isArray(pref.watchlist) ? pref.watchlist : [],
    alerts: Array.isArray(pref.alerts) ? pref.alerts : [],
    theme: String(pref.theme || 'midnight'),
    screener_cols: pref.screenerCols || {},
    updated_at: new Date().toISOString()
  }], 'user_key');
}

async function fetchClerkUsers() {
  const secret = (process.env.CLERK_SECRET_KEY || '').trim();
  if (!secret) return [];
  const res = await fetch('https://api.clerk.com/v1/users?limit=100&order_by=-created_at', {
    headers: { 'Authorization': `Bearer ${secret}` }
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Clerk API ${res.status}: ${errText.slice(0, 140)}`);
  }
  const raw = await res.json();
  const list = Array.isArray(raw) ? raw : (Array.isArray(raw.data) ? raw.data : []);
  const users = list.map(u => {
    const primaryEmailObj = (u.email_addresses || []).find(e => e.id === u.primary_email_address_id) || (u.email_addresses || [])[0];
    const email = primaryEmailObj ? String(primaryEmailObj.email_address || '').toLowerCase() : '';
    const fullName = [u.first_name, u.last_name].filter(Boolean).join(' ').trim() || u.username || (email ? email.split('@')[0] : 'User');
    const ext = (u.external_accounts || [])[0];
    const provider = ext ? (ext.provider || 'oauth') : 'email';
    return {
      id: String(u.id),
      email,
      name: fullName,
      provider: String(provider).replace(/^oauth_/, ''),
      createdAt: u.created_at ? new Date(u.created_at).toISOString() : null,
      lastSignInAt: u.last_sign_in_at ? new Date(u.last_sign_in_at).toISOString() : null
    };
  });
  if (users.length > 0) {
    upsertRows('mc_users', users.map(u => ({
      id: u.id,
      email: u.email,
      name: u.name,
      provider: u.provider,
      created_at: u.createdAt || new Date().toISOString(),
      last_sign_in_at: u.lastSignInAt || null
    })), 'id').catch(() => { });
  }
  return users;
}

module.exports = {
  getSupabaseConfig,
  selectAll,
  syncKv,
  syncPurchases,
  syncWaitlist,
  syncFeedback,
  syncUserPref,
  fetchClerkUsers
};
