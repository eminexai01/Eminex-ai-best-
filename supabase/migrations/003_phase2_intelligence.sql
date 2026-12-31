-- Eminex AI Phase 2 Additive Migration 003
-- Adds expanded Business Memory columns, DE Global authorization,
-- structured Knowledge Base (public/private isolation), Image Intelligence,
-- Business Performance Metrics, Competitors, Market Research, and Social Intelligence.
-- Safe and non-destructive; preserves all existing tables and data.

-- 1. Expand profiles & business_profiles
alter table public.profiles
  add column if not exists deglobal_authorized boolean not null default false;

alter table public.business_profiles
  add column if not exists competitors_summary text not null default '',
  add column if not exists marketing_strategy text not null default '',
  add column if not exists strengths text not null default '',
  add column if not exists weaknesses text not null default '',
  add column if not exists opportunities text not null default '',
  add column if not exists priorities text not null default '';

-- 2. Expand documents metadata
alter table public.documents
  add column if not exists file_type text not null default '',
  add column if not exists extracted_metrics jsonb not null default '[]'::jsonb,
  add column if not exists actionable_recommendations jsonb not null default '[]'::jsonb;

-- 3. Image Vision Intelligence
create table if not exists public.image_analyses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  file_name text not null,
  mime_type text not null,
  size_bytes integer not null default 0,
  image_data_url text not null default '',
  analysis_goal text not null default '',
  visible_observations jsonb not null default '[]'::jsonb,
  what_i_found text not null default '',
  why_it_matters text not null default '',
  recommended_actions jsonb not null default '[]'::jsonb,
  missing_context jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.image_analyses enable row level security;
create policy "Users manage own image analyses"
  on public.image_analyses for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 4. Real Business Performance Metrics
create table if not exists public.business_metrics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  period date not null,
  granularity text not null default 'monthly' check (granularity in ('daily', 'weekly', 'monthly', 'yearly')),
  revenue numeric,
  expenses numeric,
  profit numeric,
  sales_count integer,
  leads_count integer,
  customers_count integer,
  conversion_rate_pct numeric,
  marketing_spend numeric,
  social_engagement integer,
  notes text not null default '',
  source text not null default 'manual' check (source in ('manual', 'csv_import')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.business_metrics enable row level security;
create policy "Users manage own business metrics"
  on public.business_metrics for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 5. Competitor Intelligence
create table if not exists public.competitors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  website_or_handle text not null default '',
  products_services text not null default '',
  positioning text not null default '',
  target_audience text not null default '',
  marketing_channels text not null default '',
  social_presence text not null default '',
  strengths text not null default '',
  weaknesses text not null default '',
  latest_ai_comparison jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.competitors enable row level security;
create policy "Users manage own competitors"
  on public.competitors for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 6. Market Research Briefs
create table if not exists public.market_research (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  query text not null,
  sector text not null default '',
  region text not null default '',
  verified_information jsonb not null default '[]'::jsonb,
  ai_analysis jsonb not null default '[]'::jsonb,
  ai_estimates_and_forecasts jsonb not null default '[]'::jsonb,
  key_opportunities jsonb not null default '[]'::jsonb,
  key_risks jsonb not null default '[]'::jsonb,
  recommended_next_steps jsonb not null default '[]'::jsonb,
  sources jsonb not null default '[]'::jsonb,
  grounding_used boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.market_research enable row level security;
create policy "Users manage own market research"
  on public.market_research for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 7. Social Connections & Content Calendar Posts
create table if not exists public.social_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  platform text not null check (platform in ('facebook', 'instagram', 'linkedin', 'x')),
  account_handle text not null default '',
  display_name text not null default '',
  account_id text not null default '',
  status text not null default 'connected' check (status in ('connected', 'disconnected', 'error')),
  access_token_encrypted text not null default '',
  refresh_token_encrypted text not null default '',
  followers integer,
  reach integer,
  impressions integer,
  engagement_rate_pct numeric,
  likes integer,
  comments integer,
  shares integer,
  clicks integer,
  video_views integer,
  sync_note text not null default '',
  connected_at timestamptz not null default now(),
  last_synced_at timestamptz
);

alter table public.social_connections enable row level security;
create policy "Users view own social connections"
  on public.social_connections for select
  using (auth.uid() = user_id);

create table if not exists public.social_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  platform text not null check (platform in ('facebook', 'instagram', 'linkedin', 'x')),
  title text not null,
  content text not null,
  purpose text not null default '',
  campaign_goal text not null default '',
  scheduled_for text not null default '',
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'published', 'publish_failed')),
  external_post_id text,
  error_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.social_posts enable row level security;
create policy "Users manage own social posts"
  on public.social_posts for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 8. DE Global Structured Knowledge Base (Strict Public vs Private Isolation)
create table if not exists public.deglobal_knowledge_items (
  id uuid primary key default gen_random_uuid(),
  organization text not null default 'de_global',
  division text not null,
  category text not null,
  title text not null,
  content text not null,
  tags jsonb not null default '[]'::jsonb,
  visibility text not null default 'private' check (visibility in ('public', 'private')),
  source_type text not null default 'text' check (source_type in ('text', 'document', 'image')),
  attachments jsonb not null default '[]'::jsonb,
  created_by_user_id text not null default 'system',
  updated_by_user_id text not null default 'system',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.deglobal_knowledge_items enable row level security;
-- Public visitors can read only explicitly public entries; private entries require authorized server/admin role.
create policy "Public read approved DE Global knowledge"
  on public.deglobal_knowledge_items for select
  using (visibility = 'public');

create index if not exists idx_business_metrics_user_period on public.business_metrics (user_id, period asc);
create index if not exists idx_deglobal_kb_visibility on public.deglobal_knowledge_items (visibility, division, category);
