create extension if not exists pgcrypto;

do $$ begin
  create type public.app_role as enum ('SUPER_ADMIN', 'MERCHANT_OWNER', 'MERCHANT_EMPLOYEE');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.merchant_status as enum ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED');
exception when duplicate_object then null;
end $$;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  phone text,
  role public.app_role not null default 'MERCHANT_OWNER',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.merchants (
  id uuid primary key default gen_random_uuid(),
  business_name text not null,
  category text,
  description text,
  business_phone text,
  county text,
  sub_county text,
  town text,
  physical_location text,
  approval_status public.merchant_status not null default 'PENDING',
  payment_type text,
  approved_at timestamptz,
  approved_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint merchants_payment_type_check check (payment_type is null or payment_type in ('BUY_GOODS', 'PAYBILL'))
);

create table if not exists public.merchant_users (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references public.merchants(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.app_role not null default 'MERCHANT_OWNER',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (merchant_id, user_id)
);

create index if not exists merchants_status_idx on public.merchants(approval_status);
create index if not exists merchant_users_user_idx on public.merchant_users(user_id);
create index if not exists merchant_users_merchant_idx on public.merchant_users(merchant_id);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, phone)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data->>'full_name', ''),
    coalesce(new.raw_user_meta_data->>'phone', '')
  )
  on conflict (id) do update
    set email = excluded.email,
        full_name = coalesce(excluded.full_name, public.profiles.full_name),
        phone = coalesce(excluded.phone, public.profiles.phone);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert or update of email, raw_user_meta_data on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$ select exists (
  select 1 from public.profiles
  where id = auth.uid() and role = 'SUPER_ADMIN'
) $$;

create or replace function public.is_merchant_member(p_merchant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$ select exists (
  select 1 from public.merchant_users
  where merchant_id = p_merchant_id
    and user_id = auth.uid()
    and is_active = true
) $$;

create or replace function public.is_merchant_owner(p_merchant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$ select exists (
  select 1 from public.merchant_users
  where merchant_id = p_merchant_id
    and user_id = auth.uid()
    and role = 'MERCHANT_OWNER'
    and is_active = true
) $$;

create or replace function public.register_merchant(
  p_business_name text,
  p_category text,
  p_description text,
  p_business_phone text,
  p_county text,
  p_sub_county text,
  p_town text,
  p_physical_location text,
  p_owner_name text,
  p_owner_phone text,
  p_payment_type text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_merchant_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if nullif(btrim(p_business_name), '') is null then
    raise exception 'Business name is required';
  end if;
  if p_payment_type not in ('BUY_GOODS', 'PAYBILL') then
    raise exception 'Invalid payment type';
  end if;

  insert into public.merchants (
    business_name, category, description, business_phone, county, sub_county,
    town, physical_location, payment_type, approval_status
  ) values (
    btrim(p_business_name), nullif(btrim(p_category), ''),
    nullif(btrim(p_description), ''), nullif(btrim(p_business_phone), ''),
    nullif(btrim(p_county), ''), nullif(btrim(p_sub_county), ''),
    nullif(btrim(p_town), ''), nullif(btrim(p_physical_location), ''),
    p_payment_type, 'PENDING'
  ) returning id into v_merchant_id;

  perform set_config('app.merchant_registration', 'true', true);

  insert into public.merchant_users (merchant_id, user_id, role)
  values (v_merchant_id, auth.uid(), 'MERCHANT_OWNER');

  update public.profiles
  set full_name = nullif(btrim(p_owner_name), ''),
      phone = nullif(btrim(p_owner_phone), ''),
      role = 'MERCHANT_OWNER',
      updated_at = now()
  where id = auth.uid();

  return v_merchant_id;
end;
$$;

revoke all on function public.register_merchant(text,text,text,text,text,text,text,text,text,text,text) from public;
grant execute on function public.register_merchant(text,text,text,text,text,text,text,text,text,text,text) to authenticated;

create or replace function public.review_merchant(
  p_merchant_id uuid,
  p_status public.merchant_status
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_super_admin() then
    raise exception 'Super administrator access required';
  end if;
  if p_status not in ('APPROVED', 'REJECTED', 'SUSPENDED') then
    raise exception 'Invalid review status';
  end if;

  update public.merchants
  set approval_status = p_status,
      approved_at = case when p_status = 'APPROVED' then now() else approved_at end,
      approved_by = case when p_status = 'APPROVED' then auth.uid() else approved_by end,
      updated_at = now()
  where id = p_merchant_id;
end;
$$;

revoke all on function public.review_merchant(uuid, public.merchant_status) from public;
grant execute on function public.review_merchant(uuid, public.merchant_status) to authenticated;

alter table public.profiles enable row level security;
alter table public.merchants enable row level security;
alter table public.merchant_users enable row level security;

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_super_admin());

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

drop policy if exists merchants_select on public.merchants;
create policy merchants_select on public.merchants
  for select to authenticated
  using (public.is_super_admin() or public.is_merchant_member(id));

drop policy if exists merchants_owner_update on public.merchants;
create policy merchants_owner_update on public.merchants
  for update to authenticated
  using (public.is_super_admin() or public.is_merchant_owner(id))
  with check (public.is_super_admin() or public.is_merchant_owner(id));

drop policy if exists merchant_users_select on public.merchant_users;
create policy merchant_users_select on public.merchant_users
  for select to authenticated
  using (public.is_super_admin() or public.is_merchant_member(merchant_id));

drop policy if exists merchant_users_owner_insert on public.merchant_users;
create policy merchant_users_owner_insert on public.merchant_users
  for insert to authenticated
  with check (public.is_super_admin() or public.is_merchant_owner(merchant_id));

drop policy if exists merchant_users_owner_update on public.merchant_users;
create policy merchant_users_owner_update on public.merchant_users
  for update to authenticated
  using (public.is_super_admin() or public.is_merchant_owner(merchant_id))
  with check (public.is_super_admin() or public.is_merchant_owner(merchant_id));

create or replace function public.prevent_profile_privilege_changes()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.role is distinct from new.role and not public.is_super_admin() then
    raise exception 'Only a super administrator may change roles';
  end if;
  return new;
end;
$$;

drop trigger if exists prevent_profile_privilege_changes on public.profiles;
create trigger prevent_profile_privilege_changes
  before update on public.profiles
  for each row execute function public.prevent_profile_privilege_changes();
