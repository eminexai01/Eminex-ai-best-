-- Eminex AI PostgreSQL / Supabase Reference Migration Schema
-- Normalized tables with Row Level Security (RLS) policies enforcing strict tenant isolation.

create extension if not exists "pgcrypto";

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text not null default '',
  role text not null default 'user' check (role in ('user', 'admin', 'super_admin')),
  onboarding_completed boolean not null default false,
  preferences jsonb not null default '{"theme":"dark","aiTone":"strategic","includeBusinessMemory":true}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.businesses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.business_profiles (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null unique references public.businesses(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  company_name text not null default '',
  industry text not null default '',
  location text not null default '',
  business_stage text not null default '',
  business_model text not null default '',
  target_market text not null default '',
  products_services text not null default '',
  goals_summary text not null default '',
  challenges_summary text not null default '',
  team_size text not null default '',
  maturity text not null default '',
  description text not null default '',
  additional_context text not null default '',
  health_dimensions jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  category text not null default 'counselor',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  provider text,
  model text,
  created_at timestamptz not null default now()
);

create table if not exists public.saved_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  source_type text not null,
  title text not null,
  content text not null,
  tags text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists public.business_diagnoses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  problem_statement text not null,
  structured_output jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists public.strategies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  category text not null,
  title text not null,
  objective text not null,
  current_situation text not null,
  target_outcome text not null,
  assumptions jsonb not null default '[]'::jsonb,
  key_actions jsonb not null default '[]'::jsonb,
  resources jsonb not null default '[]'::jsonb,
  risks jsonb not null default '[]'::jsonb,
  metrics jsonb not null default '[]'::jsonb,
  timeline text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.action_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  strategy_id uuid references public.strategies(id) on delete set null,
  domain text not null default 'general',
  task text not null,
  description text not null default '',
  priority text not null check (priority in ('High', 'Medium', 'Low')),
  owner text not null default '',
  deadline text not null default '',
  status text not null check (status in ('Not started', 'In progress', 'Completed', 'Blocked')),
  notes text not null default '',
  kpi text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  category text not null,
  title text not null,
  unit text not null default '',
  target_value numeric not null default 0,
  current_value numeric not null default 0,
  deadline text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  file_name text not null,
  mime_type text not null,
  size_bytes integer not null,
  content_text text not null,
  analysis jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles(id) on delete cascade,
  tier text not null default 'FREE' check (tier in ('FREE', 'PRO', 'BUSINESS', 'PROFESSIONAL', 'ENTERPRISE')),
  status text not null default 'active',
  billing_cycle text not null default 'monthly',
  provider text not null default 'flutterwave',
  provider_reference text,
  updated_at timestamptz not null default now()
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  tx_ref text not null unique,
  amount_usd numeric not null,
  tier text not null,
  status text not null,
  raw_webhook_verified boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  feature text not null,
  provider text not null,
  model text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  subscription_tier text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  type text not null,
  title text not null,
  message text not null,
  read boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references public.profiles(id) on delete set null,
  event text not null,
  detail text not null,
  ip text,
  created_at timestamptz not null default now()
);

-- Enable Row Level Security across all tables
alter table public.profiles enable row level security;
alter table public.businesses enable row level security;
alter table public.business_profiles enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.saved_items enable row level security;
alter table public.business_diagnoses enable row level security;
alter table public.strategies enable row level security;
alter table public.action_plans enable row level security;
alter table public.goals enable row level security;
alter table public.documents enable row level security;
alter table public.subscriptions enable row level security;
alter table public.payments enable row level security;
alter table public.ai_usage enable row level security;
alter table public.notifications enable row level security;
alter table public.audit_logs enable row level security;

-- Tenant-isolation policies (users access only their own records)
create policy "Users select own profile" on public.profiles for select using (auth.uid() = id);
create policy "Users update own profile" on public.profiles for update using (auth.uid() = id);
create policy "Users manage own businesses" on public.businesses for all using (auth.uid() = owner_id);
create policy "Users manage own business_profiles" on public.business_profiles for all using (auth.uid() = user_id);
create policy "Users manage own conversations" on public.conversations for all using (auth.uid() = user_id);
create policy "Users manage own messages" on public.messages for all using (auth.uid() = user_id);
create policy "Users manage own saved_items" on public.saved_items for all using (auth.uid() = user_id);
create policy "Users manage own diagnoses" on public.business_diagnoses for all using (auth.uid() = user_id);
create policy "Users manage own strategies" on public.strategies for all using (auth.uid() = user_id);
create policy "Users manage own action_plans" on public.action_plans for all using (auth.uid() = user_id);
create policy "Users manage own goals" on public.goals for all using (auth.uid() = user_id);
create policy "Users manage own documents" on public.documents for all using (auth.uid() = user_id);
create policy "Users read own subscriptions" on public.subscriptions for select using (auth.uid() = user_id);
create policy "Users read own payments" on public.payments for select using (auth.uid() = user_id);
create policy "Users read own ai_usage" on public.ai_usage for select using (auth.uid() = user_id);
create policy "Users manage own notifications" on public.notifications for all using (auth.uid() = user_id);
-- audit_logs has no public user policy; readable only via service-role / server-side admin endpoints.
