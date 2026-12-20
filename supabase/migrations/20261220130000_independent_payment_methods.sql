alter table public.merchant_payment_accounts
  add column if not exists method_code text,
  add column if not exists account_reference_mode text not null default 'NONE',
  add column if not exists account_reference text,
  add column if not exists is_active boolean not null default true,
  add column if not exists is_legacy_default boolean not null default true;

update public.merchant_payment_accounts
set method_code = case
  when account_type = 'BUY_GOODS' then 'BUY_GOODS'
  else 'PAYBILL_NONE'
end
where method_code is null;

alter table public.merchant_payment_accounts
  alter column method_code set not null,
  alter column method_code set default 'BUY_GOODS';

alter table public.merchant_payment_accounts
  drop constraint if exists merchant_payment_accounts_merchant_id_provider_environment_key;

create unique index if not exists merchant_payment_accounts_legacy_default_unique
  on public.merchant_payment_accounts(merchant_id, provider, environment)
  where is_legacy_default;

alter table public.merchant_payment_accounts
  drop constraint if exists merchant_payment_accounts_method_configuration_check;
alter table public.merchant_payment_accounts
  add constraint merchant_payment_accounts_method_configuration_check check (
    (provider <> 'DARAJA')
    or (method_code = 'BUY_GOODS'
      and account_type = 'BUY_GOODS'
      and transaction_type = 'CustomerBuyGoodsOnline'
      and account_reference_mode = 'NONE'
      and account_reference is null)
    or (method_code = 'PAYBILL_FIXED'
      and account_type = 'PAYBILL'
      and transaction_type = 'CustomerPayBillOnline'
      and account_reference_mode = 'FIXED'
      and account_reference is not null
      and account_reference ~ '^[A-Za-z0-9]{1,12}$')
    or (method_code = 'PAYBILL_CUSTOMER'
      and account_type = 'PAYBILL'
      and transaction_type = 'CustomerPayBillOnline'
      and account_reference_mode = 'CUSTOMER_INPUT'
      and account_reference is null)
    or (method_code = 'PAYBILL_NONE'
      and account_type = 'PAYBILL'
      and transaction_type = 'CustomerPayBillOnline'
      and account_reference_mode = 'NONE'
      and account_reference is null)
  );

alter table public.merchant_payment_account_changes
  add column if not exists method_code text not null default 'BUY_GOODS',
  add column if not exists account_reference_mode text not null default 'NONE',
  add column if not exists account_reference text;

update public.merchant_payment_account_changes
set method_code = case
  when account_type = 'BUY_GOODS' then 'BUY_GOODS'
  else 'PAYBILL_NONE'
end
where method_code = 'BUY_GOODS' and account_type = 'PAYBILL';

alter table public.merchant_payment_account_changes
  drop constraint if exists merchant_payment_account_changes_credentials_check;
alter table public.merchant_payment_account_changes
  add constraint merchant_payment_account_changes_credentials_check check (
    (action = 'UPSERT'
      and ((ciphertext is null and nonce is null)
        or (ciphertext is not null and nonce is not null and octet_length(nonce) = 12)))
    or (action in ('UPDATE', 'DELETE') and ciphertext is null and nonce is null)
  );

alter table public.merchant_payment_account_changes
  drop constraint if exists merchant_payment_account_changes_method_configuration_check;
alter table public.merchant_payment_account_changes
  add constraint merchant_payment_account_changes_method_configuration_check check (
    (method_code = 'BUY_GOODS'
      and account_type = 'BUY_GOODS'
      and transaction_type = 'CustomerBuyGoodsOnline'
      and account_reference_mode = 'NONE'
      and account_reference is null)
    or (method_code = 'PAYBILL_FIXED'
      and account_type = 'PAYBILL'
      and transaction_type = 'CustomerPayBillOnline'
      and account_reference_mode = 'FIXED'
      and account_reference is not null
      and account_reference ~ '^[A-Za-z0-9]{1,12}$')
    or (method_code = 'PAYBILL_CUSTOMER'
      and account_type = 'PAYBILL'
      and transaction_type = 'CustomerPayBillOnline'
      and account_reference_mode = 'CUSTOMER_INPUT'
      and account_reference is null)
    or (method_code = 'PAYBILL_NONE'
      and account_type = 'PAYBILL'
      and transaction_type = 'CustomerPayBillOnline'
      and account_reference_mode = 'NONE'
      and account_reference is null)
  );

create index if not exists merchant_payment_methods_merchant_env_status_idx
  on public.merchant_payment_accounts(merchant_id, environment, verification_status, is_active);

grant select (method_code, account_reference_mode, account_reference, is_active)
  on public.merchant_payment_accounts to authenticated;
grant select (method_code, account_reference_mode, account_reference)
  on public.merchant_payment_account_changes to authenticated;

alter table public.transactions
  add column if not exists payment_method_id uuid references public.merchant_payment_accounts(id) on delete set null,
  add column if not exists payment_type text,
  add column if not exists business_shortcode text;

update public.transactions t
set payment_method_id = a.id,
    payment_type = a.method_code,
    business_shortcode = a.business_shortcode
from public.merchant_payment_accounts a
where t.payment_method_id is null
  and t.metadata ->> 'payment_account_id' = a.id::text;

create index if not exists transactions_payment_method_idx
  on public.transactions(payment_method_id, created_at desc);

create or replace function public.save_merchant_payment_account(
  p_merchant_id uuid,
  p_provider text,
  p_account_type text,
  p_business_shortcode text,
  p_party_b_shortcode text,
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
  v_created boolean := false;
  v_method_code text;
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
  if p_business_shortcode !~ '^[0-9]{5,12}$'
    or p_party_b_shortcode !~ '^[0-9]{5,12}$' then
    raise exception 'Business and PartyB shortcodes must contain 5 to 12 digits';
  end if;
  if p_account_type = 'PAYBILL' and p_party_b_shortcode <> p_business_shortcode then
    raise exception 'PayBill PartyB must match its business shortcode';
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

  v_method_code := case when p_account_type = 'BUY_GOODS' then 'BUY_GOODS' else 'PAYBILL_NONE' end;

  perform pg_advisory_xact_lock(
    hashtext('merchant-payment-account'),
    hashtext(p_merchant_id::text || ':' || p_provider || ':' || p_environment::text)
  );

  select * into v_account
  from public.merchant_payment_accounts
  where merchant_id = p_merchant_id
    and provider = p_provider
    and environment = p_environment
    and is_legacy_default
  for update;

  if not found then
    insert into public.merchant_payment_accounts (
      merchant_id, provider, account_type, business_shortcode, party_b_shortcode,
      environment, transaction_type, verification_status, credentials_configured,
      submitted_by, method_code, account_reference_mode, account_reference,
      is_active, is_legacy_default
    ) values (
      p_merchant_id, p_provider, p_account_type, p_business_shortcode, p_party_b_shortcode,
      p_environment, p_transaction_type, 'PENDING', false,
      p_submitted_by, v_method_code, 'NONE', null, false, true
    )
    returning * into v_account;
    v_created := true;
  end if;

  insert into public.merchant_payment_account_changes (
    payment_account_id, merchant_id, environment, action, account_type,
    business_shortcode, party_b_shortcode, transaction_type, method_code,
    account_reference_mode, account_reference, ciphertext, nonce, submitted_by, created_at
  ) values (
    v_account.id, p_merchant_id, p_environment, 'UPSERT', p_account_type,
    p_business_shortcode, p_party_b_shortcode, p_transaction_type, v_method_code,
    'NONE', null, decode(p_ciphertext_base64, 'base64'), decode(p_nonce_base64, 'base64'),
    p_submitted_by, now()
  )
  on conflict (payment_account_id) do update
    set environment = excluded.environment,
        action = excluded.action,
        account_type = excluded.account_type,
        business_shortcode = excluded.business_shortcode,
        party_b_shortcode = excluded.party_b_shortcode,
        transaction_type = excluded.transaction_type,
        method_code = excluded.method_code,
        account_reference_mode = excluded.account_reference_mode,
        account_reference = excluded.account_reference,
        ciphertext = excluded.ciphertext,
        nonce = excluded.nonce,
        submitted_by = excluded.submitted_by,
        created_at = now();

  insert into public.merchant_payment_account_events (
    payment_account_id, merchant_id, actor_id, action
  ) values (
    v_account.id, p_merchant_id, p_submitted_by,
    case when v_created then 'SUBMITTED' else 'UPDATED' end
  );

  return jsonb_build_object(
    'id', v_account.id,
    'payment_method_id', v_account.id,
    'merchant_id', v_account.merchant_id,
    'provider', v_account.provider,
    'account_type', v_account.account_type,
    'method_code', v_method_code,
    'business_shortcode', v_account.business_shortcode,
    'party_b_shortcode', v_account.party_b_shortcode,
    'account_reference_mode', 'NONE',
    'account_reference', null,
    'environment', v_account.environment,
    'transaction_type', v_account.transaction_type,
    'verification_status', v_account.verification_status,
    'credentials_configured', v_account.credentials_configured,
    'is_active', v_account.is_active,
    'is_legacy_default', v_account.is_legacy_default,
    'updated_at', v_account.updated_at
  );
end;
$$;

create or replace function public.save_merchant_payment_method(
  p_payment_method_id uuid,
  p_merchant_id uuid,
  p_method_code text,
  p_business_shortcode text,
  p_party_b_shortcode text,
  p_environment public.payment_environment,
  p_account_reference_mode text,
  p_account_reference text,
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
  v_account_type text;
  v_transaction_type text;
  v_created boolean := false;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if p_method_code not in ('BUY_GOODS', 'PAYBILL_FIXED', 'PAYBILL_CUSTOMER', 'PAYBILL_NONE') then
    raise exception 'Invalid payment method';
  end if;
  if p_business_shortcode !~ '^[0-9]{5,12}$'
    or p_party_b_shortcode !~ '^[0-9]{5,12}$' then
    raise exception 'Business and PartyB shortcodes must contain 5 to 12 digits';
  end if;
  if p_submitted_by is null then
    raise exception 'Submitting user is required';
  end if;
  if (p_ciphertext_base64 is null) <> (p_nonce_base64 is null) then
    raise exception 'Encrypted credential payload must include both ciphertext and nonce';
  end if;
  if p_ciphertext_base64 is null then
    if p_payment_method_id is null then
      raise exception 'Credentials are required for a new payment method';
    end if;
  elsif length(decode(p_ciphertext_base64, 'base64')) = 0
    or length(decode(p_nonce_base64, 'base64')) <> 12 then
    raise exception 'Invalid encrypted credential payload';
  end if;

  if p_method_code = 'BUY_GOODS' then
    v_account_type := 'BUY_GOODS';
    v_transaction_type := 'CustomerBuyGoodsOnline';
    if p_account_reference_mode <> 'NONE' or p_account_reference is not null then
      raise exception 'Buy Goods does not use a PayBill account reference';
    end if;
  else
    v_account_type := 'PAYBILL';
    v_transaction_type := 'CustomerPayBillOnline';
    if p_party_b_shortcode <> p_business_shortcode then
      raise exception 'PayBill PartyB must match its business shortcode';
    end if;
    if p_method_code = 'PAYBILL_FIXED' then
      if p_account_reference_mode <> 'FIXED'
        or p_account_reference !~ '^[A-Za-z0-9]{1,12}$' then
        raise exception 'Fixed PayBill requires an alphanumeric account reference of 1 to 12 characters';
      end if;
    elsif p_method_code = 'PAYBILL_CUSTOMER' then
      if p_account_reference_mode <> 'CUSTOMER_INPUT' or p_account_reference is not null then
        raise exception 'Customer-reference PayBill must use CUSTOMER_INPUT mode with no stored reference';
      end if;
    elsif p_account_reference_mode <> 'NONE' or p_account_reference is not null then
      raise exception 'PayBill NONE mode cannot store an account reference';
    end if;
  end if;

  if p_payment_method_id is not null then
    select * into v_account
    from public.merchant_payment_accounts
    where id = p_payment_method_id
      and merchant_id = p_merchant_id
      and provider = 'DARAJA'
      and environment = p_environment
      and not is_legacy_default
    for update;
    if not found then
      raise exception 'Payment method not found for this merchant and environment';
    end if;
  else
    insert into public.merchant_payment_accounts (
      merchant_id, provider, account_type, business_shortcode, party_b_shortcode,
      environment, transaction_type, verification_status, credentials_configured,
      submitted_by, method_code, account_reference_mode, account_reference,
      is_active, is_legacy_default
    ) values (
      p_merchant_id, 'DARAJA', v_account_type, p_business_shortcode, p_party_b_shortcode,
      p_environment, v_transaction_type, 'PENDING', false,
      p_submitted_by, p_method_code, p_account_reference_mode, p_account_reference,
      false, false
    )
    returning * into v_account;
    v_created := true;
  end if;

  insert into public.merchant_payment_account_changes (
    payment_account_id, merchant_id, environment, action, account_type,
    business_shortcode, party_b_shortcode, transaction_type, method_code,
    account_reference_mode, account_reference, ciphertext, nonce, submitted_by, created_at
  ) values (
    v_account.id, p_merchant_id, p_environment, 'UPSERT', v_account_type,
    p_business_shortcode, p_party_b_shortcode, v_transaction_type, p_method_code,
    p_account_reference_mode, p_account_reference,
    decode(p_ciphertext_base64, 'base64'), decode(p_nonce_base64, 'base64'),
    p_submitted_by, now()
  )
  on conflict (payment_account_id) do update
    set environment = excluded.environment,
        action = excluded.action,
        account_type = excluded.account_type,
        business_shortcode = excluded.business_shortcode,
        party_b_shortcode = excluded.party_b_shortcode,
        transaction_type = excluded.transaction_type,
        method_code = excluded.method_code,
        account_reference_mode = excluded.account_reference_mode,
        account_reference = excluded.account_reference,
        ciphertext = excluded.ciphertext,
        nonce = excluded.nonce,
        submitted_by = excluded.submitted_by,
        created_at = now();

  insert into public.merchant_payment_account_events (
    payment_account_id, merchant_id, actor_id, action
  ) values (
    v_account.id, p_merchant_id, p_submitted_by,
    case when v_created then 'SUBMITTED' else 'UPDATED' end
  );

  return jsonb_build_object(
    'id', v_account.id,
    'payment_method_id', v_account.id,
    'merchant_id', v_account.merchant_id,
    'provider', v_account.provider,
    'account_type', v_account_type,
    'method_code', p_method_code,
    'business_shortcode', p_business_shortcode,
    'party_b_shortcode', p_party_b_shortcode,
    'account_reference_mode', p_account_reference_mode,
    'account_reference', p_account_reference,
    'environment', p_environment,
    'transaction_type', v_transaction_type,
    'verification_status', case when v_created then 'PENDING' else v_account.verification_status end,
    'credentials_configured', case when v_created then false else v_account.credentials_configured end,
    'is_active', case when v_created then false else v_account.is_active end,
    'is_legacy_default', v_account.is_legacy_default,
    'updated_at', now()
  );
end;
$$;

revoke all on function public.save_merchant_payment_method(
  uuid, uuid, text, text, text, public.payment_environment, text, text, uuid, text, text
) from public, anon, authenticated;
grant execute on function public.save_merchant_payment_method(
  uuid, uuid, text, text, text, public.payment_environment, text, text, uuid, text, text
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
  v_change public.merchant_payment_account_changes;
  v_change_found boolean := false;
  v_final_status public.payment_configuration_status;
  v_action text;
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

  select * into v_account
  from public.merchant_payment_accounts
  where id = p_payment_account_id
  for update;
  if not found then
    raise exception 'Payment account not found';
  end if;

  select * into v_change
  from public.merchant_payment_account_changes
  where payment_account_id = p_payment_account_id
  for update;
  v_change_found := found;

  if v_change_found and p_status = 'APPROVED' then
    if v_change.action = 'DELETE' then
      delete from public.merchant_payment_secrets
      where payment_account_id = v_account.id;

      v_final_status := 'DISABLED';
      v_action := 'DISABLED';
      update public.merchant_payment_accounts
      set credentials_configured = false,
          is_active = false,
          verification_status = v_final_status,
          reviewed_by = p_reviewed_by,
          reviewed_at = now(),
          review_note = nullif(left(btrim(coalesce(p_review_note, '')), 500), ''),
          updated_at = now()
      where id = v_account.id
      returning * into v_account;
    elsif v_change.action = 'UPDATE' then
      v_final_status := v_account.verification_status;
      v_action := 'APPROVED';
      update public.merchant_payment_accounts
      set party_b_shortcode = v_change.party_b_shortcode,
          reviewed_by = p_reviewed_by,
          reviewed_at = now(),
          review_note = nullif(left(btrim(coalesce(p_review_note, '')), 500), ''),
          updated_at = now()
      where id = v_account.id
      returning * into v_account;
    else
      if v_change.ciphertext is null and not v_account.credentials_configured then
        raise exception 'A new payment method requires encrypted credentials before approval';
      end if;

      if v_change.ciphertext is not null then
      insert into public.merchant_payment_secrets (
        payment_account_id, ciphertext, nonce, key_version, updated_at
      ) values (
        v_account.id, v_change.ciphertext, v_change.nonce, 1, now()
      )
      on conflict (payment_account_id) do update
        set ciphertext = excluded.ciphertext,
            nonce = excluded.nonce,
            key_version = excluded.key_version,
            updated_at = now();
      end if;

      v_final_status := 'APPROVED';
      v_action := 'APPROVED';
      update public.merchant_payment_accounts
      set account_type = v_change.account_type,
          business_shortcode = v_change.business_shortcode,
          party_b_shortcode = v_change.party_b_shortcode,
          transaction_type = v_change.transaction_type,
          method_code = v_change.method_code,
          account_reference_mode = v_change.account_reference_mode,
          account_reference = v_change.account_reference,
          credentials_configured = true,
          is_active = true,
          verification_status = v_final_status,
          reviewed_by = p_reviewed_by,
          reviewed_at = now(),
          review_note = nullif(left(btrim(coalesce(p_review_note, '')), 500), ''),
          updated_at = now()
      where id = v_account.id
      returning * into v_account;
    end if;
    delete from public.merchant_payment_account_changes
    where payment_account_id = v_account.id;
  elsif v_change_found and p_status = 'REJECTED' then
    delete from public.merchant_payment_account_changes
    where payment_account_id = v_account.id;

    v_final_status := case
      when v_account.credentials_configured then v_account.verification_status
      else 'REJECTED'::public.payment_configuration_status
    end;
    v_action := 'REJECTED';
    update public.merchant_payment_accounts
    set verification_status = v_final_status,
        reviewed_by = p_reviewed_by,
        reviewed_at = now(),
        review_note = nullif(left(btrim(coalesce(p_review_note, '')), 500), ''),
        updated_at = now()
    where id = v_account.id
    returning * into v_account;
  else
    v_final_status := p_status;
    v_action := p_status::text;
    if v_change_found then
      delete from public.merchant_payment_account_changes
      where payment_account_id = v_account.id;
    end if;
    update public.merchant_payment_accounts
    set verification_status = v_final_status,
        is_active = case when p_status = 'APPROVED' then true else false end,
        reviewed_by = p_reviewed_by,
        reviewed_at = now(),
        review_note = nullif(left(btrim(coalesce(p_review_note, '')), 500), ''),
        updated_at = now()
    where id = v_account.id
    returning * into v_account;
  end if;

  insert into public.merchant_payment_account_events (
    payment_account_id, merchant_id, actor_id, action, review_note
  ) values (
    v_account.id, v_account.merchant_id, p_reviewed_by, v_action, v_account.review_note
  );

  return jsonb_build_object(
    'id', v_account.id,
    'payment_method_id', v_account.id,
    'merchant_id', v_account.merchant_id,
    'account_type', v_account.account_type,
    'method_code', v_account.method_code,
    'business_shortcode', v_account.business_shortcode,
    'party_b_shortcode', v_account.party_b_shortcode,
    'account_reference_mode', v_account.account_reference_mode,
    'account_reference', v_account.account_reference,
    'environment', v_account.environment,
    'verification_status', v_account.verification_status,
    'credentials_configured', v_account.credentials_configured,
    'is_active', v_account.is_active,
    'is_legacy_default', v_account.is_legacy_default,
    'reviewed_at', v_account.reviewed_at
  );
end;
$$;

create or replace function public.set_merchant_payment_method_active(
  p_payment_method_id uuid,
  p_active boolean,
  p_submitted_by uuid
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
  if p_submitted_by is null then
    raise exception 'Submitting user is required';
  end if;

  update public.merchant_payment_accounts
  set is_active = p_active,
      updated_at = now()
  where id = p_payment_method_id
    and verification_status = 'APPROVED'
    and credentials_configured
  returning * into v_account;
  if not found then
    raise exception 'Only approved configured payment methods can be activated or deactivated';
  end if;
  if exists (
    select 1
    from public.merchant_payment_account_changes
    where payment_account_id = v_account.id
  ) then
    raise exception 'Resolve the pending payment method change before activating or deactivating it';
  end if;

  insert into public.merchant_payment_account_events (
    payment_account_id, merchant_id, actor_id, action
  ) values (
    v_account.id, v_account.merchant_id, p_submitted_by,
    case when p_active then 'ACTIVATED' else 'DEACTIVATED' end
  );

  return jsonb_build_object(
    'id', v_account.id,
    'is_active', v_account.is_active,
    'updated_at', v_account.updated_at
  );
end;
$$;

revoke all on function public.set_merchant_payment_method_active(uuid, boolean, uuid)
  from public, anon, authenticated;
grant execute on function public.set_merchant_payment_method_active(uuid, boolean, uuid)
  to service_role;

alter table public.merchant_payment_account_events
  drop constraint if exists merchant_payment_account_events_action_check;
alter table public.merchant_payment_account_events
  add constraint merchant_payment_account_events_action_check
  check (action in ('SUBMITTED', 'UPDATED', 'APPROVED', 'REJECTED', 'DISABLED', 'ACTIVATED', 'DEACTIVATED'));
