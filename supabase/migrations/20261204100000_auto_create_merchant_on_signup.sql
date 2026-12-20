-- migration: create merchant automatically on user registration (works with/without email confirmation)
-- ensures every registered user gets a merchant record so admin can see pending applications

-- ensure merchants table exists (idempotent)
create table if not exists public.merchants (
  id uuid primary key default gen_random_uuid(),
  business_name text not null default 'Pending Business',
  category text default null,
  description text default null,
  business_phone text default null,
  county text default null,
  sub_county text default null,
  town text default null,
  physical_location text default null,
  approval_status public.merchant_status not null default 'PENDING',
  payment_type text default 'BUY_GOODS',
  approved_at timestamptz,
  approved_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint merchants_payment_type_check check (payment_type is null or payment_type in ('BUY_GOODS', 'PAYBILL'))
);

-- ensure merchant_users table exists (idempotent)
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

-- create or replace handle_new_user to also auto-create a merchant
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_merchant_id uuid;
begin
  -- existing: create/update profile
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

  -- create merchant if the user doesn't already have one
  if not exists (
    select 1 from public.merchant_users mu
    where mu.user_id = new.id
  ) then
    insert into public.merchants (
      business_name, category, payment_type, approval_status
    )
    values (
      coalesce(new.raw_user_meta_data->>'business_name', 'Pending Business'),
      coalesce(new.raw_user_meta_data->>'category', null),
      coalesce(new.raw_user_meta_data->>'payment_type', 'BUY_GOODS'),
      'PENDING'
    )
    returning id into v_merchant_id;

    if v_merchant_id is not null then
      -- allow merchant_owner insert during signup by setting config flag
      perform set_config('app.merchant_registration', 'true', true);
      insert into public.merchant_users (merchant_id, user_id, role, is_active)
      values (v_merchant_id, new.id, 'MERCHANT_OWNER', true);
    end if;
  end if;
  end if;

  return new;
end;
$$;

-- ensure the trigger exists
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert or update of email, raw_user_meta_data on auth.users
  for each row execute function public.handle_new_user();

-- convenience function: register a merchant (existing, kept for backward compatibility)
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
) returns uuid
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

  -- insert or update merchant (idempotent by user link via merchant_users)
  -- find existing merchant for this user (may have been auto-created by trigger)
  select m.id into v_merchant_id
  from public.merchant_users mu
  join public.merchants m on m.id = mu.merchant_id
  where mu.user_id = auth.uid();

  if v_merchant_id is not null then
    update public.merchants
    set business_name = btrim(p_business_name),
        category = nullif(btrim(p_category), ''),
        description = nullif(btrim(p_description), ''),
        business_phone = nullif(btrim(p_business_phone), ''),
        county = nullif(btrim(p_county), ''),
        sub_county = nullif(btrim(p_sub_county), ''),
        town = nullif(btrim(p_town), ''),
        physical_location = nullif(btrim(p_physical_location), ''),
        payment_type = p_payment_type,
        approval_status = 'PENDING',
        updated_at = now()
    where id = v_merchant_id;
  else
    insert into public.merchants (
      business_name, category, description, business_phone,
      county, sub_county, town, physical_location, payment_type, approval_status
    )
    values (
      btrim(p_business_name), nullif(btrim(p_category), ''),
      nullif(btrim(p_description), ''), nullif(btrim(p_business_phone), ''),
      nullif(btrim(p_county), ''), nullif(btrim(p_sub_county), ''),
      nullif(btrim(p_town), ''), nullif(btrim(p_physical_location), ''),
      p_payment_type, 'PENDING'
    )
    returning id into v_merchant_id;
  end if;

  -- link user to merchant if not already linked
  insert into public.merchant_users (merchant_id, user_id, role, is_active)
  values (v_merchant_id, auth.uid(), 'MERCHANT_OWNER', true)
  on conflict (merchant_id, user_id) do nothing;

  return v_merchant_id;
end;
$$;

-- make the function available to authenticated users (will run after function is committed)