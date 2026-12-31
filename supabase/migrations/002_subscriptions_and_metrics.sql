-- Eminex AI Additive Production Migration 002
-- Safe additive upgrades for Starter tier, full subscription/payment lifecycle,
-- webhook idempotency, account suspension, and customer engagement analytics.
-- Preserves all existing tables and customer records.

-- 1. Profiles: add account suspension & activity counters
alter table public.profiles
  add column if not exists account_status text not null default 'active' check (account_status in ('active', 'deactivated')),
  add column if not exists login_count integer not null default 0,
  add column if not exists last_login_at timestamptz,
  add column if not exists last_active_at timestamptz;

-- 2. Subscriptions: add STARTER tier & extended lifecycle tracking
alter table public.subscriptions
  drop constraint if exists subscriptions_tier_check;

alter table public.subscriptions
  add constraint subscriptions_tier_check
    check (tier in ('FREE', 'STARTER', 'PRO', 'BUSINESS', 'PROFESSIONAL', 'ENTERPRISE'));

alter table public.subscriptions
  add column if not exists flw_customer_ref text,
  add column if not exists tx_ref text,
  add column if not exists subscription_ref text,
  add column if not exists start_date timestamptz,
  add column if not exists renewal_date timestamptz,
  add column if not exists grace_period_ends_at timestamptz,
  add column if not exists cancellation_date timestamptz,
  add column if not exists created_at timestamptz not null default now();

-- 3. Payments: add transaction metadata, currency, invoice/receipt, failure reasons
alter table public.payments
  add column if not exists flw_transaction_id text,
  add column if not exists billing_cycle text not null default 'monthly',
  add column if not exists currency text not null default 'USD',
  add column if not exists failure_reason text,
  add column if not exists invoice_number text not null default '',
  add column if not exists receipt_url text,
  add column if not exists verified_at timestamptz;

-- 4. Webhook idempotency table
create table if not exists public.processed_webhook_events (
  event_key text primary key,
  provider text not null default 'flutterwave',
  processed_at timestamptz not null default now()
);

alter table public.processed_webhook_events enable row level security;
-- No public client policy; strictly server/service-role managed.

-- 5. Analytics events table for accurate DAU/WAU/MAU and retention metrics
create table if not exists public.analytics_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  event text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.analytics_events enable row level security;

-- 6. Performance indexes for customer queries, admin metrics, and payment lookups
create index if not exists idx_profiles_created_at on public.profiles (created_at desc);
create index if not exists idx_profiles_last_active on public.profiles (last_active_at desc);
create index if not exists idx_subscriptions_status on public.subscriptions (status, tier);
create index if not exists idx_payments_user_created on public.payments (user_id, created_at desc);
create index if not exists idx_payments_status on public.payments (status, raw_webhook_verified);
create index if not exists idx_ai_usage_user_created on public.ai_usage (user_id, created_at desc);
create index if not exists idx_analytics_events_created on public.analytics_events (created_at desc, event);
create index if not exists idx_audit_logs_created on public.audit_logs (created_at desc);
