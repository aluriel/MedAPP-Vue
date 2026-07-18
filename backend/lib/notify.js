const { sendWebPush } = require('./webpush');
const { sendNtfy } = require('./ntfy');

// Tries Web Push first (if the user has any active subscription), falls back
// to ntfy only when Web Push wasn't possible — never sends both, so a fully
// configured user gets exactly one notification per reminder. Any exception
// from the push attempt (e.g. VAPID misconfiguration, a transient Supabase
// error) is treated as "push wasn't possible" rather than propagating, so a
// server-side push misconfiguration can never silently take down the ntfy
// fallback for users who never touched Web Push.
async function sendReminder(username, { title, message }, { ntfy_topic, ntfy_base_url } = {}, deps = {}) {
  const push = deps.sendWebPush || sendWebPush;
  const ntfy = deps.sendNtfy || sendNtfy;

  let sentViaPush = false;
  try {
    sentViaPush = await push(username, { title, body: message });
  } catch {
    sentViaPush = false;
  }
  if (sentViaPush) return 'webpush';

  if (!ntfy_topic) return null;
  await ntfy({ baseUrl: ntfy_base_url, topic: ntfy_topic, title, message });
  return 'ntfy';
}

module.exports = { sendReminder };
