create index if not exists transactions_merchant_status_created_idx
  on public.transactions(merchant_id, status, created_at desc);

create index if not exists transactions_merchant_amount_created_idx
  on public.transactions(merchant_id, amount, created_at desc);

create or replace function public.get_merchant_dashboard_summary(p_merchant_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with allowed as (
    select 1
    where exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and p.role = 'SUPER_ADMIN'
    )
       or exists (
      select 1
      from public.merchant_users mu
      where mu.merchant_id = p_merchant_id
        and mu.user_id = auth.uid()
        and mu.is_active = true
    )
  )
  select jsonb_build_object(
    'today_count',
      coalesce((
        select count(*)
        from public.transactions t
        where t.merchant_id = p_merchant_id
          and t.status = 'SUCCESS'
          and t.created_at >= ((now() at time zone 'Africa/Nairobi')::date::timestamp at time zone 'Africa/Nairobi')
      ), 0),
    'week_count',
      coalesce((
        select count(*)
        from public.transactions t
        where t.merchant_id = p_merchant_id
          and t.status = 'SUCCESS'
          and t.created_at >= ((now() at time zone 'Africa/Nairobi')::date - 7)::timestamp at time zone 'Africa/Nairobi'
      ), 0),
    'month_count',
      coalesce((
        select count(*)
        from public.transactions t
        where t.merchant_id = p_merchant_id
          and t.status = 'SUCCESS'
          and t.created_at >= date_trunc('month', now() at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi'
      ), 0)
  )
  from allowed;
$$;
