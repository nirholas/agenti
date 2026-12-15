-- x402 Strip Club schema. Idempotent: safe to run on an existing database.
-- Applied in a transaction by server/migrate.mjs (do not add begin/commit).

-- Every dance a tip (or a demo tap) bought. Feeds /api/club/tips, the live
-- stream and the leaderboard.
create table if not exists club_tips (
    ticket_id       text        primary key,
    dancer          text        not null,
    dance           text        not null,
    clip            text,
    label           text,
    payer           text,
    network         text,
    amount_atomics  bigint,
    asset           text,
    transaction     text,
    started_at      timestamptz not null,
    ends_at         timestamptz not null,
    demo            boolean     not null default false,
    created_at      timestamptz not null default now()
);

create index if not exists club_tips_created_at_idx on club_tips (created_at desc);
create index if not exists club_tips_dancer_created_idx on club_tips (dancer, created_at desc);
create index if not exists club_tips_payer_idx on club_tips (payer) where payer is not null;

-- One row per x402 payment transaction the server has seen. The primary key
-- on the signature is the replay guard: a reservation is an insert, so two
-- concurrent submits of the same transaction cannot both settle.
create table if not exists club_payments (
    signature       text        primary key,
    route           text        not null,
    payer           text,
    amount_atomics  bigint,
    network         text,
    status          text        not null default 'pending'
                    check (status in ('pending', 'settled', 'failed', 'timeout')),
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now()
);

create index if not exists club_payments_payer_idx on club_payments (payer);

-- Wallets the door turns away. Keyed on the base58 address as given (base58
-- is case-sensitive).
create table if not exists club_bans (
    wallet          text        primary key,
    reason          text,
    banned_by       text,
    created_at      timestamptz not null default now()
);
