-- ===== 2026-12-07 双机管理权：租约 / 设备 =====
-- 租约永远只有一行（id='main'）；active_device 为 null 表示「已下线、无人管理」。
create table if not exists public.goofish_lease (
  id text primary key default 'main',
  active_device text,
  active_name text,
  updated_at timestamptz not null default now(),
  updated_by text,
  reason text,
  owner_id uuid references auth.users(id)
);

-- 每台机器一行，待命时也写，用于网页展示「另一台在不在线」。
create table if not exists public.goofish_devices (
  device_id text primary key,
  name text not null,
  role text not null default 'standby',
  last_seen timestamptz not null default now(),
  login_ok boolean not null default false,
  app_version text,
  note text,
  owner_id uuid references auth.users(id)
);

alter table public.goofish_lease enable row level security;
alter table public.goofish_devices enable row level security;

drop policy if exists gl_owner_all on public.goofish_lease;
create policy gl_owner_all on public.goofish_lease for all to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

drop policy if exists gd_owner_all on public.goofish_devices;
create policy gd_owner_all on public.goofish_devices for all to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

revoke all on public.goofish_lease, public.goofish_devices from anon;
grant select, insert, update, delete on public.goofish_lease, public.goofish_devices to authenticated;

-- 初始租约行：归属现有 owner，避免网页因 owner_id 为空而查不到。
insert into public.goofish_lease (id, owner_id)
values ('main', 'bb38beac-5793-4f07-8cbb-8face7e56810')
on conflict (id) do nothing;
