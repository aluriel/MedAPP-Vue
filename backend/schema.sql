-- MedAPP-Vue — database schema (Supabase / Postgres)
-- =====================================================================
-- This project has NO migration tooling: schema changes are applied by
-- hand in the Supabase SQL editor. This file is the hand-maintained
-- record of the current live schema — keep it in sync whenever you run a
-- DDL statement against the database.
--
-- Fully verified 2026-07-18 against information_schema (columns +
-- constraints) on the live production DB. There are NO CHECK constraints
-- other than NOT NULL — in particular recurrence_type's allowed values
-- ('daily' | 'weekly' | 'every_n_days') are enforced by the app only.
--
-- Auth model: there is NO users/profiles table. Identity is the Supabase
-- Auth email local-part (`<username>@medapp.local` -> `username`). Every
-- row is scoped by that `username` string (not a foreign key).
--
-- Type notes worth remembering:
--   * sheets.id / tasks.id are TEXT — the client generates them with
--     crypto.randomUUID() and sends them in the insert.
--   * sheets.created_at / tasks.created_at are BIGINT epoch-milliseconds
--     (the backend sets `created_at: Date.now()`), NOT timestamptz.
--   * tasks.created_date and completions.date are TEXT ('YYYY-MM-DD'),
--     NOT the date type. reminder_log.reminder_date IS a real date.
--   * The reminder_*/push_subscriptions tables use timestamptz + now().
--   * DB defaults make a bare insert a recurring daily task
--     (recurring=true, recurrence_type='daily'); the app always sends
--     explicit values and sends recurrence_type=NULL for one-time tasks.
-- =====================================================================


-- ── sheets ────────────────────────────────────────────────────────────
-- Named task lists (the tabs). RLS DISABLED (intentional; backend uses the
-- service key which bypasses RLS anyway).
create table if not exists public.sheets (
  id          text    not null primary key,   -- client-generated uuid
  username    text    not null,
  name        text    not null,
  sort_order  integer not null default 0,
  created_at  bigint  not null                 -- epoch ms (Date.now()); no default
);


-- ── tasks ─────────────────────────────────────────────────────────────
-- Recurring or one-time tasks belonging to a sheet. RLS DISABLED.
create table if not exists public.tasks (
  id                   text    not null primary key,   -- client-generated uuid
  username             text    not null,
  sheet_id             text    not null references public.sheets(id),  -- tasks_sheet_id_fkey
  name                 text    not null,
  time                 text    not null default '',     -- 'HH:MM' local wall-clock; '' when unset
  notes                text    not null default '',
  recurring            boolean not null default true,
  recurrence_type      text             default 'daily',-- nullable; NULL = one-time task
                                                        -- (NOT NULL constraint DROPPED 2026-07-18 — see one-time-task bug fix)
  recurrence_interval  integer,                          -- only set when recurrence_type = 'every_n_days'
  created_date         text    not null,                -- 'YYYY-MM-DD' stored as text
  created_at           bigint  not null,                -- epoch ms (Date.now())
  sort_order           integer not null default 0,
  notify               boolean not null default false   -- per-task push opt-in
);


-- ── completions ───────────────────────────────────────────────────────
-- One row per task marked done per day (deleted on un-check). RLS DISABLED.
create table if not exists public.completions (
  username  text not null,
  task_id   text not null references public.tasks(id),  -- completions_task_id_fkey
  date      text not null,                     -- 'YYYY-MM-DD' stored as text
  primary key (username, task_id, date)        -- one row per done task per day
);


-- ── reminder_settings ─────────────────────────────────────────────────
-- Per-user push/reminder config. RLS ENABLED, no policies (service key only).
create table if not exists public.reminder_settings (
  username       text        not null primary key,
  ntfy_topic     text,
  ntfy_base_url  text,
  enabled        boolean     not null default false,
  lead_minutes   integer     not null default 0,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
alter table public.reminder_settings enable row level security;


-- ── reminder_log ──────────────────────────────────────────────────────
-- Push dedupe: one send per task per day. RLS ENABLED, no policies.
create table if not exists public.reminder_log (
  id             uuid        not null default gen_random_uuid() primary key,
  task_id        text        not null,
  username       text        not null,
  reminder_date  date        not null,
  sent_at        timestamptz not null default now(),
  unique (task_id, reminder_date)              -- reminder_log_task_id_reminder_date_key
);
alter table public.reminder_log enable row level security;


-- ── push_subscriptions ────────────────────────────────────────────────
-- One row per browser/device a user enabled Web Push on. RLS ENABLED, no policies.
create table if not exists public.push_subscriptions (
  id          uuid        not null default gen_random_uuid() primary key,
  username    text        not null,
  endpoint    text        not null unique,     -- push_subscriptions_endpoint_key
  p256dh      text        not null,
  auth        text        not null,
  created_at  timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
