begin;

create role invoxa_app nologin;
create schema invoxa;
revoke all on schema invoxa from public;
grant usage on schema invoxa to invoxa_app;

create type invoxa.invoice_status as enum
  ('draft', 'pending', 'processing', 'paid', 'expired', 'cancelled', 'needs_review');

create table invoxa.users (
  id uuid primary key default gen_random_uuid(),
  wallet text not null unique check (wallet ~ '^0x[0-9a-f]{40}$'),
  display_name text check (char_length(display_name) between 1 and 80),
  created_at timestamptz not null default now()
);

create table invoxa.auth_nonces (
  id_hash text primary key check (id_hash ~ '^[0-9a-f]{64}$'),
  nonce text not null unique check (nonce ~ '^[0-9a-f]{32}$'),
  wallet text not null check (wallet ~ '^0x[0-9a-f]{40}$'),
  message text not null,
  expires_at timestamptz not null
);
create index auth_nonces_expiry on invoxa.auth_nonces (expires_at);

create table invoxa.sessions (
  id_hash text primary key check (id_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid not null references invoxa.users on delete cascade,
  chain_id integer not null check (chain_id in (8453, 84532)),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index sessions_expiry on invoxa.sessions (expires_at);
create index sessions_user on invoxa.sessions (user_id);

create table invoxa.rate_limits (
  scope text not null,
  key text not null,
  bucket timestamptz not null,
  hits integer not null check (hits > 0),
  primary key (scope, key, bucket)
);
create index rate_limits_expiry on invoxa.rate_limits (bucket);

create table invoxa.invoices (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null,
  user_id uuid not null references invoxa.users on delete restrict,
  invoice_number text not null unique check (invoice_number ~ '^INV-[0-9A-F]{12}$'),
  public_id text unique check (public_id ~ '^[A-Za-z0-9_-]{32}$'),
  merchant_name text check (char_length(merchant_name) between 1 and 80),
  recipient text not null check (recipient ~ '^0x[0-9a-f]{40}$'),
  chain_id integer not null check (chain_id in (8453, 84532)),
  token text generated always as (
    case chain_id
      when 8453 then '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
      when 84532 then '0x036cbd53842c5426634e7929541ec2318f3dcf7e'
    end
  ) stored not null,
  client_name text check (char_length(client_name) between 1 and 100),
  client_email text check (char_length(client_email) between 1 and 254),
  description text not null check (char_length(trim(description)) between 1 and 1000),
  amount_atomic bigint not null check (amount_atomic > 0),
  due_date date,
  status invoxa.invoice_status not null default 'draft',
  revision integer not null default 1 check (revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  unique (user_id, chain_id, request_id),
  unique (id, chain_id),
  check (
    (published_at is null and public_id is null and merchant_name is null and status in ('draft', 'cancelled'))
    or
    (published_at is not null and public_id is not null and merchant_name is not null and status <> 'draft')
  ),
  check (published_at is null or due_date is null or due_date >= (published_at at time zone 'UTC')::date)
);
create index invoices_recent on invoxa.invoices (user_id, chain_id, created_at desc, id desc);
create index invoices_status on invoxa.invoices (user_id, chain_id, status);

create table invoxa.payment_attempts (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null,
  chain_id integer not null,
  provider text not null check (provider <> ''),
  provider_payment_id text check (provider_payment_id <> ''),
  reference text not null unique check (reference <> ''),
  status text not null default 'created' check (status in ('created', 'submitted', 'verified', 'failed', 'needs_review')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (chain_id, provider, provider_payment_id),
  unique (id, invoice_id, chain_id),
  foreign key (invoice_id, chain_id) references invoxa.invoices (id, chain_id) on delete restrict
);
create index attempts_invoice on invoxa.payment_attempts (invoice_id, chain_id);

create table invoxa.payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null,
  chain_id integer not null,
  attempt_id uuid not null unique,
  transaction_hash text not null check (transaction_hash ~ '^0x[0-9a-f]{64}$'),
  log_index integer not null check (log_index >= 0),
  block_number bigint not null check (block_number >= 0),
  payer text not null check (payer ~ '^0x[0-9a-f]{40}$'),
  recipient text not null check (recipient ~ '^0x[0-9a-f]{40}$'),
  token text not null,
  amount_atomic bigint not null check (amount_atomic > 0),
  confirmed_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (chain_id, transaction_hash, log_index),
  check (
    (chain_id = 8453 and token = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913')
    or (chain_id = 84532 and token = '0x036cbd53842c5426634e7929541ec2318f3dcf7e')
  ),
  foreign key (attempt_id, invoice_id, chain_id) references invoxa.payment_attempts (id, invoice_id, chain_id) on delete restrict
);
create index payments_invoice on invoxa.payments (invoice_id, chain_id, confirmed_at desc);
create index payments_recent on invoxa.payments (chain_id, confirmed_at desc, id desc);

create function invoxa.guard_invoice() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  if tg_op = 'INSERT' then
    if new.status not in ('draft', 'pending') or not exists (
      select 1 from invoxa.users where id = new.user_id and wallet = new.recipient
    ) then
      raise exception 'Invalid initial invoice state';
    end if;
    return new;
  end if;

  if row(new.id, new.user_id, new.request_id, new.invoice_number, new.recipient, new.chain_id, new.created_at)
    is distinct from row(old.id, old.user_id, old.request_id, old.invoice_number, old.recipient, old.chain_id, old.created_at)
  then
    raise exception 'Invoice identity is immutable';
  end if;

  if old.status <> 'draft' and row(new.public_id, new.merchant_name, new.published_at, new.client_name,
    new.client_email, new.description, new.amount_atomic, new.due_date)
    is distinct from row(old.public_id, old.merchant_name, old.published_at, old.client_name,
    old.client_email, old.description, old.amount_atomic, old.due_date)
  then
    raise exception 'Finalized invoice terms are immutable';
  end if;

  if new.status = old.status then return new; end if;

  if not (
    (old.status = 'draft' and new.status in ('pending', 'cancelled'))
    or (old.status = 'pending' and new.status = 'cancelled'
      and (old.due_date is null or old.due_date >= (now() at time zone 'UTC')::date))
    or ((not pg_has_role(current_user, 'invoxa_app', 'member')
      or exists (select 1 from pg_roles where rolname = current_user and rolsuper)) and (
      (old.status = 'pending' and new.status in ('processing', 'expired', 'needs_review'))
      or (old.status = 'processing' and new.status in ('paid', 'pending', 'needs_review', 'expired'))
      or (old.status in ('expired', 'cancelled') and old.published_at is not null and new.status = 'needs_review')
      or (old.status = 'needs_review' and new.status = 'paid')
    ))
  ) then
    raise exception 'Invalid invoice transition';
  end if;

  if new.status = 'paid' and not exists (
    select 1 from invoxa.payments
    where invoice_id = new.id and chain_id = new.chain_id and recipient = new.recipient
      and amount_atomic = new.amount_atomic
  ) then
    raise exception 'A verified payment is required';
  end if;
  return new;
end;
$$;
create trigger guard_invoice before insert or update on invoxa.invoices
for each row execute function invoxa.guard_invoice();

create view invoxa.invoice_read with (security_invoker = true) as
select i.*,
  case when status = 'pending' and due_date < (now() at time zone 'UTC')::date
    then 'expired'::invoxa.invoice_status else status end as effective_status
from invoxa.invoices i;

alter table invoxa.users enable row level security;
alter table invoxa.auth_nonces enable row level security;
alter table invoxa.sessions enable row level security;
alter table invoxa.rate_limits enable row level security;
alter table invoxa.invoices enable row level security;
alter table invoxa.payment_attempts enable row level security;
alter table invoxa.payments enable row level security;

-- The application authenticates SIWE sessions and supplies merchant and chain predicates.
-- Browser-facing Supabase roles receive no access to this schema.
create policy app_users on invoxa.users to invoxa_app using (true) with check (true);
create policy app_nonces on invoxa.auth_nonces to invoxa_app using (true) with check (true);
create policy app_sessions on invoxa.sessions to invoxa_app using (true) with check (true);
create policy app_limits on invoxa.rate_limits to invoxa_app using (true) with check (true);
create policy app_invoices on invoxa.invoices to invoxa_app using (true) with check (true);
create policy app_payment_reads on invoxa.payments for select to invoxa_app using (true);

grant select, insert on invoxa.users to invoxa_app;
grant update (display_name) on invoxa.users to invoxa_app;
grant select, insert, delete on invoxa.auth_nonces, invoxa.sessions to invoxa_app;
grant select, insert, update, delete on invoxa.rate_limits to invoxa_app;
grant select, insert on invoxa.invoices to invoxa_app;
grant update (public_id, merchant_name, client_name, client_email, description, amount_atomic,
  due_date, status, revision, updated_at, published_at) on invoxa.invoices to invoxa_app;
grant select on invoxa.invoice_read, invoxa.payments to invoxa_app;
revoke execute on function invoxa.guard_invoice() from public;

commit;
