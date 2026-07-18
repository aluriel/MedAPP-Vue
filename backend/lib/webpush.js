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
