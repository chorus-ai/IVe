/**
 * Usage logging and the daily per-user cap for the IVe agent.
 *
 * Every question that reaches the model is recorded (iveAgentUsage), failed
 * ones included — they cost tokens too. The cap counts those rows per user
 * since the start of the current UTC day. Concurrent requests can overshoot
 * it by the number in flight; it bounds spend, it is not a billing meter.
 *
 * Tokens are recorded, not dollars: per-token prices change and live in the
 * Anthropic Console (Usage / Cost), which is the source of truth for spend.
 */

const { Op, fn, col, literal } = require("sequelize");
const db = require("../../../models");
const env = require("../../../config/env");
const { AgentError } = require("./llm");

const startOfUtcDay = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

const usedToday = (userId) =>
  db.iveAgentUsage.count({ where: { userId, createdAt: { [Op.gte]: startOfUtcDay() } } });

/** { used, limit } for today; limit 0 means no cap. */
exports.quota = async (userId) => ({ used: await usedToday(userId), limit: env.iveAgentDailyLimit });

/** Rejects with 429 when the user has no questions left today. */
exports.checkQuota = async (userId) => {
  const q = await exports.quota(userId);
  if (q.limit > 0 && q.used >= q.limit) {
    throw new AgentError(
      429,
      "Daily limit reached",
      `You have used all ${q.limit} agent questions for today. The limit resets at 00:00 UTC.`
    );
  }
  return q;
};

/** Sum the `usage` blocks of several Messages API responses. */
exports.addUsage = (total, usage = {}) => ({
  inputTokens: total.inputTokens + (usage.input_tokens || 0),
  outputTokens: total.outputTokens + (usage.output_tokens || 0),
  cacheWriteTokens: total.cacheWriteTokens + (usage.cache_creation_input_tokens || 0),
  cacheReadTokens: total.cacheReadTokens + (usage.cache_read_input_tokens || 0),
});

exports.emptyUsage = () => ({ inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0 });

/** Never throws: a logging failure must not fail the user's request. */
exports.record = async (row) => {
  try {
    await db.iveAgentUsage.create({ ...row, model: row.model || env.iveAgentModel });
  } catch (err) {
    console.error("[agent] usage not recorded:", err.message);
  }
};

const TOKEN_SUMS = [
  [fn("COUNT", col("iveAgentUsage.id")), "questions"],
  [fn("SUM", col("modelCalls")), "modelCalls"],
  [fn("SUM", col("inputTokens")), "inputTokens"],
  [fn("SUM", col("outputTokens")), "outputTokens"],
  [fn("SUM", col("cacheWriteTokens")), "cacheWriteTokens"],
  [fn("SUM", col("cacheReadTokens")), "cacheReadTokens"],
];

const numeric = (row) =>
  Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v]));

/**
 * Totals per user, per model and per UTC day for the last `days` days, with
 * usernames. For admins (handler enforces).
 */
exports.summary = async (days = 30) => {
  const since = startOfUtcDay(new Date(Date.now() - (days - 1) * 86400000));
  const where = { createdAt: { [Op.gte]: since } };
  // DATE() works on both SQLite and Postgres timestamps.
  const day = literal('DATE("iveAgentUsage"."createdAt")');

  const [byUser, byModel, byDay] = await Promise.all([
    db.iveAgentUsage.findAll({ attributes: ["userId", ...TOKEN_SUMS], where, group: ["userId"], raw: true }),
    db.iveAgentUsage.findAll({ attributes: ["model", ...TOKEN_SUMS], where, group: ["model"], raw: true }),
    db.iveAgentUsage.findAll({ attributes: [[day, "day"], ...TOKEN_SUMS], where, group: [day], order: [[day, "ASC"]], raw: true }),
  ]);

  const users = await db.user.findAll({
    attributes: ["id", "username"],
    where: { id: byUser.map((r) => r.userId) },
    raw: true,
  });
  const names = Object.fromEntries(users.map((u) => [u.id, u.username]));

  return {
    since: since.toISOString(),
    dailyLimit: env.iveAgentDailyLimit,
    byUser: byUser.map((r) => numeric({ ...r, username: names[r.userId] || null })),
    byModel: byModel.map(numeric),
    byDay: byDay.map((r) => numeric({ ...r, day: String(r.day).slice(0, 10) })),
  };
};
