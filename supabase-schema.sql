-- Momentum Chasers — Unified Supabase PostgreSQL Schema
-- Paste and run this once in Supabase Dashboard -> SQL Editor

create table if not exists mc_users (
  id text primary key,
  email text,
  name text,
  provider text,
  created_at timestamptz default now(),
  last_sign_in_at timestamptz
);

create table if not exists mc_purchases (
  id text primary key,
  email text,
  mobile text,
  user_name text,
  tier_key text,
  plan_tier text,
  amount numeric default 0,
  status text,
  utr text,
  tx_ref text,
  secret_pin text,
  device_lock text,
  issued_at text,
  expires_at text,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz default now()
);

create table if not exists mc_waitlist (
  email text primary key,
  source text default 'coming-soon',
  created_at timestamptz default now()
);

create table if not exists mc_feedback (
  id text primary key,
  email text,
  rating integer,
  category text,
  message text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz default now()
);

create table if not exists mc_user_preferences (
  user_key text primary key,
  watchlist jsonb not null default '[]'::jsonb,
  alerts jsonb not null default '[]'::jsonb,
  theme text default 'midnight',
  screener_cols jsonb not null default '{}'::jsonb,
  updated_at timestamptz default now()
);

create table if not exists mc_kv_config (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz default now()
);
