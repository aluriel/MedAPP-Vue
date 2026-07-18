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

test('sendReminder falls back to ntfy when sendWebPush throws (e.g. VAPID misconfiguration)', async () => {
  let ntfyArgs = null;
  const result = await sendReminder(
    'serhat',
    { title: 'Hatırlatma', message: 'Saat geldi' },
    { ntfy_topic: 'some-topic', ntfy_base_url: 'https://ntfy.sh' },
    {
      sendWebPush: async () => { throw new Error('VAPID keys are not set'); },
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
