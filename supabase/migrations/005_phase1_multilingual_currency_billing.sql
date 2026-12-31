-- Eminex AI Phase 1 Core Expansion Migration 005
-- Non-destructive additive schema supporting:
-- - Multilingual preferences (language, custom_language), country & preferred_currency
-- - Modular multi-currency billing fields (canonical USD price, transaction currency, fees, tax, refund_status)
-- - Visual Studio structured flyer metadata

-- 1. Extend profiles for multilingual & international settings
alter table public.profiles
  add column if not exists preferred_language text not null default 'en',
  add column if not exists custom_language text not null default '',
  add column if not exists country text not null default 'NG',
  add column if not exists preferred_currency text not null default 'USD';

-- 2. Extend subscriptions for canonical USD vs local transaction currency
alter table public.subscriptions
  add column if not exists canonical_usd_price numeric(10, 2),
  add column if not exists transaction_currency text not null default 'USD',
  add column if not exists country text not null default 'NG';

-- 3. Extend payments for itemized processing fee, tax, currency & refund tracking
alter table public.payments
  add column if not exists canonical_usd_price numeric(10, 2),
  add column if not exists transaction_currency text not null default 'USD',
  add column if not exists amount_charged numeric(12, 2),
  add column if not exists processing_fee numeric(12, 2) not null default 0,
  add column if not exists applicable_tax numeric(12, 2) not null default 0,
  add column if not exists total_payable numeric(12, 2),
  add column if not exists payment_provider text not null default 'flutterwave',
  add column if not exists refund_status text not null default 'none' check (refund_status in ('none', 'partial', 'refunded')),
  add column if not exists country text not null default 'NG';

-- 4. Extend generated_visuals with flyer copy fields
alter table public.generated_visuals
  add column if not exists headline text not null default '',
  add column if not exists subheadline text not null default '',
  add column if not exists value_points jsonb not null default '[]'::jsonb,
  add column if not exists cta_text text not null default '';

create index if not exists idx_payments_currency_country on public.payments (transaction_currency, country, created_at desc);
create index if not exists idx_profiles_language_country on public.profiles (preferred_language, country);
