/** HTTP surface for the IVe agent. Thin: input, workflow call, response. */

const agentService = require("../services/agent");
const agentUsage = require("../services/agentUsage");

const fail = (res, err) => {
  const status = err.status || 500;
  if (status >= 500 && !err.problem) console.error("[agent]", err);
  res.status(status).send(
    err.problem || {
      type: "internal-error",
      title: "Agent request failed",
      detail: err.message,
      status,
    }
  );
};

// Same inline check as handler/auth.js impersonate: an admin role in the ive
// app, read from the session's featureUsers map.
const isIveAdmin = (user) =>
  Object.values((user && user.featureUsers) || {}).some((f) => f.app === "ive" && f.role === "admin");

/** POST /api/ive/agent  { message, history? } → { explanation, calls, lookups, quota } */
exports.plan = async (req, res) => {
  try {
    const { message, history } = req.body || {};
    res.send(await agentService.plan({ message, history, userId: req.user.id }));
  } catch (err) {
    fail(res, err);
  }
};

/** GET /api/ive/agent/usage → { used, limit } for the caller today (UTC) */
exports.quota = async (req, res) => {
  try {
    res.send(await agentUsage.quota(req.user.id));
  } catch (err) {
    fail(res, err);
  }
};

/** GET /api/ive/agent/usage/summary?days=30 → token totals by user, model and day (ive admins) */
exports.summary = async (req, res) => {
  if (!isIveAdmin(req.user)) {
    return res.status(403).send({ type: "forbidden", title: "Admin only", detail: "IVe admin role required.", status: 403 });
  }
  const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 366);
  try {
    res.send(await agentUsage.summary(days));
  } catch (err) {
    fail(res, err);
  }
};
