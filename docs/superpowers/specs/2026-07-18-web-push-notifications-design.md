# Web Push notifications for MedAPP-Vue (with ntfy fallback)

## Context

MedAPP-Vue currently delivers medication reminders exclusively through ntfy: the external
cron-job.org scheduler hits `POST /api/reminders` every minute, the backend calls `sendNtfy()`
(`backend/lib/ntfy.js:10-21`), and the user must have separately installed the ntfy app and
subscribed it to a topic string configured in `ReminderSettingsModal.vue`. That manual, 4-step
setup is real friction for a family app where not everyone wants to install a third-party app.

A prior session (2026-07-17) approved a PWA-installability-only plan
(`~/.claude/plans/use-fable-mode-for-soft-sunset.md`, not yet executed) that deliberately deferred
Web Push to keep scope small. This spec supersedes that plan: it folds installability and Web
Push into one implementation, since Web Push requires a custom service worker
(`injectManifest` mode) rather than the plugin's default `generateSW` mode, and building
installability twice would be wasted work.

**Decision: add Web Push as a second notification channel, chosen automatically per user, with
ntfy retained as an automatic fallback** — not removed, not sent redundantly. A user who never
sets up Web Push keeps getting ntfy exactly as today; a user who enables Web Push on a device
stops needing ntfy on that account (unless their subscription goes stale, in which case the
system falls back to ntfy for that reminder). This avoids a breaking cutover and avoids duplicate
notifications for fully-configured users.

**Free-tier feasibility (confirmed, no plan upgrade needed on either service):**
- Vercel Hobby: no new function or cron — `/api/reminders` already runs every minute via the
  external cron-job.org scheduler (Vercel's own Hobby cron limit of 1x/day was never in play,
  see prior reminder-scheduler work). Web Push just adds a few more outbound HTTP calls per
  invocation, the same shape of work `sendNtfy` already does. Exact `maxDuration` ceiling on the
  current Vercel plan should be spot-checked during implementation as a diligence step, but the
  function already loops over users/tasks today within whatever that limit is.
- Web Push has **no per-message cost on any platform, including iOS** — this is the important
  distinction from the Capacitor/native-app alternative noted in prior mobile-app-options
  research, which requires a paid Apple Developer Program membership ($99/yr) for APNs
  certificates. Web Push to Safari (once added to home screen, iOS 16.4+) uses Apple's push
  service via the same free VAPID protocol as Chrome/Firefox — no developer account needed.
- Supabase free tier (500MB): the new `push_subscriptions` table holds single/low-double-digit
  rows (one per family member per device). Negligible.

## Architecture

```
Reminder due (cron -> POST /api/reminders)
  -> for each user with a due, uncompleted, notify=true task (existing reminder_log dedupe
     already applied before this point, unchanged):
       has any row in push_subscriptions for this user?
         yes -> sendWebPush() to each subscription
                 on 410/404 from a push service: delete that subscription row (self-healing)
                 if ALL subscriptions were dead/failed -> sendNtfy() as fallback for this reminder
         no  -> sendNtfy()  (existing behavior, fully unchanged)
```

No manual channel selection by the user — the system picks automatically based on whether an
active Web Push subscription exists, with ntfy as the safety net.

## Data model

New table, applied by hand in the Supabase SQL editor (no migration tooling in this project):

```sql
create table push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  username text not null,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

alter table push_subscriptions enable row level security;
```

One row per browser/device a user has enabled push on (phone + laptop = two rows). `endpoint` is
the dedupe key — re-subscribing the same device upserts its existing row. RLS **enabled, no
policies** — matching `reminder_log`/`reminder_settings` (the two newest, most analogous tables)
rather than the older `sheets`/`tasks`/`completions` pattern, since this table holds push
subscription secrets (`p256dh`/`auth` keys). With RLS enabled and no policies, Postgres denies all
access by default to anon/authenticated keys; the backend is unaffected either way since it uses
the Supabase service key, which bypasses RLS regardless.

## Backend changes

**New `backend/lib/webpush.js`** (mirrors the existing `ntfy.js` isolation pattern — one module,
one job):
- Wraps the `web-push` npm package.
- `sendWebPush(username, payload)`: loads all `push_subscriptions` rows for the user, sends to
  each, catches per-subscription errors. On HTTP 410/404, deletes that row. Returns whether at
  least one send succeeded, so the caller knows whether to fall back to ntfy.
- VAPID keypair generated once via the `web-push generate-vapid-keys` CLI, stored as
  `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` (a `mailto:` address, required by
  spec) in `backend/.env` locally and Vercel Project env vars in production — same pattern as the
  existing `REMINDER_*` secrets.

**`backend/routes/reminders.js`** (cron-triggered route): the per-user send step changes from
unconditional `sendNtfy` to the decision tree above. The existing `reminder_log` dedupe (one send
per task per day) happens before this decision and is unchanged — it prevents double-sends
regardless of which channel is chosen.

**New `backend/routes/pushSubscriptions.js`**:
- `POST /api/push-subscriptions` — body `{endpoint, keys: {p256dh, auth}}`, upserts a row scoped
  to `req.username` via the existing auth middleware.
- `DELETE /api/push-subscriptions` — body `{endpoint}`, removes a row ("disable push on this
  device").
- `GET /api/push-subscriptions/vapid-public-key` — returns the public key so the frontend doesn't
  need it hardcoded or exposed as a frontend build-time env var.

**`backend/routes/reminderSettings.js`** (test-push button): reuses the same channel-selection
logic, so testing accurately reflects real delivery behavior.

## Frontend changes

**`vite-plugin-pwa` in `injectManifest` mode** (supersedes the deferred `generateSW`-only plan):

- `frontend/src/sw.js` (new, custom service worker source):
  - `precacheAndRoute(self.__WB_MANIFEST)` precaches the static build shell only. No
    `runtimeCaching` route is registered for `/api/**` — live Supabase reads/writes via the
    optimistic-UI stores must never be served from cache (per existing CLAUDE.md constraint).
  - `self.addEventListener('push', ...)` parses the JSON payload (`{title, body}`) and calls
    `self.registration.showNotification()`.
  - `self.addEventListener('notificationclick', ...)` closes the notification and
    focuses/opens the app's root URL (single-page app, no routing needed).
- `frontend/vite.config.js`: `VitePWA({ strategies: 'injectManifest', srcDir: 'src', filename:
  'sw.js', registerType: 'autoUpdate', manifest: {...} })`. Manifest fields (name "Günlük
  Görevler", short_name "Görevler", `background_color`/`theme_color: '#12131A'` from the dark
  theme's `--bg` token), and `pwaAssets` icon generation from `frontend/public/favicon.svg`,
  carried over unchanged from the original installability plan.

**New `frontend/src/lib/push.js`** (parallel to `lib/api.js`):
- `subscribeToPush()`: feature-detects `'serviceWorker' in navigator && 'PushManager' in
  window`, calls `Notification.requestPermission()`, fetches the VAPID public key from the
  backend, calls `registration.pushManager.subscribe()`, POSTs the subscription to
  `/api/push-subscriptions`.
- `unsubscribeFromPush()`: `pushManager.getSubscription()` → `.unsubscribe()`, then
  `DELETE /api/push-subscriptions`.

**`ReminderSettingsModal.vue`**: adds an "Enable push on this device" button below the existing
ntfy fields (topic/enabled/lead-minutes, all unchanged), with a status line ("Enabled on this
device" / "Not enabled"). If `PushManager` isn't available (e.g. iOS Safari not yet added to home
screen), the button is replaced with a one-line Turkish hint pointing at Add to Home Screen,
rather than a button that would just fail.

## Error handling & edge cases

- **Permission denied**: surfaced inline ("Push izni reddedildi, tarayıcı ayarlarından
  değiştirebilirsiniz") rather than failing silently; ntfy remains available regardless.
- **Unsupported browser/OS**: feature-detected before showing the enable button (see above).
- **Multiple devices**: supported naturally — `push_subscriptions` is keyed by `endpoint`, not
  unique per user.
- **Stale subscription**: delete on 410/404, fall back to ntfy for that specific reminder (see
  Architecture).
- **Dedupe**: `reminder_log`'s one-send-per-task-per-day guarantee is unchanged and happens
  before the channel decision, so switching channels introduces no double-send risk.

## Out of scope

- Removing ntfy. It stays permanently as the fallback channel, per the "keep ntfy as fallback"
  decision — not a removal candidate for this project.
- Native app push (Capacitor/FCM/APNs) — separate alternative already documented in
  mobile-app-options memory, not pursued here.
- Any change to recurrence/visibility logic in `backend/lib/reminders.js` or
  `frontend/src/stores/tasks.js`.

## Rollback strategy

The app is already in a usable production state, so implementation must not risk it:

- **Tag the current `master` HEAD** as `pre-pwa-webpush` before any implementation work starts —
  a permanent, zero-cost marker of the last known-good state, predating any service
  worker/manifest/Web Push changes.
- **All implementation happens on a feature branch** (`feature/pwa-web-push`), not directly on
  `master`. Since Vercel auto-deploys production from pushes to `master` (per CLAUDE.md), this
  means production is completely unaffected for the entire duration of implementation and
  testing.
- **If anything goes wrong mid-implementation**: discard the branch. `master` was never touched,
  so there is nothing to roll back in production.
- **If the branch is merged and a problem surfaces afterward**: `git revert` the merge commit and
  push to `master` to redeploy the prior state (preferred — preserves history). The
  `pre-pwa-webpush` tag remains available as a hard reference point (`git reset --hard
  pre-pwa-webpush`) if a full rollback is ever needed instead.

No new tooling required — plain git tag + branch, consistent with the existing push-to-deploy
workflow.

## Verification plan

1. `web-push generate-vapid-keys`; add keys to `backend/.env` and Vercel env vars.
2. Apply the `push_subscriptions` SQL in Supabase's SQL editor.
3. `cd frontend && npm install && npm run build && npm run preview` — confirm manifest + custom
   `sw.js` (with push/notificationclick handlers) land in `dist/`.
4. DevTools → Application: confirm SW registers, manifest is correct (name/icons/colors);
   Lighthouse PWA audit passes installability.
5. Click "Enable push on this device," grant permission, confirm a row appears in
   `push_subscriptions`.
6. Use the existing test-push button in `ReminderSettingsModal.vue` → confirm a real OS-level
   notification appears (not just ntfy) when subscribed.
7. Manually delete the subscription row in Supabase, hit test-push again → confirm it 410s,
   cleans up (no-op, already gone), and falls back to ntfy.
8. Confirm normal task-tracking (load/check/uncheck/add) is unaffected — no `/api/*` caching
   regressions from the new service worker.
9. On iPhone: Add to Home Screen, enable push from within the installed app, background the app,
   trigger a test push, confirm it arrives as a native-style notification.
10. Regression-check the existing ntfy-only flow for a user who never enables Web Push — confirm
    nothing changed.
11. Spot-check current Vercel Hobby `maxDuration` setting against the reminders route's typical
    execution time (diligence item, not expected to be an issue).
