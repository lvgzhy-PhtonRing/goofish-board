-- 004-attribution.sql
-- 店铺数据分析系统 · 阶段 1a：事件扩展 + 归因相关新表
-- 由用户在 Supabase SQL Editor 执行；脚本可重复执行。
-- 注意：D1-1（goofish_shop_status 建表）需先导出线上实际结构后单独补，本脚本不含。

-- ========== D1-2：事件表扩展（状态 / 更新时间 / 去重键） ==========
alter table public.goofish_events
  add column if not exists status text not null default 'active' check (status in ('active','revoked')),
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists dedupe_key text;

create unique index if not exists ge_dedupe_idx
  on public.goofish_events (owner_id, dedupe_key);

-- ========== D1-3：快照表扩展 ==========
alter table public.goofish_snapshots
  add column if not exists window_start date,
  add column if not exists window_end date,
  add column if not exists source_file text,
  add column if not exists deleted_at timestamptz;

-- ========== D1-3：新表 ==========
create table if not exists public.goofish_daily_metrics (
  owner_id uuid not null references auth.users(id),
  day date not null,
  payload jsonb not null,          -- {ipv,ipvUv,showPv,showUv,vstPv,vstUv,chatUv}
  updated_at timestamptz not null default now(),
  primary key (owner_id, day)
);

create table if not exists public.goofish_orders (
  owner_id uuid not null references auth.users(id),
  order_id text not null,
  item_id text,
  status text,
  paid_at timestamptz,
  amount numeric,                  -- 读不到为 null
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (owner_id, order_id)
);

create table if not exists public.goofish_commands (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  type text not null check (type in ('capture','import_fix','import_delete')),
  params jsonb not null default '{}'::jsonb,
  status text not null default 'pending'
    check (status in ('pending','running','succeeded','failed','expired')),
  progress text,
  error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  expires_at timestamptz not null default now() + interval '24 hours'
);
create unique index if not exists gc_one_pending_capture
  on public.goofish_commands (owner_id) where type = 'capture' and status = 'pending';

create table if not exists public.goofish_heartbeat (
  owner_id uuid primary key references auth.users(id),
  payload jsonb not null,  -- {state,browser_ok,xianyu_login,last_attempt_at,last_success_at,version}
  updated_at timestamptz not null default now()
);

create table if not exists public.goofish_captures (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  trigger text not null check (trigger in ('auto','manual','web')),
  started_at timestamptz not null,
  finished_at timestamptz,
  ok boolean not null default false,
  reason text,
  counts jsonb not null default '{}'::jsonb
);

create table if not exists public.goofish_promotions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  type text not null check (type in ('wuyoumai','super_polish')),
  item_ids text[] not null check (cardinality(item_ids) >= 1),
  start_at timestamptz not null,
  end_at timestamptz,
  end_reason text,
  plan_start date,
  plan_end date,
  campaign_id text,
  recharge_amt numeric,
  fee_rate numeric not null default 0.01,
  source text not null default 'manual',
  status text not null default 'active' check (status in ('active','revoked')),
  updated_at timestamptz not null default now()
);

create table if not exists public.goofish_promo_item_stats (
  owner_id uuid not null references auth.users(id),
  item_id text not null,
  date_start date not null,
  date_end date not null,
  promotion_id uuid references public.goofish_promotions(id),
  spend numeric, exposure integer, clicks integer, gmv numeric,
  raw jsonb not null,              -- 报表原始行
  updated_at timestamptz not null default now(),
  primary key (owner_id, item_id, date_start, date_end)
);

create table if not exists public.goofish_promo_fees (
  owner_id uuid not null references auth.users(id),
  order_id text not null,
  promotion_id uuid not null references public.goofish_promotions(id),
  item_id text not null,
  amount numeric,
  fee numeric,
  primary key (owner_id, order_id)
);

-- ========== RLS：每张新表 owner 限定，anon 无权限 ==========
do $$
declare t text;
begin
  foreach t in array array[
    'goofish_daily_metrics','goofish_orders','goofish_commands','goofish_heartbeat',
    'goofish_captures','goofish_promotions','goofish_promo_item_stats','goofish_promo_fees'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_owner_all', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id)',
      t || '_owner_all', t
    );
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- ========== updated_at 触发器（default now() 只在插入生效） ==========
-- 兜底：即使 001 脚本未创建该函数，这里也能幂等创建。
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'goofish_events','goofish_daily_metrics','goofish_orders',
    'goofish_heartbeat','goofish_promotions','goofish_promo_item_stats'
  ] loop
    execute format('drop trigger if exists %I on public.%I', t || '_touch', t);
    execute format(
      'create trigger %I before update on public.%I for each row execute function public.touch_updated_at()',
      t || '_touch', t
    );
  end loop;
end $$;
