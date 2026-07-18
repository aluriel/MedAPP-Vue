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
