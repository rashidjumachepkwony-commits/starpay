-- migration: fix handle_new_user trigger to set merchant_registration config for trigger bypass
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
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

  return new;
end;
$$;
