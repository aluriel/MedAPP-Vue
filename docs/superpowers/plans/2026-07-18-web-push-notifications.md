# Web Push Notifications (with ntfy fallback) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make MedAPP-Vue installable as a PWA and add Web Push as the primary reminder-delivery channel, automatically falling back to the existing ntfy transport when Web Push isn't set up or a subscription has gone stale — without ever breaking the currently-working ntfy flow.

**Architecture:** A custom service worker (`vite-plugin-pwa` in `injectManifest` mode) precaches the static app shell and handles `push`/`notificationclick` events. The backend gains a `push_subscriptions` table, a `web-push`-based sender, and a shared `sendReminder()` decision function that tries Web Push first and falls back to `sendNtfy()` — reused by both the cron-triggered reminder route and the manual test-push button. The frontend gains a subscribe/unsubscribe helper and a button in the existing settings modal.

**Tech Stack:** `vite-plugin-pwa` (injectManifest strategy), `workbox-precaching`, `@vite-pwa/assets-generator`, `web-push` (npm), Node's built-in `node:test`.

## Global Constraints

- `vite-plugin-pwa` must be `^1.3.0`+ (confirmed compatible with this project's Vite `^8.1.1`).
- No `runtimeCaching` rule may ever match `/api/**` — the service worker must only precache the static build shell. Live Supabase reads/writes via the optimistic-UI stores must never be served from cache.
- All new user-facing UI copy is Turkish, matching the rest of the app.
- ntfy is never removed and never sent redundantly — exactly one channel fires per reminder: Web Push if the user has any subscription that succeeds, otherwise ntfy.
- **No test framework exists in this codebase** (confirmed: no jest/vitest/mocha, no `*.test.js` files anywhere in the repo). Use Node's built-in `node:test` + `node:assert/strict` (zero new dependency) for pure backend logic only. Routes, the service worker, and all browser/device behavior are verified manually via the exact steps in each task — do not introduce a new test framework for this feature.
- All schema changes are applied by hand in the Supabase SQL editor (no migration tooling exists) and documented in `CLAUDE.md`, per existing project convention.
- Secrets (VAPID keys) go only in `backend/.env` (local, gitignored) and Vercel Project env vars (prod) — never committed.
- All implementation happens on branch `feature/pwa-web-push`, never directly on `master` — `master` is already tagged `pre-pwa-webpush` as the rollback point, and Vercel auto-deploys production from pushes to `master`.

---

### Task 1: Feature branch + `push_subscriptions` table

**Files:**
- Modify: `CLAUDE.md` (Data model section)

**Interfaces:**
- Produces: `push_subscriptions` table (`id`, `username`, `endpoint` unique, `p256dh`, `auth`, `created_at`) that Task 3/5 read and write.

- [ ] **Step 1: Create the feature branch**

```bash
git checkout -b feature/pwa-web-push
```

Expected: `Switched to a new branch 'feature/pwa-web-push'`. All remaining tasks happen on this branch.

- [ ] **Step 2: Apply the schema change in Supabase**

Open the Supabase SQL editor for this project and run:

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

Expected: table created with no errors. RLS is **enabled with no policies** here (unlike `sheets`/`tasks`/`completions`, which have RLS fully disabled) — matching `reminder_log`/`reminder_settings`, since this table holds push subscription secrets. This denies all anon/authenticated access by default; the backend is unaffected since it uses the service key, which bypasses RLS regardless.

- [ ] **Step 3: Document the new table in `CLAUDE.md`**

In the "Data model" section, after the `reminder_log` bullet, add:

```markdown
- **push_subscriptions** — `id, username, endpoint` (unique), `p256dh, auth, created_at`. One row per browser/device a user has enabled Web Push on. RLS enabled, no policies (same as reminder_log/reminder_settings).
```

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: document push_subscriptions table"
```

---

### Task 2: VAPID keys + `web-push` dependency

**Files:**
- Modify: `backend/package.json`
- Modify: `backend/.env` (gitignored — not committed)

**Interfaces:**
- Produces: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` env vars that Task 3 reads.

- [ ] **Step 1: Install `web-push`**

```bash
cd backend && npm install web-push
```

Expected: `backend/package.json` now lists `web-push` under `dependencies`.

- [ ] **Step 2: Generate a VAPID keypair**

```bash
npx web-push generate-vapid-keys
```

Expected output:
```
=======================================

Public Key:
<a long base64url string>

Private Key:
<a long base64url string>

=======================================
```

- [ ] **Step 3: Add the keys to `backend/.env`**

Append (using the values from Step 2, and your own contact email for the subject):

```
VAPID_PUBLIC_KEY=<public key from step 2>
VAPID_PRIVATE_KEY=<private key from step 2>
VAPID_SUBJECT=mailto:serhat.pinar@gmail.com
```

- [ ] **Step 4: Add the same three env vars to Vercel**

In the Vercel dashboard → Project → Settings → Environment Variables, add `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` with the same values (Production environment). This is a manual dashboard action — cannot be scripted.

- [ ] **Step 5: Commit**

```bash
git add backend/package.json backend/package-lock.json
git commit -m "feat: add web-push dependency"
```

(`.env` is gitignored, nothing to commit there.)

---

### Task 3: `backend/lib/webpush.js`

**Files:**
- Create: `backend/lib/webpush.js`
- Test: `backend/lib/webpush.test.js`

**Interfaces:**
- Consumes: `push_subscriptions` table (Task 1), `VAPID_*` env vars (Task 2).
- Produces: `sendWebPush(username, { title, body }) -> Promise<boolean>` and `isStaleSubscriptionError(statusCode) -> boolean`, both consumed by Task 4.

- [ ] **Step 1: Write the failing test**

Create `backend/lib/webpush.test.js`:

```js
require('dotenv').config({ path: require('node:path').join(__dirname, '../.env') });
const test = require('node:test');
const assert = require('node:assert/strict');
const { isStaleSubscriptionError } = require('./webpush');

test('isStaleSubscriptionError treats 410 Gone as stale', () => {
  assert.equal(isStaleSubscriptionError(410), true);
});

test('isStaleSubscriptionError treats 404 Not Found as stale', () => {
  assert.equal(isStaleSubscriptionError(404), true);
});

test('isStaleSubscriptionError treats a 500 as not stale', () => {
  assert.equal(isStaleSubscriptionError(500), false);
});

test('isStaleSubscriptionError treats undefined as not stale', () => {
  assert.equal(isStaleSubscriptionError(undefined), false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backend && node --test lib/webpush.test.js`
Expected: FAIL — `Cannot find module './webpush'`.

- [ ] **Step 3: Write the implementation**

Create `backend/lib/webpush.js`:

```js
const webpush = require('web-push');
const db = require('./supabase');

// VAPID setup is lazy so simply requiring this module (e.g. to reuse
// isStaleSubscriptionError) never throws when VAPID_* env vars aren't set.
let vapidConfigured = false;
function ensureVapidConfigured() {
  if (vapidConfigured) return;
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT,
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
  vapidConfigured = true;
}

// 410 Gone / 404 Not Found from a push service mean the subscription is dead
// and will never succeed again — anything else (e.g. a transient 5xx) is not
// grounds for deleting the row.
function isStaleSubscriptionError(statusCode) {
  return statusCode === 404 || statusCode === 410;
}

async function sendWebPush(username, { title, body }) {
  ensureVapidConfigured();

  const { data: subs, error } = await db
    .from('push_subscriptions')
    .select('*')
    .eq('username', username);
  if (error) throw error;
  if (!subs || subs.length === 0) return false;

  const payload = JSON.stringify({ title, body });
  let anySucceeded = false;

  for (const sub of subs) {
    const subscription = {
      endpoint: sub.endpoint,
      keys: { p256dh: sub.p256dh, auth: sub.auth },
    };
    try {
      await webpush.sendNotification(subscription, payload);
      anySucceeded = true;
    } catch (err) {
      if (isStaleSubscriptionError(err.statusCode)) {
        await db.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
      }
    }
  }

  return anySucceeded;
}

module.exports = { sendWebPush, isStaleSubscriptionError };
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd backend && node --test lib/webpush.test.js`
Expected: PASS — 4 tests passing, 0 failing.

- [ ] **Step 5: Commit**

```bash
git add backend/lib/webpush.js backend/lib/webpush.test.js
git commit -m "feat: add sendWebPush with stale-subscription cleanup"
```

---

### Task 4: `backend/lib/notify.js` (channel-selection logic)

**Files:**
- Create: `backend/lib/notify.js`
- Test: `backend/lib/notify.test.js`

**Interfaces:**
- Consumes: `sendWebPush` (Task 3), `sendNtfy` (existing `backend/lib/ntfy.js`).
- Produces: `sendReminder(username, { title, message }, { ntfy_topic, ntfy_base_url }, deps?) -> Promise<'webpush' | 'ntfy' | null>`, consumed by Task 6 and Task 7.

- [ ] **Step 1: Write the failing tests**

Create `backend/lib/notify.test.js`:

```js
require('dotenv').config({ path: require('node:path').join(__dirname, '../.env') });
const test = require('node:test');
const assert = require('node:assert/strict');
const { sendReminder } = require('./notify');

test('sendReminder uses webpush when a subscription exists, skips ntfy', async () => {
  let ntfyCalled = false;
  const result = await sendReminder(
    'serhat',
    { title: 'Hatırlatma', message: 'Saat geldi' },
    { ntfy_topic: 'some-topic' },
    {
      sendWebPush: async () => true,
      sendNtfy: async () => { ntfyCalled = true; },
    }
  );
  assert.equal(result, 'webpush');
  assert.equal(ntfyCalled, false);
});

test('sendReminder falls back to ntfy when no push subscription succeeded', async () => {
  let ntfyArgs = null;
  const result = await sendReminder(
    'serhat',
    { title: 'Hatırlatma', message: 'Saat geldi' },
    { ntfy_topic: 'some-topic', ntfy_base_url: 'https://ntfy.sh' },
    {
      sendWebPush: async () => false,
      sendNtfy: async (args) => { ntfyArgs = args; },
    }
  );
  assert.equal(result, 'ntfy');
  assert.deepEqual(ntfyArgs, {
    baseUrl: 'https://ntfy.sh',
    topic: 'some-topic',
    title: 'Hatırlatma',
    message: 'Saat geldi',
  });
});

test('sendReminder returns null when push fails and no ntfy topic is configured', async () => {
  const result = await sendReminder(
    'serhat',
    { title: 'Hatırlatma', message: 'Saat geldi' },
    {},
    { sendWebPush: async () => false }
  );
  assert.equal(result, null);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && node --test lib/notify.test.js`
Expected: FAIL — `Cannot find module './notify'`.

- [ ] **Step 3: Write the implementation**

Create `backend/lib/notify.js`:

```js
const { sendWebPush } = require('./webpush');
const { sendNtfy } = require('./ntfy');

// Tries Web Push first (if the user has any active subscription), falls back
// to ntfy only when Web Push wasn't possible — never sends both, so a fully
// configured user gets exactly one notification per reminder.
async function sendReminder(username, { title, message }, { ntfy_topic, ntfy_base_url } = {}, deps = {}) {
  const push = deps.sendWebPush || sendWebPush;
  const ntfy = deps.sendNtfy || sendNtfy;

  const sentViaPush = await push(username, { title, body: message });
  if (sentViaPush) return 'webpush';

  if (!ntfy_topic) return null;
  await ntfy({ baseUrl: ntfy_base_url, topic: ntfy_topic, title, message });
  return 'ntfy';
}

module.exports = { sendReminder };
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && node --test lib/notify.test.js`
Expected: PASS — 3 tests passing, 0 failing.

- [ ] **Step 5: Commit**

```bash
git add backend/lib/notify.js backend/lib/notify.test.js
git commit -m "feat: add sendReminder channel-selection logic"
```

---

### Task 5: `POST/DELETE /push-subscriptions` + VAPID public key route

**Files:**
- Create: `backend/routes/pushSubscriptions.js`
- Modify: `backend/server.js`

**Interfaces:**
- Consumes: `req.username` from `backend/middleware/auth.js` (existing), `push_subscriptions` table (Task 1).
- Produces: `GET /push-subscriptions/vapid-public-key`, `POST /push-subscriptions`, `DELETE /push-subscriptions`, consumed by Task 11 (`frontend/src/lib/push.js`).

- [ ] **Step 1: Create the route file**

Create `backend/routes/pushSubscriptions.js`:

```js
const express = require('express');
const router = express.Router();
const db = require('../lib/supabase');
const auth = require('../middleware/auth');

router.use(auth);

router.get('/vapid-public-key', (req, res) => {
  res.json({ publicKey: process.env.VAPID_PUBLIC_KEY });
});

router.post('/', async (req, res) => {
  const { endpoint, keys } = req.body || {};
  if (!endpoint || !keys?.p256dh || !keys?.auth) {
    return res.status(400).json({ error: 'endpoint and keys required' });
  }
  const { error } = await db
    .from('push_subscriptions')
    .upsert(
      { username: req.username, endpoint, p256dh: keys.p256dh, auth: keys.auth },
      { onConflict: 'endpoint' }
    );
  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json({ ok: true });
});

router.delete('/', async (req, res) => {
  const { endpoint } = req.body || {};
  if (!endpoint) return res.status(400).json({ error: 'endpoint required' });
  const { error } = await db
    .from('push_subscriptions')
    .delete()
    .eq('username', req.username)
    .eq('endpoint', endpoint);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

module.exports = router;
```

- [ ] **Step 2: Register the route in `backend/server.js`**

Change:

```js
const sheets            = require('./routes/sheets');
const tasks             = require('./routes/tasks');
const completions       = require('./routes/completions');
const reminderSettings  = require('./routes/reminderSettings');
const reminders         = require('./routes/reminders');

// Mount under both bare paths (local) and /api (Vercel rewrite forwards /api/*).
for (const base of ['', '/api']) {
  app.use(`${base}/sheets`,           sheets);
  app.use(`${base}/tasks`,            tasks);
  app.use(`${base}/completions`,      completions);
  app.use(`${base}/reminder-settings`, reminderSettings);
  app.use(`${base}/reminders`,        reminders);
}
```

To:

```js
const sheets            = require('./routes/sheets');
const tasks             = require('./routes/tasks');
const completions       = require('./routes/completions');
const reminderSettings  = require('./routes/reminderSettings');
const reminders         = require('./routes/reminders');
const pushSubscriptions = require('./routes/pushSubscriptions');

// Mount under both bare paths (local) and /api (Vercel rewrite forwards /api/*).
for (const base of ['', '/api']) {
  app.use(`${base}/sheets`,             sheets);
  app.use(`${base}/tasks`,              tasks);
  app.use(`${base}/completions`,        completions);
  app.use(`${base}/reminder-settings`,  reminderSettings);
  app.use(`${base}/reminders`,          reminders);
  app.use(`${base}/push-subscriptions`, pushSubscriptions);
}
```

- [ ] **Step 3: Manual smoke test (auth wiring)**

Start the backend: `cd backend && npm start`

In another terminal:
```bash
curl -i http://localhost:3001/push-subscriptions/vapid-public-key
```
Expected: `HTTP/1.1 401 Unauthorized` with body `{"error":"Missing token"}` — confirms the route is registered and auth middleware is active. (Full authenticated flow is verified end-to-end in Task 14, once the frontend can obtain a real session token.)

- [ ] **Step 4: Commit**

```bash
git add backend/routes/pushSubscriptions.js backend/server.js
git commit -m "feat: add push subscription endpoints"
```

---

### Task 6: Wire `sendReminder` into the cron reminder route

**Files:**
- Modify: `backend/routes/reminders.js`

**Interfaces:**
- Consumes: `sendReminder` (Task 4).

- [ ] **Step 1: Replace the ntfy-only send with the channel-selection logic**

Replace the full contents of `backend/routes/reminders.js` with:

```js
const express = require('express');
const router = express.Router();
const db = require('../lib/supabase');
const cronAuth = require('../middleware/cronAuth');
const { getLocalNow, isTaskDueOnDate, shouldNotifyNow } = require('../lib/reminders');
const { sendReminder } = require('../lib/notify');

router.use(cronAuth);

const WINDOW_MINUTES = Number(process.env.REMINDER_WINDOW_MINUTES) || 6;
const TIMEZONE = process.env.REMINDER_TIMEZONE || 'Europe/Istanbul';

router.post('/', async (req, res) => {
  const { dateStr, hhmm } = getLocalNow(TIMEZONE);
  const summary = { checked: 0, sent: 0, alreadySent: 0, errors: 0 };

  const { data: settingsRows, error: settingsErr } = await db
    .from('reminder_settings')
    .select('*')
    .eq('enabled', true);
  if (settingsErr) return res.status(500).json({ error: settingsErr.message });

  for (const settings of settingsRows) {
    const { username, ntfy_topic, ntfy_base_url, lead_minutes } = settings;

    const [tasksRes, completionsRes] = await Promise.all([
      db.from('tasks').select('*').eq('username', username),
      db.from('completions').select('*').eq('username', username),
    ]);
    if (tasksRes.error || completionsRes.error) { summary.errors++; continue; }
    const tasks = tasksRes.data;
    const completions = completionsRes.data;

    for (const task of tasks) {
      summary.checked++;
      if (!task.notify) continue;
      if (!task.time) continue;

      const completedToday = completions.some(c => c.task_id === task.id && c.date === dateStr);
      if (completedToday) continue;
      if (!isTaskDueOnDate(task, dateStr, completions)) continue;
      if (!shouldNotifyNow(task, hhmm, lead_minutes, WINDOW_MINUTES)) continue;

      const { error: logErr } = await db
        .from('reminder_log')
        .insert({ task_id: task.id, username, reminder_date: dateStr });

      if (logErr) {
        if (logErr.code === '23505') summary.alreadySent++;
        else summary.errors++;
        continue;
      }

      try {
        const channel = await sendReminder(username, {
          title: task.name || 'Hatırlatma',
          message: task.notes || `Saat ${task.time} - görev zamanı geldi`,
        }, { ntfy_topic, ntfy_base_url });
        if (channel) summary.sent++;
        else summary.errors++;
      } catch {
        summary.errors++;
      }
    }
  }

  res.json(summary);
});

module.exports = router;
```

**Behavior change to note in review:** the old code had `if (!ntfy_topic) continue;` right after destructuring `settings`, which skipped a user's tasks entirely if they hadn't set an ntfy topic. That check is removed here — a user can now be `enabled: true` with no ntfy topic at all and rely purely on a Web Push subscription. If a user has neither, `sendReminder` returns `null` and that task is now counted in `summary.errors` instead of being silently skipped further upstream — this is intentional and makes the cron summary more informative, not a regression.

- [ ] **Step 2: Manual smoke test**

With the backend running and `REMINDER_CRON_SECRET` set in `backend/.env`:

```bash
curl -s -X POST http://localhost:3001/reminders -H "x-cron-secret: <your REMINDER_CRON_SECRET value>"
```

Expected: a JSON object shaped like `{"checked":N,"sent":0,"alreadySent":0,"errors":0}` (exact numbers depend on your current tasks/time — the important thing is a 200 response with this shape, not a crash). This confirms the route still runs end-to-end with the new `sendReminder` import.

- [ ] **Step 3: Commit**

```bash
git add backend/routes/reminders.js
git commit -m "feat: send reminders via Web Push with ntfy fallback"
```

---

### Task 7: Wire `sendReminder` into the test-push button

**Files:**
- Modify: `backend/routes/reminderSettings.js`

**Interfaces:**
- Consumes: `sendReminder` (Task 4).

- [ ] **Step 1: Replace the test route's ntfy-only call**

Replace the full contents of `backend/routes/reminderSettings.js` with:

```js
const express = require('express');
const router = express.Router();
const db = require('../lib/supabase');
const auth = require('../middleware/auth');
const { sendReminder } = require('../lib/notify');

router.use(auth);

const DEFAULTS = { ntfy_topic: '', ntfy_base_url: '', enabled: false, lead_minutes: 0 };

router.get('/', async (req, res) => {
  const { data, error } = await db
    .from('reminder_settings')
    .select('*')
    .eq('username', req.username)
    .maybeSingle();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || { username: req.username, ...DEFAULTS });
});

router.patch('/', async (req, res) => {
  const { ntfy_topic, ntfy_base_url, enabled, lead_minutes } = req.body;
  const row = {
    username: req.username,
    ntfy_topic, ntfy_base_url, enabled, lead_minutes,
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await db
    .from('reminder_settings')
    .upsert(row, { onConflict: 'username' })
    .select()
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

router.post('/test', async (req, res) => {
  const topic = req.body?.topic;
  try {
    const channel = await sendReminder(req.username, {
      title: 'MedAPP',
      message: 'Test bildirimi - her şey çalışıyor!',
    }, { ntfy_topic: topic, ntfy_base_url: req.body?.ntfy_base_url });
    if (!channel) return res.status(400).json({ error: 'Push aboneliği veya ntfy konu adı gerekli' });
    res.json({ ok: true, channel });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

module.exports = router;
```

**Behavior change to note in review:** the old code required `topic` in the request body and returned 400 immediately if missing. Now `topic` is optional — a user with an active Web Push subscription can test without ever having filled in an ntfy topic. The 400 case now fires only when `sendReminder` finds neither channel available (returns `null`).

- [ ] **Step 2: Manual smoke test (auth wiring only)**

```bash
curl -i -X POST http://localhost:3001/reminder-settings/test -H "Content-Type: application/json" -d '{"topic":"x"}'
```
Expected: `HTTP/1.1 401 Unauthorized` — confirms the route still requires auth. Full authenticated behavior (does a real notification arrive?) is verified in Task 14.

- [ ] **Step 3: Commit**

```bash
git add backend/routes/reminderSettings.js
git commit -m "feat: test-push button uses Web Push with ntfy fallback"
```

---

### Task 8: Frontend PWA dependencies + square icon source

**Files:**
- Modify: `frontend/package.json`
- Create: `frontend/public/pwa-icon-source.svg`

**Interfaces:**
- Produces: `pwa-icon-source.svg`, consumed by Task 9's `pwaAssets` config.

- [ ] **Step 1: Install the PWA build dependencies**

```bash
cd frontend && npm install -D vite-plugin-pwa@^1.3.0 workbox-precaching@^7 @vite-pwa/assets-generator@latest
```

Expected: `frontend/package.json` now lists all three under `devDependencies`, with no peer-dependency conflict errors against `vite@^8.1.1`.

- [ ] **Step 2: Create a square copy of the brand mark for icon generation**

`frontend/public/favicon.svg` has `viewBox="0 0 48 46"` — not square, which would produce off-center/cropped generated icons. It is currently unreferenced anywhere in the app (confirmed: no `favicon` references in `frontend/src`), so leave it untouched and create a dedicated square copy instead.

Copy `frontend/public/favicon.svg` to `frontend/public/pwa-icon-source.svg`, then in the new file change only the `viewBox` attribute:

```diff
- viewBox="0 0 48 46"
+ viewBox="0 -1 48 48"
```

This centers the original 46-tall artwork inside a 48×48 square (1px of padding added above and below) without touching the artwork itself.

- [ ] **Step 3: Commit**

```bash
git add frontend/package.json frontend/package-lock.json frontend/public/pwa-icon-source.svg
git commit -m "feat: add PWA build dependencies and square icon source"
```

---

### Task 9: `vite.config.js` — `VitePWA` plugin (injectManifest mode)

**Files:**
- Modify: `frontend/vite.config.js`

**Interfaces:**
- Consumes: `frontend/public/pwa-icon-source.svg` (Task 8).
- Produces: build-time config that Task 10's `src/sw.js` relies on (`srcDir: 'src'`, `filename: 'sw.js'`).

- [ ] **Step 1: Add the plugin**

Replace the full contents of `frontend/vite.config.js` with:

```js
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      injectRegister: 'auto',
      registerType: 'autoUpdate',
      pwaAssets: {
        image: 'public/pwa-icon-source.svg',
      },
      manifest: {
        name: 'Günlük Görevler',
        short_name: 'Görevler',
        description: 'Günlük ilaç ve görev takibi',
        start_url: '/',
        display: 'standalone',
        background_color: '#12131A',
        theme_color: '#12131A',
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico}'],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
})
```

- [ ] **Step 2: Verify the config loads**

Run: `cd frontend && npm run build`

Expected at this point: the build will **fail** because `src/sw.js` doesn't exist yet (Task 10 creates it) — error should mention it cannot resolve `src/sw.js` or similar. This confirms the plugin is wired up and actively looking for the custom service worker file. Do not proceed past this expected failure; Task 10 resolves it.

- [ ] **Step 3: Commit**

```bash
git add frontend/vite.config.js
git commit -m "feat: configure vite-plugin-pwa in injectManifest mode"
```

---

### Task 10: Custom service worker (`frontend/src/sw.js`)

**Files:**
- Create: `frontend/src/sw.js`

**Interfaces:**
- Consumes: `self.__WB_MANIFEST` (injected by the build per Task 9's `injectManifest` config).
- Produces: `push` and `notificationclick` event handling that Task 11's subscription flow depends on to actually show notifications.

- [ ] **Step 1: Write the service worker**

Create `frontend/src/sw.js`:

```js
import { precacheAndRoute } from 'workbox-precaching';

// Precaches only the static build shell. No runtimeCaching route is
// registered for /api/** — live Supabase reads/writes via the optimistic-UI
// stores must always hit the network, never the cache.
precacheAndRoute(self.__WB_MANIFEST);

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = data.title || 'Günlük Görevler';
  const options = {
    body: data.body || '',
    icon: '/pwa-192x192.png',
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsArr) => {
      const existing = clientsArr.find((c) => c.url.includes(self.registration.scope));
      if (existing) return existing.focus();
      return self.clients.openWindow('/');
    })
  );
});
```

- [ ] **Step 2: Build and verify**

Run: `cd frontend && npm run build`

Expected: build succeeds. Check `frontend/dist/sw.js` exists and contains both `precacheAndRoute` (bundled) and the `push`/`notificationclick` listeners. Check `frontend/dist/manifest.webmanifest` exists.

Check the generated icon filename actually matches what `sw.js` references:
```bash
ls frontend/dist/*.png
```
If the generated 192×192 icon has a different filename than `pwa-192x192.png` (this is `@vite-pwa/assets-generator`'s documented default, but confirm against actual output), update the `icon:` path in `frontend/src/sw.js` Step 1 to match, then rebuild.

- [ ] **Step 3: Commit**

```bash
git add frontend/src/sw.js
git commit -m "feat: add custom service worker with push notification handling"
```

---

### Task 11: `frontend/src/lib/push.js` — subscribe/unsubscribe helpers

**Files:**
- Create: `frontend/src/lib/push.js`

**Interfaces:**
- Consumes: `api` from `frontend/src/lib/api.js` (existing), `GET/POST/DELETE /push-subscriptions` (Task 5).
- Produces: `isPushSupported()`, `getPushSubscriptionStatus()`, `subscribeToPush()`, `unsubscribeFromPush()`, consumed by Task 12.

- [ ] **Step 1: Write the module**

Create `frontend/src/lib/push.js`:

```js
import { api } from './api';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  return Uint8Array.from([...rawData].map((c) => c.charCodeAt(0)));
}

export function isPushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window;
}

// 'unsupported' | 'unsubscribed' | 'subscribed'
export async function getPushSubscriptionStatus() {
  if (!isPushSupported()) return 'unsupported';
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  return subscription ? 'subscribed' : 'unsubscribed';
}

export async function subscribeToPush() {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('permission-denied');

  const registration = await navigator.serviceWorker.ready;
  const { publicKey } = await api.get('/push-subscriptions/vapid-public-key');
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey),
  });

  const json = subscription.toJSON();
  await api.post('/push-subscriptions', { endpoint: json.endpoint, keys: json.keys });
  return subscription;
}

export async function unsubscribeFromPush() {
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;
  const endpoint = subscription.endpoint;
  await subscription.unsubscribe();
  await api.del('/push-subscriptions', { endpoint });
}
```

- [ ] **Step 2: Manual verification (deferred)**

This module can only be meaningfully exercised from a real browser with a registered service worker — that happens together with the UI in Task 12, verified fully in Task 14. No standalone step here beyond confirming the file has no syntax errors:

```bash
cd frontend && node --check src/lib/push.js
```

Expected: no output (exit code 0). Note: this only checks JS syntax, not the `import`; that's fine since the real verification is the browser flow in Task 14.

- [ ] **Step 3: Commit**

```bash
git add frontend/src/lib/push.js
git commit -m "feat: add Web Push subscribe/unsubscribe helpers"
```

---

### Task 12: `ReminderSettingsModal.vue` — enable/disable push UI

**Files:**
- Modify: `frontend/src/components/ReminderSettingsModal.vue`

**Interfaces:**
- Consumes: `isPushSupported`, `getPushSubscriptionStatus`, `subscribeToPush`, `unsubscribeFromPush` (Task 11).

- [ ] **Step 1: Update the script block**

Replace the `<script setup>` block with:

```js
<script setup>
import { reactive, ref, computed, watch } from 'vue';
import { useReminderStore } from '../stores/reminders';
import { getPushSubscriptionStatus, subscribeToPush, unsubscribeFromPush } from '../lib/push';

const props = defineProps({ show: Boolean });
const emit  = defineEmits(['close']);
const store = useReminderStore();

const leadOptions = [0, 5, 10, 15, 30];
const form = reactive({ ntfy_topic: '', ntfy_base_url: '', enabled: false, lead_minutes: 0 });
const testing    = ref(false);
const testResult = ref(null);
const saving      = ref(false);

const pushStatus = ref('unsupported'); // 'unsupported' | 'unsubscribed' | 'subscribed'
const pushBusy    = ref(false);
const pushError   = ref('');

const canTest = computed(() => Boolean(form.ntfy_topic) || pushStatus.value === 'subscribed');

watch(() => props.show, async val => {
  if (!val) return;
  testResult.value = null;
  pushError.value = '';
  await store.loadSettings();
  Object.assign(form, store.settings);
  pushStatus.value = await getPushSubscriptionStatus();
});

async function handleTest() {
  testing.value = true;
  testResult.value = null;
  try {
    await store.sendTest({ topic: form.ntfy_topic, ntfy_base_url: form.ntfy_base_url });
    testResult.value = 'ok';
  } catch {
    testResult.value = 'err';
  } finally {
    testing.value = false;
  }
}

async function handleTogglePush() {
  pushBusy.value = true;
  pushError.value = '';
  try {
    if (pushStatus.value === 'subscribed') {
      await unsubscribeFromPush();
      pushStatus.value = 'unsubscribed';
    } else {
      await subscribeToPush();
      pushStatus.value = 'subscribed';
    }
  } catch (err) {
    pushError.value = err.message === 'permission-denied'
      ? 'Push izni reddedildi, tarayıcı ayarlarından değiştirebilirsin.'
      : 'Push açılamadı, tekrar dene.';
  } finally {
    pushBusy.value = false;
  }
}

async function handleSave() {
  saving.value = true;
  try {
    await store.saveSettings({ ...form });
    emit('close');
  } finally {
    saving.value = false;
  }
}
</script>
```

- [ ] **Step 2: Add the push UI block to the template**

In the `<template>`, insert this new `form-field` block right after the closing `</div>` of the "Sunucu Adresi (isteğe bağlı)" field and before the `form-actions` div containing the test button:

```html
        <div class="form-field">
          <label class="form-label">Bu Cihazda Push Bildirimleri</label>
          <p v-if="pushStatus === 'unsupported'" class="bulk-hint">
            Bu tarayıcı push bildirimlerini desteklemiyor. iPhone'da önce uygulamayı
            ana ekrana eklemen gerekiyor (Paylaş → Ana Ekrana Ekle).
          </p>
          <template v-else>
            <button
              type="button"
              class="btn btn--ghost"
              :disabled="pushBusy"
              @click="handleTogglePush"
            >{{ pushStatus === 'subscribed' ? 'Bu cihazda kapat' : 'Bu cihazda aç' }}</button>
            <p class="reminder-test-feedback" :class="{ 'reminder-test-feedback--ok': pushStatus === 'subscribed' }">
              {{ pushStatus === 'subscribed' ? 'Bu cihazda etkin' : 'Bu cihazda etkin değil' }}
            </p>
            <p v-if="pushError" class="reminder-test-feedback reminder-test-feedback--err">{{ pushError }}</p>
          </template>
        </div>
```

- [ ] **Step 3: Relax the test button's disabled condition**

Find this line in the template:

```html
          <button type="button" class="btn btn--ghost" :disabled="!form.ntfy_topic || testing" @click="handleTest">
```

Replace with:

```html
          <button type="button" class="btn btn--ghost" :disabled="!canTest || testing" @click="handleTest">
```

- [ ] **Step 4: Manual verification (deferred to Task 14)**

This component can only be meaningfully verified in a running browser (needs a real service worker + Supabase session). Confirm no template/script errors by running the dev build:

```bash
cd frontend && npm run build
```

Expected: build succeeds with no Vue compiler errors. Full interactive verification happens in Task 14.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/ReminderSettingsModal.vue
git commit -m "feat: add push notification toggle to reminder settings"
```

---

### Task 13: Update `CLAUDE.md` — dual-channel behavior

**Files:**
- Modify: `CLAUDE.md` (Push reminders section)

- [ ] **Step 1: Rewrite the "Push reminders (ntfy)" section**

Replace the existing "## Push reminders (ntfy)" section with:

```markdown
## Push reminders (Web Push + ntfy fallback)

- Per-user config in `reminder_settings` (ntfy topic, enable, lead time), managed via `ReminderSettingsModal.vue` + `stores/reminders.js`. Per-device Web Push subscriptions live in `push_subscriptions`, managed via the same modal + `lib/push.js`.
- Per-task opt-in via `tasks.notify` (bell toggle on `TaskCard.vue`, and a toggle in `AddTaskForm.vue`; default off).
- A push fires only when **all three** hold: `reminder_settings.enabled` + `tasks.notify` + a `tasks.time`, and the task is due today and not yet completed.
- **Channel selection is automatic per user, via `backend/lib/notify.js`'s `sendReminder()`:** if the user has any row in `push_subscriptions`, Web Push is tried first (`backend/lib/webpush.js`); a stale subscription (410/404) is deleted automatically. ntfy (`backend/lib/ntfy.js`) is only used as a fallback — when there are no subscriptions, or every subscription failed. Exactly one channel fires per reminder, never both. `sendReminder()` is called from both `routes/reminders.js` (the cron endpoint) and `routes/reminderSettings.js` (`/test`), so test-push behavior matches real delivery.
- Web Push requires a service worker (`frontend/src/sw.js`, built via `vite-plugin-pwa` in `injectManifest` mode) with `push`/`notificationclick` handlers, and VAPID keys (`VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`VAPID_SUBJECT`) in both `backend/.env` and Vercel env vars.
- Cron endpoint: `POST /api/reminders`, guarded by `x-cron-secret` = `REMINDER_CRON_SECRET` (see `middleware/cronAuth.js`). Returns `{ checked, sent, alreadySent, errors }`.
- Timezone: `task.time` is local wall-clock, interpreted via `REMINDER_TIMEZONE` (default `Europe/Istanbul`) since the function runs in UTC.
```

- [ ] **Step 2: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: document Web Push + ntfy fallback behavior"
```

---

### Task 14: Full build, install, and manual verification pass

**Files:** none (verification only)

- [ ] **Step 1: Clean install and build**

```bash
cd frontend && npm install && npm run build && npm run preview
```
Expected: build succeeds; preview server starts (note the URL it prints, typically `http://localhost:4173`).

- [ ] **Step 2: DevTools manifest/service worker check**

Open the preview URL in Chrome, open DevTools → Application tab:
- **Manifest**: name "Günlük Görevler", short_name "Görevler", theme/background color `#12131A`, icons present.
- **Service Workers**: `sw.js` registered, status "activated and is running".

- [ ] **Step 3: Lighthouse PWA audit**

DevTools → Lighthouse → run a PWA-category audit. Expected: installability checks pass (manifest valid, service worker present, icons present).

- [ ] **Step 4: Enable push on this device**

In the running app, open Reminder Settings, click "Bu cihazda aç". Grant the browser's permission prompt. Expected: button text changes to "Bu cihazda kapat" and status line shows "Bu cihazda etkin". In the Supabase table editor, confirm a new row exists in `push_subscriptions` for your username.

- [ ] **Step 5: Real test-push**

Click "Test Bildirimi Gönder". Expected: a real OS-level notification appears (not just an ntfy push) — confirms `sendReminder` chose the `webpush` channel and the service worker's `push` handler fired correctly.

- [ ] **Step 6: Stale-subscription fallback**

In the Supabase table editor, manually delete the row you confirmed in Step 4. Ensure `ntfy_topic` is set to a valid topic you're subscribed to in the ntfy app. Click "Test Bildirimi Gönder" again. Expected: the ntfy app receives the push instead (confirms the fallback path — no active subscription found, so `sendReminder` used ntfy).

- [ ] **Step 7: Regression — normal task tracking**

With the app open, add a task, check it off, uncheck it, delete it. Expected: identical behavior/timing to before this feature — confirms `/api/*` is never served from the service worker cache.

- [ ] **Step 8: Regression — ntfy-only user**

If possible, verify with a second account (or by leaving push disabled on this device and re-enabling only `ntfy_topic` in settings) that a user who never touches "Bu cihazda aç" still gets ntfy pushes exactly as before this feature existed.

- [ ] **Step 9: iPhone install + push (manual, cannot be automated)**

On an iPhone: open the deployed preview or production URL in Safari, Share → Add to Home Screen. Open the installed app from the home screen icon, go to Reminder Settings, tap "Bu cihazda aç", grant permission. Background the app and trigger a test push from another device/session. Expected: a native-style notification appears.

- [ ] **Step 10: Vercel Hobby function duration spot-check**

In the Vercel dashboard, check the current `maxDuration` setting (or default) applied to the deployed function and compare against the observed execution time of `/api/reminders` in the Vercel function logs after a real cron run. Expected: comfortably under the limit (this is a diligence check, not expected to fail — see the design spec's free-tier feasibility note).

---

### Task 15: Merge to `master`

**Files:** none

- [ ] **Step 1: Confirm Task 14 fully passed**

Do not proceed if any step in Task 14 failed or was skipped.

- [ ] **Step 2: Push the feature branch and merge**

```bash
git push -u origin feature/pwa-web-push
git checkout master
git merge --no-ff feature/pwa-web-push
git push origin master
```

Expected: `master` now includes all commits from the feature branch; Vercel auto-deploys production from this push.

- [ ] **Step 3: Post-deploy smoke check**

Visit `https://med-app-vue.vercel.app`, confirm the app loads and a normal task-tracking pass works. Repeat Task 14 Step 4-5 (enable push, test push) against production to confirm the production VAPID env vars (Task 2 Step 4) were entered correctly.

- [ ] **Step 4: Rollback reference (only if something is wrong)**

If production breaks after this merge: `git revert -m 1 <merge commit sha>` and push to `master` to redeploy the prior state. The tag `pre-pwa-webpush` remains available as a hard reference point (`git reset --hard pre-pwa-webpush`, only if a full rollback is ever needed instead of a revert).
