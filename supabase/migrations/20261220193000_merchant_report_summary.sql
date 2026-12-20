create index if not exists transactions_merchant_created_status_idx
  on public.transactions(merchant_id, created_at desc, status);

create or replace function public.get_merchant_transaction_report(
  p_merchant_id uuid,
  p_start timestamptz,
  p_end timestamptz,
  p_previous_start timestamptz,
  p_previous_end timestamptz
)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with allowed as (
    select 1
    where public.is_super_admin()
       or exists (
         select 1
         from public.merchant_users mu
         where mu.merchant_id = p_merchant_id
           and mu.user_id = auth.uid()
           and mu.is_active = true
       )
  ),
  current_period as (
    select t.*
    from public.transactions t
    cross join allowed
    where t.merchant_id = p_merchant_id
      and t.created_at >= p_start
      and t.created_at < p_end
  ),
  previous_period as (
    select t.*
    from public.transactions t
    cross join allowed
    where t.merchant_id = p_merchant_id
      and t.created_at >= p_previous_start
      and t.created_at < p_previous_end
  )
  select jsonb_build_object(
    'summary', jsonb_build_object(
      'total_transactions', (select count(*) from current_period),
      'successful_transactions', (select count(*) from current_period where status = 'SUCCESS'),
      'pending_transactions', (select count(*) from current_period where status in ('INITIATED', 'PENDING')),
      'failed_transactions', (select count(*) from current_period where status = 'FAILED'),
      'cancelled_transactions', (select count(*) from current_period where status = 'CANCELLED'),
      'timeout_transactions', (select count(*) from current_period where status = 'TIMEOUT'),
      'reversed_transactions', (select count(*) from current_period where status = 'REVERSED'),
      'successful_amount', coalesce((select sum(amount) from current_period where status = 'SUCCESS'), 0),
      'previous_successful_amount', coalesce((select sum(amount) from previous_period where status = 'SUCCESS'), 0),
      'previous_successful_transactions', (select count(*) from previous_period where status = 'SUCCESS')
    ),
    'status_breakdown',
      (select coalesce(jsonb_object_agg(status, status_count), '{}'::jsonb)
       from (
         select status::text, count(*)::integer as status_count
         from current_period
         group by status
       ) status_counts),
    'payment_method_breakdown',
      (select coalesce(jsonb_object_agg(payment_method, payment_count), '{}'::jsonb)
       from (
         select coalesce(payment_type, 'UNKNOWN') as payment_method, count(*)::integer as payment_count
         from current_period
         group by coalesce(payment_type, 'UNKNOWN')
       ) method_counts),
    'daily_breakdown',
      (select coalesce(jsonb_agg(jsonb_build_object(
        'date', day,
        'transaction_count', transaction_count,
        'successful_count', successful_count,
        'successful_amount', successful_amount
      ) order by day), '[]'::jsonb)
      from (
        select
          to_char(created_at at time zone 'Africa/Nairobi', 'YYYY-MM-DD') as day,
          count(*)::integer as transaction_count,
          count(*) filter (where status = 'SUCCESS')::integer as successful_count,
          coalesce(sum(amount) filter (where status = 'SUCCESS'), 0) as successful_amount
        from current_period
        group by to_char(created_at at time zone 'Africa/Nairobi', 'YYYY-MM-DD')
      ) daily),
    'transactions',
      (select coalesce(jsonb_agg(jsonb_build_object(
        'id', id,
        'customer_phone', customer_phone,
        'amount', amount,
        'description', description,
        'account_reference', account_reference,
        'payment_type', payment_type,
        'business_shortcode', business_shortcode,
        'status', status,
        'created_at', created_at,
        'processed_at', processed_at,
        'metadata', metadata
      ) order by created_at desc), '[]'::jsonb)
      from (
        select *
        from current_period
        order by created_at desc
        limit 5000
      ) report_transactions)
  )
  from allowed;
$$;
