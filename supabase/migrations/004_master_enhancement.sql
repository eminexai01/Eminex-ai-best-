-- Eminex AI Master Product Enhancement Migration 004
-- Non-destructive additive schema supporting:
-- - Google OAuth & Verified Phone Identity Trust
-- - Enhanced Diagnosis Causes, Solutions & Visual Recommendations
-- - Social Analysis Reports (Confirmed Data vs AI Inferences)
-- - Brand Kits & Generated Visual Studio Assets
-- - Dedicated Feedback Center & Inline AI Response Feedback

-- 1. Expand profiles for Google/Gmail login & verified phone status
alter table public.profiles
  add column if not exists google_sub text not null default '',
  add column if not exists avatar_url text not null default '',
  add column if not exists verified_phone text not null default '',
  add column if not exists phone_verified_at timestamptz,
  add column if not exists auth_providers jsonb not null default '["password"]'::jsonb;

-- 2. Expand diagnoses for working/weak breakdown, hypotheses, multiple solutions, visual recommendation
alter table public.diagnoses
  add column if not exists working_areas jsonb not null default '[]'::jsonb,
  add column if not exists weak_areas jsonb not null default '[]'::jsonb,
  add column if not exists causes_with_hypotheses jsonb not null default '[]'::jsonb,
  add column if not exists solutions jsonb not null default '[]'::jsonb,
  add column if not exists visual_recommendation jsonb;

-- 3. Expand social_connections for verification method & AI analysis report
alter table public.social_connections
  add column if not exists verification_method text not null default 'oauth',
  add column if not exists profile_url text not null default '',
  add column if not exists latest_analysis jsonb;

-- 4. User Brand Kits
create table if not exists public.brand_kits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles(id) on delete cascade,
  brand_name text not null default '',
  tagline text not null default '',
  primary_color text not null default '#2563EB',
  secondary_color text not null default '#0F172A',
  accent_color text not null default '#10B981',
  style_preference text not null default 'Modern executive & clean contrast',
  contact_info text not null default '',
  logo_data_url text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.brand_kits enable row level security;
create policy "Users manage own brand kit"
  on public.brand_kits for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 5. Generated Visual Studio Assets
create table if not exists public.generated_visuals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  category text not null,
  platform_preset text not null default 'General',
  aspect_ratio text not null default '1:1',
  user_prompt text not null,
  refined_prompt text not null,
  image_data_url text not null,
  mime_type text not null default 'image/png',
  include_logo boolean not null default false,
  diagnosis_id uuid references public.diagnoses(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.generated_visuals enable row level security;
create policy "Users manage own generated visuals"
  on public.generated_visuals for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 6. Dedicated Feedback Center
create table if not exists public.feedback_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  user_email text not null,
  user_name text not null,
  category text not null,
  feature_area text not null default 'General',
  page_context text not null default '',
  title text not null,
  description text not null,
  rating integer,
  attachment_name text,
  attachment_data_url text,
  status text not null default 'new' check (status in ('new', 'reviewing', 'in_progress', 'resolved', 'closed')),
  priority text not null default 'medium' check (priority in ('critical', 'high', 'medium', 'low')),
  admin_notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.feedback_items enable row level security;
create policy "Users insert and view own feedback"
  on public.feedback_items for select
  using (auth.uid() = user_id);
create policy "Users create own feedback"
  on public.feedback_items for insert
  with check (auth.uid() = user_id);

-- 7. Inline AI Response Feedback
create table if not exists public.response_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  conversation_id uuid not null,
  message_id uuid not null,
  rating text not null check (rating in ('helpful', 'not_helpful')),
  reason text not null default '',
  feature text not null default 'counselor',
  created_at timestamptz not null default now()
);

alter table public.response_feedback enable row level security;
create policy "Users manage own response feedback"
  on public.response_feedback for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create index if not exists idx_feedback_items_status_priority on public.feedback_items (status, priority, created_at desc);
create index if not exists idx_generated_visuals_user_created on public.generated_visuals (user_id, created_at desc);
