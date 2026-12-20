const express = require("express");
const router = express.Router();
const agentHandler = require("../handlers/agent");

// POST   /api/ive/agent                                  — plan OMOP searches for a question
router.post("/", agentHandler.plan);

// GET    /api/ive/agent/usage                            — caller's questions today and the daily limit
router.get("/usage", agentHandler.quota);

// GET    /api/ive/agent/usage/summary?days=30            — token totals by user, model and day (ive admins)
router.get("/usage/summary", agentHandler.summary);

module.exports = router;
