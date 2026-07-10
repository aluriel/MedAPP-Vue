module.exports = function requireCronSecret(req, res, next) {
  const got = req.headers['x-cron-secret'];
  if (!got || got !== process.env.REMINDER_CRON_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
};
