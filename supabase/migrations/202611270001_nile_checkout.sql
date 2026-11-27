begin;

-- Existing Base rows, IDs, public links and atomic amounts remain intact.
create function invoxa.wallet_shape(address text, network integer) returns boolean
language sql immutable strict set search_path = pg_catalog as $$
  select case when network = 19501 then address ~ '^T[1-9A-HJ-NP-Za-km-z]{33}$'
    when network in (8453, 84532) then address ~ '^0x[0-9a-f]{40}$' else false end
$$;

create function invoxa.network_token(network integer) returns text
language sql immutable strict set search_path = pg_catalog as $$
  select case network
    when 8453 then '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
    when 84532 then '0x036cbd53842c5426634e7929541ec2318f3dcf7e'
    when 19501 then 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf'
  end
$$;

alter table invoxa.users drop constraint users_wallet_check,
  add constraint users_wallet_format check (invoxa.wallet_shape(wallet, 84532) or invoxa.wallet_shape(wallet, 19501));
alter table invoxa.auth_nonces add column chain_id integer,
  add column mobile_action boolean not null default false,
  add column mobile_result smallint,
  add constraint nonce_mobile_shape check (
    (not mobile_action and mobile_result is null) or
    (mobile_action and chain_id is not null and chain_id = 19501 and (mobile_result is null or mobile_result in (1, 2)))
  );
alter table invoxa.auth_nonces
  drop constraint auth_nonces_wallet_check,
  add constraint nonce_wallet_format check (invoxa.wallet_shape(wallet, coalesce(chain_id, 84532)));
alter table invoxa.sessions drop constraint sessions_chain_id_check,
  add constraint sessions_chain_id_check check (chain_id in (8453, 84532, 19501));

alter table invoxa.invoices alter column token drop expression,
  drop constraint invoices_recipient_check,
  drop constraint invoices_chain_id_check,
  add constraint invoices_network_terms check (
    invoxa.network_token(chain_id) is not null and token = invoxa.network_token(chain_id)
    and invoxa.wallet_shape(recipient, chain_id)
  );

create function invoxa.set_invoice_token() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  new.token := invoxa.network_token(new.chain_id);
  return new;
end
$$;
create trigger set_invoice_token before insert on invoxa.invoices
  for each row execute function invoxa.set_invoice_token();
revoke execute on function invoxa.set_invoice_token() from public;

alter table invoxa.payment_attempts add column payer text,
  add column unsigned_transaction jsonb,
  add column candidate_hash text check (candidate_hash is null or (chain_id = 84532 and candidate_hash ~ '^0x[0-9a-f]{64}$')),
  add column review_reason text,
  add constraint attempts_payer_format check (payer is null or invoxa.wallet_shape(payer, chain_id)),
  add constraint attempts_direct_terms check (
    provider <> 'direct-testnet' or (chain_id in (84532, 19501) and payer is not null
      and reference ~ '^[0-9a-f]{64}$'
      and (provider_payment_id is null or
        (chain_id = 84532 and provider_payment_id ~ '^0x[0-9a-f]{64}$') or
        (chain_id = 19501 and provider_payment_id ~ '^[0-9a-f]{64}$')))
  );
create index attempts_reconcile on invoxa.payment_attempts (updated_at)
  where provider = 'direct-testnet' and status = 'submitted';

alter table invoxa.payments drop constraint payments_transaction_hash_check,
  drop constraint payments_payer_check,
  drop constraint payments_recipient_check,
  drop constraint payments_check,
  add constraint payments_network_terms check (
    invoxa.network_token(chain_id) is not null and token = invoxa.network_token(chain_id)
    and invoxa.wallet_shape(payer, chain_id) and invoxa.wallet_shape(recipient, chain_id)
    and ((chain_id in (8453, 84532) and transaction_hash ~ '^0x[0-9a-f]{64}$')
      or (chain_id = 19501 and transaction_hash ~ '^[0-9a-f]{64}$'))
  );

-- Provision a separate LOGIN role with membership in this role for PAYMENT_DATABASE_URL.
grant update (mobile_result) on invoxa.auth_nonces to invoxa_app;

create role invoxa_reconciler nologin;
grant usage on schema invoxa to invoxa_reconciler;
grant select on invoxa.invoices, invoxa.payments, invoxa.payment_attempts to invoxa_reconciler;
grant insert on invoxa.payments, invoxa.payment_attempts to invoxa_reconciler;
grant update (status, revision, updated_at) on invoxa.invoices to invoxa_reconciler;
grant update (status, provider_payment_id, candidate_hash, unsigned_transaction, review_reason, updated_at)
  on invoxa.payment_attempts to invoxa_reconciler;
create policy reconciler_invoices on invoxa.invoices to invoxa_reconciler
  using (chain_id in (84532, 19501)) with check (chain_id in (84532, 19501));
create policy reconciler_attempts on invoxa.payment_attempts to invoxa_reconciler
  using (chain_id in (84532, 19501) and provider = 'direct-testnet')
  with check (chain_id in (84532, 19501) and provider = 'direct-testnet');
create policy reconciler_payments on invoxa.payments to invoxa_reconciler
  using (chain_id in (84532, 19501)) with check (chain_id in (84532, 19501));

-- Merchant-facing review projection omits wallet session references and unsigned payloads.
create view invoxa.payment_review as
  select invoice_id, chain_id, coalesce(provider_payment_id, candidate_hash) as transaction_hash,
    review_reason, updated_at
  from invoxa.payment_attempts
  where provider = 'direct-testnet' and status = 'needs_review';
revoke all on invoxa.payment_review from public;
grant select on invoxa.payment_review to invoxa_app;

commit;
