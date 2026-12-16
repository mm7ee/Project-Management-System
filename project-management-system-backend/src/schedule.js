// PMS has one cron trigger, every 15 minutes (wrangler.jsonc). One trigger keeps the account within the Workers
// Free limit of 5 cron triggers. Each run works out which jobs are due: automation (schedules, due dates, retries)
// every 15 minutes in working hours (weekdays 06:00–18:00 Harare) and once an hour otherwise; the hourly jobs in the
// first run of each hour; the daily and weekly ones at their hour.
// A run with nothing due returns before it touches the database, so Neon can put the database to sleep (it sleeps
// after 5 minutes without a query): a run every 5 minutes kept it awake around the clock and used up the free plan's
// monthly compute in two weeks (2026-12-16).
/** Working hours in UTC: 06:00 to 18:00 Harare (UTC+2 all year, no daylight saving). */
const WORK_START_UTC = 4;
const WORK_END_UTC = 16;
/**
 * The jobs due at this run, from its scheduled time.
 * @param {number} scheduledTime
 * @returns {DueJobs}
 */
export function dueJobs(scheduledTime) {
  const d = new Date(scheduledTime);
  const hour = d.getUTCHours();
  const day = d.getUTCDay(); // 0 Sunday … 6 Saturday
  const firstOfHour = d.getUTCMinutes() < 15;
  const working = day >= 1 && day <= 5 && hour >= WORK_START_UTC && hour < WORK_END_UTC;
  return {
    every: working || firstOfHour,
    hourly: firstOfHour,
    dailyDigest: firstOfHour && hour === 5 && day >= 1 && day <= 5,
    mondayBriefing: firstOfHour && hour === 6 && day === 1,
  };
}
/**
 * @typedef {Object} DueJobs
 * @property {boolean} every  automation and the other frequent jobs: false means the run does nothing
 * @property {boolean} hourly
 * @property {boolean} dailyDigest
 * @property {boolean} mondayBriefing
 */
