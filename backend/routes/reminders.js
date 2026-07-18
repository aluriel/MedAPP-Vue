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
        // channel is null when the user has neither a push subscription nor
        // an ntfy topic configured — errors here isn't necessarily a failure.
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
