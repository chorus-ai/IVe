/**
 * Adapter for the Anthropic Messages API, used by the IVe agent.
 *
 * The only module that knows the provider, its SDK and its credentials. The
 * agent workflow (services/agent.js) talks to `createMessage` and handles
 * `AgentError`s, so swapping providers means replacing this file.
 *
 * Lives in the ive feature because the agent is its only consumer; promote it
 * to utils/ if a second feature needs a model.
 */

const env = require("../../../config/env");

const MAX_TOKENS = 4096;
const TIMEOUT_MS = 60000;

class AgentError extends Error {
  constructor(status, title, detail) {
    super(detail);
    this.name = "AgentError";
    this.status = status;
    this.problem = { type: "agent-error", title, detail, status };
  }
}

let client;
const getClient = () => {
  if (!env.anthropicApiKey) {
    throw new AgentError(503, "Agent unavailable", "ANTHROPIC_API_KEY is not set on the server.");
  }
  if (!client) {
    // Required lazily: a deploy that skipped `npm install` then loses only
    // the agent (503), not the whole server at boot.
    let Anthropic;
    try {
      Anthropic = require("@anthropic-ai/sdk");
    } catch {
      throw new AgentError(503, "Agent unavailable", "@anthropic-ai/sdk is not installed on the server (run npm install).");
    }
    client = new Anthropic({ apiKey: env.anthropicApiKey, timeout: TIMEOUT_MS, maxRetries: 2 });
  }
  return client;
};

/**
 * One Messages API call. `system` is cached (it carries the OMOP schema, the
 * same on every request), so repeat questions pay for it once per cache window.
 * Resolves the raw response: { content, stop_reason, usage, ... }.
 */
exports.createMessage = async ({ system, tools, messages }) => {
  try {
    return await getClient().messages.create({
      model: env.iveAgentModel,
      max_tokens: MAX_TOKENS,
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      tools,
      messages,
    });
  } catch (err) {
    if (err instanceof AgentError) throw err;
    console.error("[agent] model request failed:", err.status || "", err.message);
    throw new AgentError(502, "Model request failed", err.message);
  }
};

exports.AgentError = AgentError;
