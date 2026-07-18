const test = require('node:test');
const assert = require('node:assert/strict');
const tasks = require('./tasks');

const { validateTask, pick, INSERT_FIELDS, UPDATE_FIELDS } = tasks;

// ── validateTask: POST (partial: false) ──────────────────
test('valid new task passes validation', () => {
  const err = validateTask(
    { name: 'İlaç', sheet_id: 's1', recurring: true, recurrence_type: 'daily' },
    { partial: false }
  );
  assert.equal(err, null);
});

test('one-time task (recurrence_type null) passes validation', () => {
  // The exact case that used to 500 before the NOT NULL constraint was dropped.
  const err = validateTask(
    { name: 'Tek sefer', sheet_id: 's1', recurring: false, recurrence_type: null },
    { partial: false }
  );
  assert.equal(err, null);
});

test('missing name is rejected on POST', () => {
  assert.ok(validateTask({ sheet_id: 's1' }, { partial: false }));
  assert.ok(validateTask({ name: '   ', sheet_id: 's1' }, { partial: false }));
  assert.ok(validateTask({ name: 42, sheet_id: 's1' }, { partial: false }));
});

test('missing sheet_id is rejected on POST', () => {
  assert.ok(validateTask({ name: 'İlaç' }, { partial: false }));
  assert.ok(validateTask({ name: 'İlaç', sheet_id: '' }, { partial: false }));
});

test('invalid recurrence_type is rejected', () => {
  assert.ok(validateTask(
    { name: 'İlaç', sheet_id: 's1', recurrence_type: 'hourly' },
    { partial: false }
  ));
});

// ── validateTask: PATCH (partial: true) ──────────────────
test('partial update touching only notes skips name/sheet_id checks', () => {
  const err = validateTask({ notes: 'yeni not' }, { partial: true });
  assert.equal(err, null);
});

test('partial update still rejects an explicitly blank name', () => {
  assert.ok(validateTask({ name: '' }, { partial: true }));
});

test('partial update still rejects a bad recurrence_type', () => {
  assert.ok(validateTask({ recurrence_type: 'nope' }, { partial: true }));
});

// ── pick: field whitelist ────────────────────────────────
test('pick keeps only whitelisted fields and drops the rest', () => {
  const out = pick(
    { name: 'İlaç', sheet_id: 's1', username: 'attacker', bogus: 1, id: 'x' },
    INSERT_FIELDS
  );
  assert.deepEqual(out, { name: 'İlaç', sheet_id: 's1', id: 'x' });
});

test('pick omits undefined fields (no accidental null overwrites)', () => {
  const out = pick({ name: 'İlaç' }, INSERT_FIELDS);
  assert.deepEqual(out, { name: 'İlaç' });
});

test('UPDATE_FIELDS never allows reassigning id', () => {
  assert.ok(!UPDATE_FIELDS.includes('id'));
  const out = pick({ id: 'new-id', name: 'İlaç' }, UPDATE_FIELDS);
  assert.deepEqual(out, { name: 'İlaç' });
});
