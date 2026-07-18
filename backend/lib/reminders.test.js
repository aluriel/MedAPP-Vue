const test = require('node:test');
const assert = require('node:assert/strict');
const { getLocalNow, isTaskDueOnDate, shouldNotifyNow } = require('./reminders');

// ── getLocalNow ──────────────────────────────────────────
// Uses the real clock, so we assert on shape/invariants rather than exact
// values. The important contract is a well-formed date + 24h HH:MM that never
// emits "24" for midnight (see the ICU-build guard in the implementation).
test('getLocalNow returns YYYY-MM-DD dateStr and HH:MM hhmm', () => {
  const { dateStr, hhmm } = getLocalNow('Europe/Istanbul');
  assert.match(dateStr, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(hhmm, /^\d{2}:\d{2}$/);
});

test('getLocalNow never returns hour 24 (midnight guard)', () => {
  for (const tz of ['Europe/Istanbul', 'UTC', 'America/New_York', 'Pacific/Kiritimati']) {
    const { hhmm } = getLocalNow(tz);
    assert.notEqual(hhmm.slice(0, 2), '24', `tz ${tz} emitted hour 24`);
    const [h, m] = hhmm.split(':').map(Number);
    assert.ok(h >= 0 && h <= 23, `tz ${tz} hour out of range`);
    assert.ok(m >= 0 && m <= 59, `tz ${tz} minute out of range`);
  }
});

test('getLocalNow reflects the timezone offset (far-apart zones differ)', () => {
  // Kiritimati (UTC+14) and Etc/GMT+12 (UTC-12) are always 26h apart, so their
  // wall-clock reading can never be identical at the same instant.
  const a = getLocalNow('Pacific/Kiritimati');
  const b = getLocalNow('Etc/GMT+12');
  assert.notEqual(`${a.dateStr} ${a.hhmm}`, `${b.dateStr} ${b.hhmm}`);
});

// ── isTaskDueOnDate: recurring ───────────────────────────
test('daily recurring task is due on and after its created date', () => {
  const task = { id: 't1', recurring: true, recurrence_type: 'daily', created_date: '2026-07-10' };
  assert.equal(isTaskDueOnDate(task, '2026-07-10', []), true);
  assert.equal(isTaskDueOnDate(task, '2026-07-11', []), true);
  assert.equal(isTaskDueOnDate(task, '2026-07-31', []), true);
});

test('daily recurring task is not due before its created date', () => {
  const task = { id: 't1', recurring: true, recurrence_type: 'daily', created_date: '2026-07-10' };
  assert.equal(isTaskDueOnDate(task, '2026-07-09', []), false);
});

test('weekly recurring task is due only every 7 days from created date', () => {
  const task = { id: 't2', recurring: true, recurrence_type: 'weekly', created_date: '2026-07-10' };
  assert.equal(isTaskDueOnDate(task, '2026-07-10', []), true);  // diff 0
  assert.equal(isTaskDueOnDate(task, '2026-07-17', []), true);  // diff 7
  assert.equal(isTaskDueOnDate(task, '2026-07-24', []), true);  // diff 14
  assert.equal(isTaskDueOnDate(task, '2026-07-11', []), false); // diff 1
  assert.equal(isTaskDueOnDate(task, '2026-07-16', []), false); // diff 6
});

test('every_n_days recurring task is due only on interval multiples', () => {
  const task = {
    id: 't3', recurring: true, recurrence_type: 'every_n_days',
    recurrence_interval: 3, created_date: '2026-07-10',
  };
  assert.equal(isTaskDueOnDate(task, '2026-07-10', []), true);  // diff 0
  assert.equal(isTaskDueOnDate(task, '2026-07-13', []), true);  // diff 3
  assert.equal(isTaskDueOnDate(task, '2026-07-16', []), true);  // diff 6
  assert.equal(isTaskDueOnDate(task, '2026-07-11', []), false); // diff 1
  assert.equal(isTaskDueOnDate(task, '2026-07-12', []), false); // diff 2
});

test('recurring task with unknown recurrence_type falls back to always due', () => {
  const task = { id: 't4', recurring: true, recurrence_type: 'wut', created_date: '2026-07-10' };
  assert.equal(isTaskDueOnDate(task, '2026-07-15', []), true);
});

test('recurring task without created_date treats target date as created', () => {
  const task = { id: 't5', recurring: true, recurrence_type: 'daily' };
  assert.equal(isTaskDueOnDate(task, '2026-07-15', []), true);
});

// ── isTaskDueOnDate: one-time ────────────────────────────
test('one-time task is not due before its created date', () => {
  const task = { id: 'o1', recurring: false, created_date: '2026-07-10' };
  assert.equal(isTaskDueOnDate(task, '2026-07-09', []), false);
});

test('one-time task with no completion is due on any date on/after created', () => {
  const task = { id: 'o2', recurring: false, created_date: '2026-07-10' };
  assert.equal(isTaskDueOnDate(task, '2026-07-10', []), true);
  assert.equal(isTaskDueOnDate(task, '2026-07-20', []), true);
});

test('one-time task once completed is due only on its completion date', () => {
  const task = { id: 'o3', recurring: false, created_date: '2026-07-10' };
  const completions = [{ task_id: 'o3', date: '2026-07-12' }];
  assert.equal(isTaskDueOnDate(task, '2026-07-12', completions), true);
  assert.equal(isTaskDueOnDate(task, '2026-07-13', completions), false);
  assert.equal(isTaskDueOnDate(task, '2026-07-11', completions), false);
});

test('one-time task ignores completions belonging to other tasks', () => {
  const task = { id: 'o4', recurring: false, created_date: '2026-07-10' };
  const completions = [{ task_id: 'someone-else', date: '2026-07-12' }];
  assert.equal(isTaskDueOnDate(task, '2026-07-20', completions), true);
});

// ── shouldNotifyNow ──────────────────────────────────────
test('shouldNotifyNow is false when the task has no time', () => {
  assert.equal(shouldNotifyNow({ time: '' }, '09:00', 0, 5), false);
  assert.equal(shouldNotifyNow({ time: null }, '09:00', 0, 5), false);
});

test('shouldNotifyNow is true exactly at the target time', () => {
  assert.equal(shouldNotifyNow({ time: '09:00' }, '09:00', 0, 5), true);
});

test('shouldNotifyNow is true within the window and false past it', () => {
  assert.equal(shouldNotifyNow({ time: '09:00' }, '09:04', 0, 5), true);  // diff 4 < 5
  assert.equal(shouldNotifyNow({ time: '09:00' }, '09:05', 0, 5), false); // diff 5, not < 5
  assert.equal(shouldNotifyNow({ time: '09:00' }, '09:10', 0, 5), false);
});

test('shouldNotifyNow is false before the target time', () => {
  assert.equal(shouldNotifyNow({ time: '09:00' }, '08:59', 0, 5), false);
});

test('shouldNotifyNow applies leadMinutes (fires earlier)', () => {
  // 10-minute lead: a 09:00 task should fire around 08:50.
  assert.equal(shouldNotifyNow({ time: '09:00' }, '08:50', 10, 5), true);  // diff 0
  assert.equal(shouldNotifyNow({ time: '09:00' }, '08:53', 10, 5), true);  // diff 3
  assert.equal(shouldNotifyNow({ time: '09:00' }, '08:49', 10, 5), false); // diff -1
  assert.equal(shouldNotifyNow({ time: '09:00' }, '09:00', 10, 5), false); // diff 10, past window
});
