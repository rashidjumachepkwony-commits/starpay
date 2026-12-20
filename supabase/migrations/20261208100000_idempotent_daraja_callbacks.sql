create unique index if not exists transaction_callbacks_provider_request_id_key
  on public.transaction_callbacks(provider_request_id);
