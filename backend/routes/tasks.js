const express = require('express');
const router = express.Router();
const db = require('../lib/supabase');
const auth = require('../middleware/auth');

router.use(auth);

// Whitelist of client-supplied task columns. Everything else on req.body is
// dropped so a stray/renamed field can't produce an opaque Postgres 500 that
// the optimistic UI then hides. `id` is client-generated on insert but must
// never be reassigned on update.
const INSERT_FIELDS = [
  'id', 'sheet_id', 'name', 'time', 'notes', 'sort_order',
  'created_date', 'recurring', 'recurrence_type', 'recurrence_interval', 'notify',
];
const UPDATE_FIELDS = INSERT_FIELDS.filter(f => f !== 'id');
const RECURRENCE_TYPES = ['daily', 'weekly', 'every_n_days'];

function pick(body, fields) {
  const out = {};
  for (const f of fields) {
    if (body[f] !== undefined) out[f] = body[f];
  }
  return out;
}

// Returns an error message string if the payload is invalid, else null.
// `partial` (PATCH) only checks fields that are actually present.
function validateTask(body, { partial }) {
  if (!partial || body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim()) return 'Görev adı zorunlu.';
  }
  if (!partial || body.sheet_id !== undefined) {
    if (!body.sheet_id) return 'Liste bulunamadı.';
  }
  if (body.recurrence_type !== undefined && body.recurrence_type !== null) {
    if (!RECURRENCE_TYPES.includes(body.recurrence_type)) return 'Geçersiz tekrar türü.';
  }
  return null;
}

router.get('/', async (req, res) => {
  const { sheetId } = req.query;
  const { data, error } = await db.from('tasks').select('*').eq('username', req.username).eq('sheet_id', sheetId).order('sort_order');
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

router.post('/', async (req, res) => {
  const invalid = validateTask(req.body, { partial: false });
  if (invalid) return res.status(400).json({ error: invalid });

  const today = new Date().toISOString().slice(0, 10);
  const row = {
    created_date: today,
    ...pick(req.body, INSERT_FIELDS),
    username: req.username,
    created_at: Date.now(),
  };
  const { data, error } = await db.from('tasks').insert(row).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

router.patch('/:id', async (req, res) => {
  const invalid = validateTask(req.body, { partial: true });
  if (invalid) return res.status(400).json({ error: invalid });

  const updates = pick(req.body, UPDATE_FIELDS);
  const { data, error } = await db.from('tasks').update(updates).eq('id', req.params.id).eq('username', req.username).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

router.delete('/:id', async (req, res) => {
  const { error } = await db.from('tasks').delete().eq('id', req.params.id).eq('username', req.username);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

module.exports = router;
// Exposed for unit tests (see tasks.validation.test.js).
module.exports.validateTask = validateTask;
module.exports.pick = pick;
module.exports.INSERT_FIELDS = INSERT_FIELDS;
module.exports.UPDATE_FIELDS = UPDATE_FIELDS;
