drop policy if exists merchant_users_owner_insert on public.merchant_users;
create policy merchant_users_owner_insert on public.merchant_users
  for insert to authenticated
  with check (public.is_super_admin() or public.is_merchant_owner(merchant_id));
