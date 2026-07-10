const express = require('express');
const router = express.Router();
const db = require('../lib/supabase');
const auth = require('../middleware/auth');
const { sendNtfy } = require('../lib/ntfy');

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
  if (!topic) return res.status(400).json({ error: 'topic required' });
  try {
    await sendNtfy({
      baseUrl: req.body?.ntfy_base_url,
      topic,
      title: 'MedAPP',
      message: 'Test bildirimi - her şey çalışıyor!',
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

module.exports = router;
