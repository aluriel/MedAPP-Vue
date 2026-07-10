// Pure logic for the reminder cron endpoint — no I/O here so it's easy to
// reason about/test in isolation.

function getLocalNow(timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map(p => [p.type, p.value]));
  const hour = map.hour === '24' ? '00' : map.hour; // some ICU builds emit 24 for midnight
  return {
    dateStr: `${map.year}-${map.month}-${map.day}`,
    hhmm: `${hour}:${map.minute}`,
  };
}

// Mirrors frontend/src/stores/tasks.js `isTaskVisibleOnDate` — keep the two in
// sync if recurrence rules ever change. `completions` is every completion row
// for this user (not just today's), since a non-recurring task is only "due"
// on the date it was completed, not every date after.
function isTaskDueOnDate(task, dateStr, completions) {
  const target  = new Date(dateStr + 'T00:00:00');
  const created = new Date((task.created_date || dateStr) + 'T00:00:00');

  if (task.recurring) {
    const diff = Math.round((target - created) / 86400000);
    if (diff < 0) return false;
    if (task.recurrence_type === 'daily')        return true;
    if (task.recurrence_type === 'weekly')       return diff % 7 === 0;
    if (task.recurrence_type === 'every_n_days') return diff % task.recurrence_interval === 0;
    return true;
  } else {
    if (target < created) return false;
    const completion = completions.find(c => c.task_id === task.id);
    if (!completion) return true;
    return dateStr === completion.date;
  }
}

function minutesSinceMidnight(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

// True if task.time (minus lead_minutes) fell within the last windowMinutes.
// This is a coarse pre-filter; reminder_log's unique constraint is the real
// dedupe authority.
function shouldNotifyNow(task, nowHHMM, leadMinutes, windowMinutes) {
  if (!task.time) return false;
  const targetMinutes = minutesSinceMidnight(task.time) - leadMinutes;
  const nowMinutes    = minutesSinceMidnight(nowHHMM);
  const diff = nowMinutes - targetMinutes;
  return diff >= 0 && diff < windowMinutes;
}

module.exports = { getLocalNow, isTaskDueOnDate, shouldNotifyNow };
