alter table public.merchant_payment_accounts
  add column if not exists party_b_shortcode text;

update public.merchant_payment_accounts
set party_b_shortcode = business_shortcode
where party_b_shortcode is null;

create or replace function public.default_party_b_shortcode()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.party_b_shortcode is null then
    new.party_b_shortcode := new.business_shortcode;
  end if;
  return new;
end;
$$;

drop trigger if exists merchant_payment_accounts_default_party_b_shortcode
  on public.merchant_payment_accounts;
create trigger merchant_payment_accounts_default_party_b_shortcode
  before insert on public.merchant_payment_accounts
  for each row execute function public.default_party_b_shortcode();

drop trigger if exists merchant_payment_account_changes_default_party_b_shortcode
  on public.merchant_payment_account_changes;
create trigger merchant_payment_account_changes_default_party_b_shortcode
  before insert on public.merchant_payment_account_changes
  for each row execute function public.default_party_b_shortcode();

alter table public.merchant_payment_accounts
  alter column party_b_shortcode set not null;

alter table public.merchant_payment_accounts
  add constraint merchant_payment_accounts_party_b_shortcode_check
  check (party_b_shortcode ~ '^[0-9]{5,12}$');

alter table public.merchant_payment_account_changes
  add column if not exists party_b_shortcode text;

update public.merchant_payment_account_changes
set party_b_shortcode = business_shortcode
where party_b_shortcode is null;

alter table public.merchant_payment_account_changes
  alter column party_b_shortcode set not null;

alter table public.merchant_payment_account_changes
  drop constraint if exists merchant_payment_account_changes_action_check;
alter table public.merchant_payment_account_changes
  add constraint merchant_payment_account_changes_action_check
  check (action in ('UPSERT', 'UPDATE', 'DELETE'));

alter table public.merchant_payment_account_changes
  drop constraint if exists merchant_payment_account_changes_credentials_check;
alter table public.merchant_payment_account_changes
  add constraint merchant_payment_account_changes_credentials_check
  check (
    (action = 'UPSERT' and ciphertext is not null and nonce is not null and octet_length(nonce) = 12)
    or (action in ('UPDATE', 'DELETE') and ciphertext is null and nonce is null)
  );

grant select (party_b_shortcode) on public.merchant_payment_accounts to authenticated;
grant select (party_b_shortcode) on public.merchant_payment_account_changes to authenticated;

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

  select * into v_account
  from public.merchant_payment_accounts
  where merchant_id = p_merchant_id
    and provider = p_provider
    and environment = p_environment
  for update;

  if not found then
    insert into public.merchant_payment_accounts (
      merchant_id, provider, account_type, business_shortcode, party_b_shortcode,
      environment, transaction_type, verification_status,
      credentials_configured, submitted_by
    ) values (
      p_merchant_id, p_provider, p_account_type, p_business_shortcode, p_party_b_shortcode,
      p_environment, p_transaction_type, 'PENDING',
      false, p_submitted_by
    )
    on conflict (merchant_id, provider, environment) do nothing
    returning * into v_account;

    if found then
      v_created := true;
    else
      select * into v_account
      from public.merchant_payment_accounts
      where merchant_id = p_merchant_id
        and provider = p_provider
        and environment = p_environment
      for update;
    end if;
  end if;

  insert into public.merchant_payment_account_changes (
    payment_account_id, merchant_id, environment, action, account_type,
    business_shortcode, party_b_shortcode, transaction_type, ciphertext, nonce, submitted_by, created_at
  ) values (
    v_account.id, p_merchant_id, p_environment, 'UPSERT', p_account_type,
    p_business_shortcode, p_party_b_shortcode, p_transaction_type,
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
        ciphertext = excluded.ciphertext,
        nonce = excluded.nonce,
        submitted_by = excluded.submitted_by,
        created_at = now();

  insert into public.merchant_payment_account_events (
    payment_account_id, merchant_id, actor_id, action
  ) values (
    v_account.id,
    p_merchant_id,
    p_submitted_by,
    case when v_created then 'SUBMITTED' else 'UPDATED' end
  );

  return jsonb_build_object(
    'id', v_account.id,
    'merchant_id', v_account.merchant_id,
    'provider', v_account.provider,
    'account_type', v_account.account_type,
    'business_shortcode', v_account.business_shortcode,
    'party_b_shortcode', v_account.party_b_shortcode,
    'environment', v_account.environment,
    'transaction_type', v_account.transaction_type,
    'verification_status', v_account.verification_status,
    'credentials_configured', v_account.credentials_configured,
    'updated_at', v_account.updated_at
  );
end;
$$;

revoke all on function public.save_merchant_payment_account(
  uuid, text, text, text, text, public.payment_environment, text, uuid, text, text
) from public, anon, authenticated;
grant execute on function public.save_merchant_payment_account(
  uuid, text, text, text, text, public.payment_environment, text, uuid, text, text
) to service_role;

create or replace function public.request_merchant_payment_account_update(
  p_payment_account_id uuid,
  p_party_b_shortcode text,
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
  if p_party_b_shortcode !~ '^[0-9]{5,12}$' then
    raise exception 'Till number must contain 5 to 12 digits';
  end if;

  select * into v_account
  from public.merchant_payment_accounts
  where id = p_payment_account_id
  for update;
  if not found then
    raise exception 'Payment account not found';
  end if;
  if v_account.account_type <> 'BUY_GOODS' or not v_account.credentials_configured
    or v_account.verification_status <> 'APPROVED' then
    raise exception 'Only approved Buy Goods accounts can request a Till number update';
  end if;
  if exists (
    select 1 from public.merchant_payment_account_changes
    where payment_account_id = v_account.id
  ) then
    raise exception 'A payment account change is already awaiting review';
  end if;

  insert into public.merchant_payment_account_changes (
    payment_account_id, merchant_id, environment, action, account_type,
    business_shortcode, party_b_shortcode, transaction_type, ciphertext, nonce,
    submitted_by, created_at
  ) values (
    v_account.id, v_account.merchant_id, v_account.environment, 'UPDATE', v_account.account_type,
    v_account.business_shortcode, p_party_b_shortcode, v_account.transaction_type,
    null, null, p_submitted_by, now()
  );

  insert into public.merchant_payment_account_events (
    payment_account_id, merchant_id, actor_id, action
  ) values (v_account.id, v_account.merchant_id, p_submitted_by, 'UPDATED');

  return jsonb_build_object(
    'id', v_account.id,
    'environment', v_account.environment,
    'business_shortcode', v_account.business_shortcode,
    'party_b_shortcode', p_party_b_shortcode,
    'action', 'UPDATE'
  );
end;
$$;

revoke all on function public.request_merchant_payment_account_update(uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function public.request_merchant_payment_account_update(uuid, text, uuid)
  to service_role;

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

      v_final_status := 'APPROVED';
      v_action := 'APPROVED';
      update public.merchant_payment_accounts
      set account_type = v_change.account_type,
          business_shortcode = v_change.business_shortcode,
          party_b_shortcode = v_change.party_b_shortcode,
          transaction_type = v_change.transaction_type,
          credentials_configured = true,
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
    'merchant_id', v_account.merchant_id,
    'account_type', v_account.account_type,
    'business_shortcode', v_account.business_shortcode,
    'party_b_shortcode', v_account.party_b_shortcode,
    'environment', v_account.environment,
    'verification_status', v_account.verification_status,
    'credentials_configured', v_account.credentials_configured,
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
