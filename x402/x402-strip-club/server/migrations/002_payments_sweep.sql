-- Background sweeper (server/app.mjs) and optional retention look payments up
-- by status and age. Idempotent.
create index if not exists club_payments_status_updated_idx on club_payments (status, updated_at);
