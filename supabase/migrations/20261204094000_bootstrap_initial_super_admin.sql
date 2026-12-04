create or replace function public.prevent_profile_privilege_changes()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.role is distinct from new.role
    and not public.is_super_admin()
    and not (
      auth.role() = 'service_role'
      and current_setting('app.initial_admin_bootstrap', true) = 'true'
    ) then
    raise exception 'Only a super administrator may change roles';
  end if;
  return new;
end;
$$;

create or replace function public.bootstrap_first_super_admin(p_email text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if nullif(btrim(p_email), '') is null then
    raise exception 'Account email is required';
  end if;
  if exists (select 1 from public.profiles where role = 'SUPER_ADMIN') then
    raise exception 'A super administrator has already been provisioned';
  end if;

  select id
  into v_user_id
  from public.profiles
  where lower(email) = lower(btrim(p_email))
  for update;

  if v_user_id is null then
    raise exception 'No StarPay profile matches that email';
  end if;

  perform set_config('app.initial_admin_bootstrap', 'true', true);
  update public.profiles
  set role = 'SUPER_ADMIN',
      updated_at = now()
  where id = v_user_id;

  return v_user_id;
end;
$$;

revoke all on function public.bootstrap_first_super_admin(text) from public, anon, authenticated;
grant execute on function public.bootstrap_first_super_admin(text) to service_role;
