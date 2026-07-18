# MedAPP-Vue — Daily Medication / Task Tracker

A personal/family daily-task tracker (Turkish UI, "Günlük Görevler") for tracking recurring medications and tasks, with optional push-notification reminders. Vue 3 SPA + Express API, sharing a Supabase project with the original vanilla `MedAPP` app.

> Note: the parent `../CLAUDE.md` describes a generic Python "WAT" (Workflows/Agents/Tools) framework. **It does not apply to this project** — MedAPP-Vue is a JS web app with the structure below. Follow this file for anything under `MedAPP-Vue/`.

## Stack

- **Frontend:** Vue 3 (`<script setup>`) + Vite + Pinia. Single page, no vue-router. Turkish-language UI.
- **Backend:** Express 5 (CommonJS). Runs locally via `node server.js`; on Vercel it's a single serverless function.
- **Data/auth:** Supabase (Postgres + Supabase Auth). Shared project with the vanilla `../MedAPP` app.
- **Push:** ntfy (medication reminders). Scheduler is external (cron-job.org).
- **Deploy:** Vercel (Hobby). Static Vite build + one serverless function under `/api`.

## Layout

```
frontend/            Vue 3 app (Vite)
  src/components/     AppShell, TaskList, TaskCard, AddTaskForm, BulkAddModal,
                     HelpModal, ReminderSettingsModal, SheetTabs, DateStrip, LoginView
  src/stores/        Pinia: tasks.js (main), reminders.js (notification settings)
  src/lib/           api.js (fetch wrapper), supabase.js (client, anon key)
  src/assets/        design-system.css (all styling; "Midnight Ritual" dark theme + light)
backend/
  server.js          Express app; routes mounted under both '' and '/api'
  routes/            sheets, tasks, completions, reminderSettings, reminders
  middleware/        auth.js (Supabase user token), cronAuth.js (shared-secret)
  lib/               supabase.js (service key client), reminders.js (pure date/recurrence logic), ntfy.js
  .env               SUPABASE_*, REMINDER_* (gitignored — never commit)
api/[...path].js     Vercel entry: re-exports backend/server.js
vercel.json          build config + REQUIRED /api rewrite (see Deploy)
.github/workflows/   reminder-check.yml (DISABLED — see Scheduler)
```

## Auth model

Supabase Auth only — **there is no `users`/`profiles` table.** Users log in with `<username>@medapp.local` / password (created in the Supabase dashboard). Every backend request derives identity in `backend/middleware/auth.js`:

```js
req.username = user.email.split('@')[0];
```

All rows are scoped by this `username` string (not a FK). Every route filters `.eq('username', req.username)`.

## Data model (Supabase; no migration files — schema is applied by hand in the SQL editor)

The hand-maintained schema of record is [`backend/schema.sql`](backend/schema.sql) — update it whenever you run DDL against the DB. Note `sheets.id`/`tasks.id` are `text` (client-generated uuid) and `sheets.created_at`/`tasks.created_at` are `bigint` epoch-ms, while the newer reminder/push tables use `timestamptz`. `tasks.recurrence_type` is nullable (null = one-time task).

- **sheets** — `id, username, name, sort_order, created_at`. Named task lists (tabs).
- **tasks** — `id, sheet_id, username, name, time` (HH:MM), `notes, sort_order, created_date, created_at, recurring, recurrence_type` (`daily`/`weekly`/`every_n_days`), `recurrence_interval, notify` (bool, per-task push opt-in, default false). `id` column type is **`text`** (client generates via `crypto.randomUUID()`).
- **completions** — `username, task_id, date` (one row per done task per day; deleted on un-check).
- **reminder_settings** — `username` (PK), `ntfy_topic, ntfy_base_url, enabled, lead_minutes, ...`. RLS enabled, no policies.
- **reminder_log** — `id, task_id, username, reminder_date, sent_at`, `unique(task_id, reminder_date)`. Push dedupe (once per task per day). RLS enabled, no policies.
- **push_subscriptions** — `id, username, endpoint` (unique), `p256dh, auth, created_at`. One row per browser/device a user has enabled Web Push on. RLS enabled, no policies (same as reminder_log/reminder_settings).

RLS is **disabled** on sheets/tasks/completions (intentional, inherited from the vanilla app); the backend uses the Supabase **secret/service key** which bypasses RLS anyway. The frontend uses the **anon/publishable key** (hardcoded in `frontend/src/lib/supabase.js` — publishable, intentional) and never touches the DB directly; all data goes through the Express API.

## Push reminders (Web Push + ntfy fallback)

- Per-user config in `reminder_settings` (ntfy topic, enable, lead time), managed via `ReminderSettingsModal.vue` + `stores/reminders.js`. Per-device Web Push subscriptions live in `push_subscriptions`, managed via the same modal + `lib/push.js`.
- Per-task opt-in via `tasks.notify` (bell toggle on `TaskCard.vue`, and a toggle in `AddTaskForm.vue`; default off).
- A push fires only when **all three** hold: `reminder_settings.enabled` + `tasks.notify` + a `tasks.time`, and the task is due today and not yet completed.
- **Channel selection is automatic per user, via `backend/lib/notify.js`'s `sendReminder()`:** if the user has any row in `push_subscriptions`, Web Push is tried first (`backend/lib/webpush.js`); a stale subscription (410/404) is deleted automatically. ntfy (`backend/lib/ntfy.js`) is only used as a fallback — when there are no subscriptions, or every subscription failed. Exactly one channel fires per reminder, never both. `sendReminder()` is called from both `routes/reminders.js` (the cron endpoint) and `routes/reminderSettings.js` (`/test`), so test-push behavior matches real delivery.
- Web Push requires a service worker (`frontend/src/sw.js`, built via `vite-plugin-pwa` in `injectManifest` mode) with `push`/`notificationclick` handlers, and VAPID keys (`VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`VAPID_SUBJECT`) in both `backend/.env` and Vercel env vars.
- Cron endpoint: `POST /api/reminders`, guarded by `x-cron-secret` = `REMINDER_CRON_SECRET` (see `middleware/cronAuth.js`). Returns `{ checked, sent, alreadySent, errors }`.
- Timezone: `task.time` is local wall-clock, interpreted via `REMINDER_TIMEZONE` (default `Europe/Istanbul`) since the function runs in UTC.

## Scheduler

**cron-job.org** hits `POST https://med-app-vue.vercel.app/api/reminders` every minute with the `x-cron-secret` header. The `.github/workflows/reminder-check.yml` file exists but is **disabled** — GitHub Actions `schedule` proved too unreliable/delayed for medication timing. Do not re-enable it as the primary scheduler.

## Deploy (Vercel)

- Push to `master` → Vercel auto-deploys production. Production URL: `https://med-app-vue.vercel.app`.
- `vercel.json` serves the static build from `frontend/dist` and **must** keep the rewrite:
  ```json
  "rewrites": [ { "source": "/api/(.*)", "destination": "/api/[...path]" } ]
  ```
  **Do not remove it.** Without it, the `[...path]` catch-all only matches single-segment `/api/<resource>` paths; nested `/api/<resource>/<id>` (all DELETE/PATCH-by-id) 404 at Vercel's edge and silently fail while the optimistic UI removes items until refresh.
- Production secrets (`REMINDER_CRON_SECRET`, `REMINDER_TIMEZONE`, `REMINDER_WINDOW_MINUTES`, Supabase keys) live in Vercel Project → Environment Variables, and in `backend/.env` for local dev. Never commit `.env`.

## Local dev

```
cd backend  && npm install && npm start        # http://localhost:3001
cd frontend && npm install && npm run dev       # http://localhost:5173 (proxies /api → :3001)
```
Both use the same shared Supabase project as production, so local changes hit real data.

## Conventions

- **Optimistic UI:** stores update local state immediately, then fire the API call (see `stores/tasks.js`). A silently-failing API write shows as "works until refresh."
- **Styling:** all in `frontend/src/assets/design-system.css` — reuse existing classes/patterns; supports dark (default) + light via `[data-theme]`.
- **UI text is Turkish.** Match it.
- Backend recurrence logic in `backend/lib/reminders.js` mirrors `isTaskVisibleOnDate` in `frontend/src/stores/tasks.js` — keep the two in sync.
- No migration tooling: schema changes are pasted into the Supabase SQL editor by hand; document the SQL when you change the schema.
