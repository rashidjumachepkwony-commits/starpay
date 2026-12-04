do $$ begin
  create type public.payment_environment as enum ('SANDBOX', 'PRODUCTION');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.payment_configuration_status as enum (
    'PENDING',
    'APPROVED',
    'REJECTED',
    'DISABLED'
  );
exception when duplicate_object then null;
end $$;

create table if not exists public.merchant_payment_accounts (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references public.merchants(id) on delete cascade,
  provider text not null default 'DARAJA'
    check (provider in ('DARAJA', 'AUTHORIZED_AGGREGATOR')),
  account_type text not null
    check (account_type in ('BUY_GOODS', 'PAYBILL')),
  business_shortcode text not null
    check (business_shortcode ~ '^[0-9]{5,12}$'),
  environment public.payment_environment not null,
  transaction_type text not null,
  verification_status public.payment_configuration_status not null default 'PENDING',
  credentials_configured boolean not null default false,
  submitted_by uuid not null references auth.users(id),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint merchant_payment_account_transaction_type_check check (
    (provider = 'DARAJA' and account_type = 'BUY_GOODS' and transaction_type = 'CustomerBuyGoodsOnline')
    or (provider = 'DARAJA' and account_type = 'PAYBILL' and transaction_type = 'CustomerPayBillOnline')
    or provider = 'AUTHORIZED_AGGREGATOR'
  ),
  unique (merchant_id, provider, environment)
);

create table if not exists public.merchant_payment_secrets (
  payment_account_id uuid primary key references public.merchant_payment_accounts(id) on delete cascade,
  ciphertext bytea not null,
  nonce bytea not null,
  key_version smallint not null default 1 check (key_version > 0),
  updated_at timestamptz not null default now()
);

create index if not exists merchant_payment_accounts_merchant_idx
  on public.merchant_payment_accounts(merchant_id, verification_status);

create table if not exists public.merchant_payment_account_events (
  id uuid primary key default gen_random_uuid(),
  payment_account_id uuid not null references public.merchant_payment_accounts(id) on delete cascade,
  merchant_id uuid not null references public.merchants(id) on delete cascade,
  actor_id uuid not null references auth.users(id),
  action text not null check (action in ('SUBMITTED', 'UPDATED', 'APPROVED', 'REJECTED', 'DISABLED')),
  review_note text,
  created_at timestamptz not null default now()
);

create index if not exists merchant_payment_account_events_merchant_idx
  on public.merchant_payment_account_events(merchant_id, created_at desc);

alter table public.merchant_payment_accounts enable row level security;
alter table public.merchant_payment_secrets enable row level security;
alter table public.merchant_payment_account_events enable row level security;

revoke all on public.merchant_payment_accounts from anon, authenticated;
grant select on public.merchant_payment_accounts to authenticated;

drop policy if exists merchant_payment_accounts_select on public.merchant_payment_accounts;
create policy merchant_payment_accounts_select on public.merchant_payment_accounts
  for select to authenticated
  using (public.is_super_admin() or public.is_merchant_member(merchant_id));

revoke all on public.merchant_payment_secrets from public, anon, authenticated;
grant all on public.merchant_payment_secrets to service_role;

revoke insert, update, delete on public.merchant_payment_accounts from anon, authenticated;
grant insert, update, delete on public.merchant_payment_accounts to service_role;

revoke all on public.merchant_payment_account_events from anon, authenticated;
grant select on public.merchant_payment_account_events to authenticated;
grant insert on public.merchant_payment_account_events to service_role;

drop policy if exists merchant_payment_account_events_select on public.merchant_payment_account_events;
create policy merchant_payment_account_events_select on public.merchant_payment_account_events
  for select to authenticated
  using (public.is_super_admin() or public.is_merchant_member(merchant_id));

create or replace function public.save_merchant_payment_account(
  p_merchant_id uuid,
  p_provider text,
  p_account_type text,
  p_business_shortcode text,
  p_environment public.payment_environment,
  p_transaction_type text,
  p_submitted_by uuid,
  p_ciphertext_base64 text,
  p_nonce_base64 text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_account public.merchant_payment_accounts;
  v_existing boolean;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if p_provider <> 'DARAJA' then
    raise exception 'This configuration endpoint currently supports Daraja only';
  end if;
  if p_account_type not in ('BUY_GOODS', 'PAYBILL') then
    raise exception 'Invalid payment account type';
  end if;
  if p_business_shortcode !~ '^[0-9]{5,12}$' then
    raise exception 'Invalid business shortcode';
  end if;
  if (p_account_type = 'BUY_GOODS' and p_transaction_type <> 'CustomerBuyGoodsOnline')
    or (p_account_type = 'PAYBILL' and p_transaction_type <> 'CustomerPayBillOnline') then
    raise exception 'Transaction type does not match the payment account type';
  end if;
  if p_submitted_by is null then
    raise exception 'Submitting user is required';
  end if;
  if length(decode(p_ciphertext_base64, 'base64')) = 0
    or length(decode(p_nonce_base64, 'base64')) <> 12 then
    raise exception 'Invalid encrypted credential payload';
  end if;

  select exists (
    select 1
    from public.merchant_payment_accounts a
    where a.merchant_id = p_merchant_id
      and a.provider = p_provider
      and a.environment = p_environment
  ) into v_existing;

  insert into public.merchant_payment_accounts (
    merchant_id, provider, account_type, business_shortcode,
    environment, transaction_type, verification_status,
    credentials_configured, submitted_by, reviewed_by,
    reviewed_at, review_note, updated_at
  ) values (
    p_merchant_id, p_provider, p_account_type, p_business_shortcode,
    p_environment, p_transaction_type, 'PENDING',
    true, p_submitted_by, null, null, null, now()
  )
  on conflict (merchant_id, provider, environment) do update
    set account_type = excluded.account_type,
        business_shortcode = excluded.business_shortcode,
        transaction_type = excluded.transaction_type,
        verification_status = 'PENDING',
        credentials_configured = true,
        submitted_by = excluded.submitted_by,
        reviewed_by = null,
        reviewed_at = null,
        review_note = null,
        updated_at = now()
  returning * into v_account;

  insert into public.merchant_payment_secrets (
    payment_account_id, ciphertext, nonce, key_version, updated_at
  ) values (
    v_account.id,
    decode(p_ciphertext_base64, 'base64'),
    decode(p_nonce_base64, 'base64'),
    1,
    now()
  )
  on conflict (payment_account_id) do update
    set ciphertext = excluded.ciphertext,
        nonce = excluded.nonce,
        key_version = excluded.key_version,
        updated_at = now();

  insert into public.merchant_payment_account_events (
    payment_account_id, merchant_id, actor_id, action
  ) values (
    v_account.id,
    p_merchant_id,
    p_submitted_by,
    case when v_existing then 'UPDATED' else 'SUBMITTED' end
  );

  return jsonb_build_object(
    'id', v_account.id,
    'merchant_id', v_account.merchant_id,
    'provider', v_account.provider,
    'account_type', v_account.account_type,
    'business_shortcode', v_account.business_shortcode,
    'environment', v_account.environment,
    'transaction_type', v_account.transaction_type,
    'verification_status', v_account.verification_status,
    'credentials_configured', v_account.credentials_configured,
    'updated_at', v_account.updated_at
  );
end;
$$;

revoke all on function public.save_merchant_payment_account(
  uuid, text, text, text, public.payment_environment, text, uuid, text, text
) from public, anon, authenticated;
grant execute on function public.save_merchant_payment_account(
  uuid, text, text, text, public.payment_environment, text, uuid, text, text
) to service_role;

create or replace function public.review_merchant_payment_account(
  p_payment_account_id uuid,
  p_status public.payment_configuration_status,
  p_reviewed_by uuid,
  p_review_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_account public.merchant_payment_accounts;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if p_status not in ('APPROVED', 'REJECTED', 'DISABLED') then
    raise exception 'Invalid payment configuration review status';
  end if;
  if p_reviewed_by is null then
    raise exception 'Reviewing user is required';
  end if;

  update public.merchant_payment_accounts
  set verification_status = p_status,
      reviewed_by = p_reviewed_by,
      reviewed_at = now(),
      review_note = nullif(left(btrim(coalesce(p_review_note, '')), 500), ''),
      updated_at = now()
  where id = p_payment_account_id
  returning * into v_account;

  if not found then
    raise exception 'Payment account not found';
  end if;

  insert into public.merchant_payment_account_events (
    payment_account_id, merchant_id, actor_id, action, review_note
  ) values (
    v_account.id,
    v_account.merchant_id,
    p_reviewed_by,
    p_status::text,
    v_account.review_note
  );

  return jsonb_build_object(
    'id', v_account.id,
    'verification_status', v_account.verification_status,
    'reviewed_at', v_account.reviewed_at
  );
end;
$$;

revoke all on function public.review_merchant_payment_account(
  uuid, public.payment_configuration_status, uuid, text
) from public, anon, authenticated;
grant execute on function public.review_merchant_payment_account(
  uuid, public.payment_configuration_status, uuid, text
) to service_role;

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

create or replace function public.prevent_merchant_approval_changes()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if not public.is_super_admin() and (
    old.approval_status is distinct from new.approval_status
    or old.approved_at is distinct from new.approved_at
    or old.approved_by is distinct from new.approved_by
  ) then
    raise exception 'Only a super administrator may change merchant approval';
  end if;
  return new;
end;
$$;

drop trigger if exists prevent_merchant_approval_changes on public.merchants;
create trigger prevent_merchant_approval_changes
  before update on public.merchants
  for each row execute function public.prevent_merchant_approval_changes();

create or replace function public.prevent_merchant_user_role_changes()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if public.is_super_admin()
    or current_setting('app.merchant_registration', true) = 'true' then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.role <> 'MERCHANT_EMPLOYEE' or not public.is_merchant_owner(new.merchant_id) then
      raise exception 'Merchant owners may only add employees to their own business';
    end if;
    return new;
  end if;

  if old.user_id is distinct from new.user_id
    or old.merchant_id is distinct from new.merchant_id
    or old.role is distinct from new.role then
    raise exception 'Only a super administrator may change merchant membership roles';
  end if;
  if not public.is_merchant_owner(old.merchant_id) then
    raise exception 'Merchant owner access required';
  end if;
  return new;
end;
$$;

drop trigger if exists prevent_merchant_user_role_changes on public.merchant_users;
create trigger prevent_merchant_user_role_changes
  before insert or update on public.merchant_users
  for each row execute function public.prevent_merchant_user_role_changes();
