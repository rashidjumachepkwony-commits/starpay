-- migration: fix merchant_users RLS to allow first-time merchant creation during signup
drop policy if exists merchant_users_owner_insert on public.merchant_users;
create policy merchant_users_owner_insert on public.merchant_users
  for insert to authenticated
  with check (public.is_super_admin() or public.is_merchant_owner(merchant_id));

-- also update the owner policy to be consistent
drop policy if exists merchant_users_owner_update on public.merchant_users;
create policy merchant_users_owner_update on public.merchant_users
  for update to authenticated
  using (public.is_super_admin() OR public.is_merchant_owner(merchant_id));
