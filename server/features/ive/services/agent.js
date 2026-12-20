/**
 * IVe agent: turns a question into validated OMOP search calls.
 *
 * Planner only. The model sees the question, the OMOP column schema and
 * vocabulary lookups — never query results or patient rows. It answers by
 * calling submit_plan; the plan is validated (services/agentTools.js) and, if
 * it fails, the errors go back to the model for up to MAX_REPAIRS retries.
 * The client then runs the approved calls through the normal OMOP API.
 *
 *   question ─► model ⇄ lookup_concepts
 *                 └─► submit_plan ─► validatePlan ─✗─► errors back to model
 *                                          └─✓─► { explanation, calls }
 */

const db = require("../../../models");
const llm = require("./llm");
const tools = require("./agentTools");
const usage = require("./agentUsage");

const { AgentError } = llm;

const MAX_TURNS = 8;
const MAX_REPAIRS = 2;
const MAX_MESSAGE_CHARS = 2000;
const MAX_HISTORY = 10;

const systemPrompt = () => `You are the query planner for IVe, a viewer for an OMOP CDM v5.4 clinical research database.

You turn a researcher's question into OMOP searches that their screen will run and display. You never see the results, patient rows or counts, so you cannot describe, summarize or count patients yourself — the user reads the results on screen.

How to work:
- For every *_concept_id filter, call lookup_concepts first and use only ids it returns. Never use concept ids from memory.
- Give lookup_concepts a table and column when you know where the concept is recorded (diagnoses in condition_occurrence, drugs in drug_exposure). Omit them only when unsure; the result then shows every table.column the concept occurs in. Use an id only in the column it was found in.
- A concept search lists drug products separately from their ingredient (e.g. "norepinephrine" and "4 ML norepinephrine 1 MG/ML Injection"). Include every returned concept that matches the user's intent, not just the first.
- Lookups match words in concept names, and names vary, so one search is rarely enough. Also look up the medical term for lay words and related, more specific or more severe forms (e.g. sepsis → also "septic", "septic shock"; heart attack → "myocardial infarction"; kidney failure → "renal failure", "kidney injury"; stroke → "cerebral infarction", "cerebrovascular"). Include those that fit the user's intent.
- Finish by calling submit_plan exactly once with up to 4 calls.
- A "search" call lists or counts rows of ONE table (e.g. all norepinephrine exposures, with dates and doses).
- When the question combines conditions on the same patients — across tables or within one ("female patients who received X", "sepsis AND a heart attack", "sepsis WITHOUT norepinephrine") — use ONE "cohort" call: one criterion per condition, match "all" (AND) or "any" (OR), exclude: true for "without". It returns matching persons; use view "count" for "how many patients". Put conditions on the person itself (gender, birth year) in a criterion with table "person".
- Cohort criteria are independent: there is no timing between them ("within 24 hours of", "after admission"). Say so in the explanation when the question asks for timing, and plan the closest cohort.
- Use view "count" when the user asks how many, "table" otherwise.
- If the question is ambiguous, or is not about this database, reply in plain text with a short question or explanation instead of calling submit_plan.
- If submit_plan returns errors, fix exactly those and submit again.

Tables and their filterable columns:
${tools.schemaText()}`;

/** Prior turns from the client: plain text only, trimmed, alternating roles. */
const toMessages = (history, message) => {
  const turns = (Array.isArray(history) ? history : [])
    .filter((t) => t && (t.role === "user" || t.role === "assistant") && typeof t.content === "string" && t.content.trim())
    .slice(-MAX_HISTORY)
    .map((t) => ({ role: t.role, content: t.content.slice(0, 4 * MAX_MESSAGE_CHARS) }));
  while (turns.length && turns[0].role !== "user") turns.shift();

  const merged = [];
  for (const t of [...turns, { role: "user", content: message }]) {
    const last = merged[merged.length - 1];
    if (last && last.role === t.role) last.content += `\n\n${t.content}`;
    else merged.push({ ...t });
  }
  return merged;
};

const textOf = (content) =>
  content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();

/**
 * The model loop for one question: lookups until a valid plan, a text reply,
 * or too many failed attempts. `meter` collects model calls and tokens.
 */
const runTurns = async ({ system, toolDefs, messages, createMessage, meter }) => {
  const lookups = [];
  let repairs = 0;

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const res = await createMessage({ system, tools: toolDefs, messages });
    meter.modelCalls++;
    meter.model = res.model || meter.model;
    meter.tokens = usage.addUsage(meter.tokens, res.usage);
    messages.push({ role: "assistant", content: res.content });

    const toolUses = res.content.filter((b) => b.type === "tool_use");
    if (!toolUses.length) {
      const text = textOf(res.content);
      if (!text) throw new AgentError(502, "Empty model response", `stop_reason: ${res.stop_reason}`);
      return { explanation: text, calls: [], lookups };
    }

    const results = [];
    let planErrors = null;
    for (const use of toolUses) {
      if (use.name === "lookup_concepts") {
        const out = await tools.lookupConcepts(use.input || {});
        lookups.push({ ...use.input, found: tools.lookupCount(out) });
        results.push({ type: "tool_result", tool_use_id: use.id, content: JSON.stringify(out) });
      } else if (use.name === "submit_plan") {
        const { plan, errors } = await tools.validatePlan(use.input);
        if (plan) return { ...plan, lookups };
        planErrors = errors;
        results.push({
          type: "tool_result",
          tool_use_id: use.id,
          is_error: true,
          content: `The plan was rejected; nothing ran. Fix these and call submit_plan again:\n${errors.join("\n")}`,
        });
      } else {
        results.push({ type: "tool_result", tool_use_id: use.id, is_error: true, content: `Unknown tool ${use.name}` });
      }
    }

    if (planErrors && ++repairs > MAX_REPAIRS) {
      throw new AgentError(422, "No valid plan", `The model could not produce a valid query: ${planErrors.join("; ")}`);
    }
    messages.push({ role: "user", content: results });
  }

  throw new AgentError(422, "No valid plan", `No plan after ${MAX_TURNS} model turns.`);
};

/**
 * Plan a question for `userId`. Resolves:
 *   { explanation, calls: [...], lookups: [{ query, table, column, found }],
 *     quota: { used, limit } }
 * where calls is empty when the model answered in text (clarification or
 * out of scope). Rejects with AgentError (429 once the daily cap is reached).
 *
 * Every question that reaches the model is logged with its token usage,
 * whether it succeeds or fails (services/agentUsage.js).
 */
exports.plan = async ({ message, history, userId }, { createMessage = llm.createMessage } = {}) => {
  if (typeof message !== "string" || !message.trim()) {
    throw new AgentError(400, "Invalid question", "message is required.");
  }
  if (message.length > MAX_MESSAGE_CHARS) {
    throw new AgentError(400, "Invalid question", `message is limited to ${MAX_MESSAGE_CHARS} characters.`);
  }
  if (!db.concept || !db.person) {
    throw new AgentError(503, "Agent unavailable", "The agent needs the omop and vocab features enabled.");
  }

  const { used, limit } = await usage.checkQuota(userId);

  const meter = { modelCalls: 0, model: undefined, tokens: usage.emptyUsage() };
  const startedAt = Date.now();
  let outcome = "500";

  try {
    const result = await runTurns({
      system: systemPrompt(),
      toolDefs: tools.toolDefs(),
      messages: toMessages(history, message.trim()),
      createMessage,
      meter,
    });
    outcome = result.calls.length ? "plan" : "text";
    return {
      ...result,
      quota: { used: used + 1, limit },
      usage: { model: meter.model, modelCalls: meter.modelCalls, ...meter.tokens },
    };
  } catch (err) {
    outcome = String(err.status || 500);
    throw err;
  } finally {
    if (meter.modelCalls > 0) {
      await usage.record({
        userId,
        model: meter.model,
        outcome,
        modelCalls: meter.modelCalls,
        ...meter.tokens,
        durationMs: Date.now() - startedAt,
      });
    }
  }
};
