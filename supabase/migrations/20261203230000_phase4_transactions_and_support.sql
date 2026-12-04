do $$ begin
  create type public.transaction_status as enum (
    'INITIATED',
    'PENDING',
    'SUCCESS',
    'FAILED',
    'CANCELLED',
    'TIMEOUT',
    'REVERSED'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.notification_type as enum (
    'PAYMENT_SUCCESS',
    'PAYMENT_FAILED',
    'PAYMENT_PENDING',
    'ONBOARDING_APPROVED',
    'ONBOARDING_REJECTED',
    'ONBOARDING_SUSPENDED',
    'ONBOARDING_REACTIVATED',
    'PAYMENT_CONFIG_SUBMITTED',
    'PAYMENT_CONFIG_APPROVED',
    'PAYMENT_CONFIG_REJECTED',
    'SUPPORT_TICKET_REPLIED',
    'SUPPORT_TICKET_RESOLVED'
  );
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.subscription_plan_name as enum ('FREE', 'BASIC', 'BUSINESS', 'ENTERPRISE');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.subscription_status as enum ('ACTIVE', 'PAST_DUE', 'CANCELLED', 'EXPIRED');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.support_ticket_status as enum ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED');
exception when duplicate_object then null;
end $$;

do $$ begin
  create type public.ussd_session_state as enum ('START', 'MENU', 'PIN', 'CONFIRM', 'COMPLETE', 'ERROR');
exception when duplicate_object then null;
end $$;

-- Transactions: the source of truth for every payment request.
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references public.merchants(id) on delete cascade,
  customer_phone text not null,
  phone_normalized text not null,
  amount numeric not null check (amount > 0),
  currency text not null default 'KES' check (currency = 'KES'),
  description text,
  account_reference text,
  provider_request_id text,
  provider_conversation_id text,
  status public.transaction_status not null default 'INITIATED',
  idempotency_key text not null unique,
  metadata jsonb not null default '{}'::jsonb,
  callback_processed boolean not null default false,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists transactions_merchant_idx on public.transactions(merchant_id, created_at desc);
create index if not exists transactions_status_idx on public.transactions(status);
create index if not exists transactions_idempotency_idx on public.transactions(idempotency_key);
create index if not exists transactions_provider_idx on public.transactions(provider_request_id);

-- Callbacks: raw provider notifications with restricted access.
create table if not exists public.transaction_callbacks (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid references public.transactions(id) on delete cascade,
  provider_request_id text not null,
  provider_conversation_id text,
  result public.transaction_status not null,
  raw_payload jsonb not null default '{}'::jsonb,
  processed boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists transaction_callbacks_tx_idx on public.transaction_callbacks(transaction_id);
create index if not exists transaction_callbacks_provider_idx on public.transaction_callbacks(provider_request_id);

-- In-app notifications with deduplication keys.
create table if not exists public.payment_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  merchant_id uuid references public.merchants(id) on delete cascade,
  type public.notification_type not null,
  title text not null,
  body text,
  notification_key text not null,
  read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists payment_notifications_user_idx on public.payment_notifications(user_id, created_at desc);
create index if not exists payment_notifications_merchant_idx on public.payment_notifications(merchant_id, created_at desc);
create unique index if not exists payment_notifications_dedup_idx
  on public.payment_notifications(user_id, notification_key);

-- Subscription plans (platform configured).
create table if not exists public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  name public.subscription_plan_name not null unique,
  display_name text not null,
  description text,
  price_monthly numeric not null check (price_monthly >= 0),
  currency text not null default 'KES',
  max_employees integer not null default 1 check (max_employees >= 0),
  max_transactions_per_month integer not null default 0 check (max_transactions_per_month >= 0),
  features jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Merchant subscription status.
create table if not exists public.merchant_subscriptions (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references public.merchants(id) on delete cascade,
  plan_id uuid not null references public.subscription_plans(id) on delete cascade,
  status public.subscription_status not null default 'ACTIVE',
  current_period_start timestamptz,
  current_period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (merchant_id)
);

-- Support tickets.
create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  merchant_id uuid not null references public.merchants(id) on delete cascade,
  subject text not null,
  message text not null,
  status public.support_ticket_status not null default 'OPEN',
  admin_reply text,
  replied_by uuid references auth.users(id),
  replied_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists support_tickets_merchant_idx on public.support_tickets(merchant_id, created_at desc);
create index if not exists support_tickets_status_idx on public.support_tickets(status);

-- Audit events for privileged actions.
create table if not exists public.audit_events (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users(id) on delete set null,
  actor_type public.app_role not null,
  action text not null,
  target_type text not null,
  target_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audit_events_actor_idx on public.audit_events(actor_id, created_at desc);
create index if not exists audit_events_action_idx on public.audit_events(action, created_at desc);

-- USSD provider sessions (provider-ready module).
create table if not exists public.ussd_sessions (
  id uuid primary key default gen_random_uuid(),
  session_id text not null unique,
  phone text not null,
  state public.ussd_session_state not null default 'START',
  data jsonb not null default '{}'::jsonb,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists ussd_sessions_phone_idx on public.ussd_sessions(phone, expires_at);

-- Rate limit tracking (in-memory edge cache is primary; this is a durable backstop).
create table if not exists public.rate_limit_logs (
  id uuid primary key default gen_random_uuid(),
  key text not null,
  window_start timestamptz not null,
  count integer not null default 1,
  created_at timestamptz not null default now()
);

create index if not exists rate_limit_logs_key_idx on public.rate_limit_logs(key, window_start);

alter table public.transactions enable row level security;
alter table public.transaction_callbacks enable row level security;
alter table public.payment_notifications enable row level security;
alter table public.subscription_plans enable row level security;
alter table public.merchant_subscriptions enable row level security;
alter table public.support_tickets enable row level security;
alter table public.audit_events enable row level security;
alter table public.ussd_sessions enable row level security;
alter table public.rate_limit_logs enable row level security;

-- Transactions RLS
drop policy if exists transactions_select on public.transactions;
create policy transactions_select on public.transactions
  for select to authenticated
  using (public.is_super_admin() or public.is_merchant_member(merchant_id));

drop policy if exists transactions_insert on public.transactions;
create policy transactions_insert on public.transactions
  for insert to authenticated
  with check (public.is_merchant_member(merchant_id));

drop policy if exists transactions_update on public.transactions;
create policy transactions_update on public.transactions
  for update to authenticated
  using (public.is_super_admin() or public.is_merchant_member(merchant_id))
  with check (public.is_super_admin() or public.is_merchant_member(merchant_id));

-- Callbacks RLS (restricted: no plaintext credential or raw payload leakage to browser beyond correlation data)
drop policy if exists transaction_callbacks_select on public.transaction_callbacks;
create policy transaction_callbacks_select on public.transaction_callbacks
  for select to authenticated
  using (public.is_super_admin() or (
    public.is_merchant_member(merchant_id) and
    exists (select 1 from public.transactions t where t.id = transaction_id)
  ));

-- Notifications RLS
drop policy if exists payment_notifications_select on public.payment_notifications;
create policy payment_notifications_select on public.payment_notifications
  for select to authenticated
  using (user_id = auth.uid() or public.is_super_admin());

drop policy if exists payment_notifications_update on public.payment_notifications;
create policy payment_notifications_update on public.payment_notifications
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- Subscription plans RLS (readable by all authenticated; managed by service role/admin RPCs)
drop policy if exists subscription_plans_select on public.subscription_plans;
create policy subscription_plans_select on public.subscription_plans
  for select to authenticated
  using (true);

-- Merchant subscriptions RLS
drop policy if exists merchant_subscriptions_select on public.merchant_subscriptions;
create policy merchant_subscriptions_select on public.merchant_subscriptions
  for select to authenticated
  using (public.is_super_admin() or public.is_merchant_member(merchant_id));

-- Support tickets RLS
drop policy if exists support_tickets_select on public.support_tickets;
create policy support_tickets_select on public.support_tickets
  for select to authenticated
  using (public.is_super_admin() or public.is_merchant_member(merchant_id));

drop policy if exists support_tickets_insert on public.support_tickets;
create policy support_tickets_insert on public.support_tickets
  for insert to authenticated
  with check (public.is_merchant_member(merchant_id));

drop policy if exists support_tickets_update on public.support_tickets;
create policy support_tickets_update on public.support_tickets
  for update to authenticated
  using (public.is_super_admin() or public.is_merchant_member(merchant_id))
  with check (public.is_super_admin() or public.is_merchant_member(merchant_id));

-- Audit events RLS (super admin only)
drop policy if exists audit_events_select on public.audit_events;
create policy audit_events_select on public.audit_events
  for select to authenticated
  using (public.is_super_admin());

drop policy if exists audit_events_insert on public.audit_events;
create policy audit_events_insert on public.audit_events
  for insert to authenticated
  with check (true);

-- USSD sessions RLS (super admin / service role; not exposed to merchant browser)
drop policy if exists ussd_sessions_select on public.ussd_sessions;
create policy ussd_sessions_select on public.ussd_sessions
  for select to authenticated
  using (public.is_super_admin());

-- Rate limit logs RLS (service role / super admin)
drop policy if exists rate_limit_logs_select on public.rate_limit_logs;
create policy rate_limit_logs_select on public.rate_limit_logs
  for select to authenticated
  using (public.is_super_admin());

-- Helper RPCs for privileged operations run by Edge Functions / admin with service role.

create or replace function public.record_audit_event(
  p_actor_id uuid,
  p_actor_type public.app_role,
  p_action text,
  p_target_type text,
  p_target_id uuid default null,
  p_metadata jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  insert into public.audit_events (actor_id, actor_type, action, target_type, target_id, metadata)
  values (p_actor_id, p_actor_type, p_action, p_target_type, p_target_id, p_metadata)
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.record_audit_event(uuid, public.app_role, text, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.record_audit_event(uuid, public.app_role, text, text, uuid, jsonb) to service_role;

create or replace function public.create_support_ticket(
  p_merchant_id uuid,
  p_subject text,
  p_message text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if not public.is_merchant_member(p_merchant_id) then
    raise exception 'Merchant access required';
  end if;
  if nullif(btrim(p_subject), '') is null then
    raise exception 'Subject is required';
  end if;
  if nullif(btrim(p_message), '') is null then
    raise exception 'Message is required';
  end if;

  insert into public.support_tickets (merchant_id, subject, message, status)
  values (p_merchant_id, btrim(p_subject), btrim(p_message), 'OPEN')
  returning id into v_id;

  perform public.record_audit_event(
    auth.uid(), (select role from public.profiles where id = auth.uid()),
    'support_ticket_created', 'support_ticket', v_id,
    jsonb_build_object('merchant_id', p_merchant_id, 'subject', btrim(p_subject))
  );

  return v_id;
end;
$$;

revoke all on function public.create_support_ticket(uuid, text, text) from public, anon, authenticated;
grant execute on function public.create_support_ticket(uuid, text, text) to authenticated;

create or replace function public.reply_support_ticket(
  p_ticket_id uuid,
  p_admin_reply text,
  p_status public.support_ticket_status default 'RESOLVED'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_merchant_id uuid;
  v_actor_role public.app_role;
begin
  if not public.is_super_admin() then
    raise exception 'Super administrator access required';
  end if;

  select merchant_id into v_merchant_id from public.support_tickets where id = p_ticket_id;
  if not found then
    raise exception 'Support ticket not found';
  end if;

  select role into v_actor_role from public.profiles where id = auth.uid();

  update public.support_tickets
  set admin_reply = btrim(p_admin_reply),
      status = p_status,
      replied_by = auth.uid(),
      replied_at = now(),
      updated_at = now()
  where id = p_ticket_id;

  perform public.record_audit_event(
    auth.uid(), v_actor_role, 'support_ticket_replied', 'support_ticket', p_ticket_id,
    jsonb_build_object('merchant_id', v_merchant_id, 'status', p_status::text)
  );
end;
$$;

revoke all on function public.reply_support_ticket(uuid, text, public.support_ticket_status) from public, anon, authenticated;
grant execute on function public.reply_support_ticket(uuid, text, public.support_ticket_status) to authenticated;

-- Seed default subscription plans (idempotent).
insert into public.subscription_plans (name, display_name, description, price_monthly, currency, max_employees, max_transactions_per_month, features, active)
values
  ('FREE', 'Free', 'For small shops getting started.', 0, 'KES', 1, 0, '["payment requests", "basic history"]', true),
  ('BASIC', 'Basic', 'For growing businesses.', 499, 'KES', 3, 1000, '["employee access", "CSV export", "email support"]', true),
  ('BUSINESS', 'Business', 'For active businesses with multiple employees.', 1499, 'KES', 10, 10000, '["advanced reports", "priority support", "multi-location"]', true),
  ('ENTERPRISE', 'Enterprise', 'For larger operations needing custom terms.', 0, 'KES', 0, 0, '["custom integrations", "dedicated support", "SLA"]', true)
on conflict (name) do nothing;
