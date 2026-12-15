-- Whether a tip came from an AI agent (the club's /mcp endpoint, or a client
-- that names itself as one in User-Agent; see server/app.mjs). Feeds `agent`
-- in /api/club/tips and `agent_tip_count` in the leaderboard. Older rows were
-- never classified and stay false. Idempotent.
alter table club_tips add column if not exists agent boolean not null default false;
