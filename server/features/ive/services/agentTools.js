/**
 * Tools and plan validation for the IVe agent.
 *
 * The model gets two tools:
 *   lookup_concepts  vocabulary search, restricted to concepts that occur in a
 *                    given OMOP column (the vocab `concepts` table). Returns
 *                    ids, names and vocabularies only — never counts or rows.
 *   submit_plan      the answer: OMOP calls for the client to run — either a
 *                    single-table search, or a cohort search (persons matching
 *                    criteria across tables, via EXISTS; omop/cohort-search.js).
 *
 * Every submitted call is checked here before anything runs, with the same
 * validator the OMOP search routes use plus value-shape and concept checks.
 * Errors go back to the model as text so it can repair the plan.
 *
 * The schema text and tool enums are built from the loaded Sequelize models,
 * so they always match the OMOP API actually mounted.
 */

const db = require("../../../models");
const vocabConcepts = require("../../vocab/services/concept");
const {
  validateFilterBody,
  validateQuery,
  ENTITY_CONFIG,
  MAX_PAGE_SIZE,
} = require("../../omop/services/omop-search-validator");
const cohortSearch = require("../../omop/services/cohort-search");

const MAX_CALLS = 4;
const MAX_CRITERIA = 6;
const DEFAULT_PAGE_SIZE = 50;
const MAX_IDS_PER_FILTER = 500;
const LOOKUP_LIMIT = 30;
// Unscoped lookups: rows scanned, then capped per table.column so one busy
// column cannot crowd out the others.
const LOOKUP_SCAN = 200;
const LOOKUP_PER_LOCATION = 8;
const NUMERIC_TYPES = new Set(["INTEGER", "BIGINT", "FLOAT", "DOUBLE", "DOUBLE PRECISION", "DECIMAL", "REAL"]);

const tables = () => Object.keys(ENTITY_CONFIG).filter((t) => db[t]);

/**
 * How buildWhereClause (omop/services/_helper.js) will treat a filter key —
 * same precedence, so a value valid here is applied as written there.
 */
const columnKind = (key, attr) => {
  if (key.endsWith("_date") || key.endsWith("_datetime")) return "date";
  if (key.endsWith("_time") || key.endsWith("_source_value")) return "text";
  if (key.endsWith("_id")) return "id";
  if (NUMERIC_TYPES.has(attr.type.key)) return "number";
  return "text";
};

const KIND_HINT = {
  id: "int[]",
  date: 'date: "YYYY-MM-DD" or {gt|lt|eq: date, between: [date, date]}',
  number: "number (exact match only)",
  text: 'text: "substring" or {contains|startsWith|endsWith|eq: text}',
};

/** One line per table: its columns and the value each accepts. */
exports.schemaText = () =>
  tables()
    .map((t) => {
      const cols = Object.entries(db[t].rawAttributes).map(([k, a]) => {
        const kind = columnKind(k, a);
        return kind === "id" ? k : `${k} (${kind})`;
      });
      const unbounded = ENTITY_CONFIG[t].unboundedRequiresFilter ? "" : " [no person_id]";
      return `${t}${unbounded}: ${cols.join(", ")}`;
    })
    .join("\n") +
  `\n\nColumns without a suffix take ${KIND_HINT.id}. Value forms: ${KIND_HINT.date}; ${KIND_HINT.number}; ${KIND_HINT.text}.`;

exports.toolDefs = () => {
  const tableEnum = tables();
  const cohortTableEnum = cohortSearch.cohortTables();
  return [
    {
      name: "lookup_concepts",
      description:
        "Find OMOP concept ids by name, limited to concepts that actually occur in this dataset. Use it for " +
        "every *_concept_id filter; never use ids from memory. Matches every word as a case-insensitive " +
        "substring, most frequent first. Returns at most 30. Give table and column when you know where the " +
        "concept is recorded; omit them to find where it occurs — results then come grouped by table.column, " +
        `at most ${LOOKUP_PER_LOCATION} per location.`,
      input_schema: {
        type: "object",
        additionalProperties: false,
        properties: {
          query: { type: "string", description: 'Words to match in concept_name, e.g. "norepinephrine".' },
          table: { type: "string", enum: tableEnum, description: "Optional. Omit to search every table." },
          column: {
            type: "string",
            description: 'Optional. The *_concept_id column, e.g. "drug_concept_id". Omit to search every column.',
          },
        },
        required: ["query"],
      },
    },
    {
      name: "submit_plan",
      description:
        `Submit the final plan: up to ${MAX_CALLS} calls the user's screen will run. A "search" call lists or ` +
        'counts rows of ONE table. A "cohort" call finds PERSONS matching criteria across tables ' +
        '(e.g. female AND received a drug, or a diagnosis WITHOUT a drug); it returns person rows.',
      input_schema: {
        type: "object",
        additionalProperties: false,
        properties: {
          explanation: {
            type: "string",
            description: "One or two sentences for the user: what the calls show, and any limitation.",
          },
          calls: {
            type: "array",
            maxItems: MAX_CALLS,
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                title: { type: "string", description: 'Short label, e.g. "Norepinephrine exposures".' },
                type: {
                  type: "string",
                  enum: ["search", "cohort"],
                  description: '"search" (default): table + filters. "cohort": match + criteria; omit table and filters.',
                },
                table: { type: "string", enum: tableEnum, description: "search only" },
                filters: {
                  type: "object",
                  description: "search only. Column -> value, using only that table's columns and value forms.",
                },
                match: {
                  type: "string",
                  enum: ["all", "any"],
                  description: 'cohort only: "all" = every inclusion criterion (AND), "any" = at least one (OR). Default "all".',
                },
                criteria: {
                  type: "array",
                  maxItems: MAX_CRITERIA,
                  description: "cohort only: one entry per condition on the person.",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    properties: {
                      table: { type: "string", enum: cohortTableEnum, description: "person, or a table with person_id" },
                      filters: { type: "object", description: "Column -> value for that table." },
                      exclude: { type: "boolean", description: "true = persons WITHOUT a matching row." },
                    },
                    required: ["table", "filters"],
                  },
                },
                view: {
                  type: "string",
                  enum: ["table", "count"],
                  description: '"table" lists rows; "count" shows only how many match.',
                },
                page_size: { type: "integer", description: `Rows to list, 1-${MAX_PAGE_SIZE}. Default ${DEFAULT_PAGE_SIZE}.` },
              },
              required: ["title", "view"],
            },
          },
        },
        required: ["explanation", "calls"],
      },
    },
  ];
};

const CONCEPT_ATTRIBUTES = ["concept_id", "concept_name", "vocabulary_id", "concept_class_id"];

/**
 * Concepts matching `query` anywhere in the searchable tables, grouped by
 * table.column (busiest first). Source-value columns are skipped: they mostly
 * repeat the standard concepts under a non-standard id.
 */
const lookupLocations = async ({ query, table, column }) => {
  const rows = await vocabConcepts.findByWords({
    text: query,
    table,
    column,
    limit: LOOKUP_SCAN,
    attributes: [...CONCEPT_ATTRIBUTES, "table_name", "column_name"],
  });
  const searchable = new Set(tables());
  const groups = new Map();
  let total = 0;
  for (const r of rows) {
    const { table_name, column_name, ...concept } = r.get({ plain: true });
    if (!searchable.has(table_name) || column_name.endsWith("_source_concept_id")) continue;
    const key = `${table_name}.${column_name}`;
    if (!groups.has(key)) groups.set(key, { table: table_name, column: column_name, concepts: [] });
    const group = groups.get(key);
    if (group.concepts.length >= LOOKUP_PER_LOCATION || total >= LOOKUP_LIMIT) continue;
    group.concepts.push(concept);
    total += 1;
  }
  return [...groups.values()].filter((g) => g.concepts.length);
};

exports.lookupConcepts = async ({ query, table, column }) => {
  if (!String(query || "").trim()) return { error: "query is empty" };
  if (table && !tables().includes(table)) return { error: `unknown table ${table}` };

  // The vocab feature's search; `count` is left out so the model sees names
  // and ids only, nothing derived from patient data.
  if (!table || !column) {
    const locations = await lookupLocations({ query, table, column });
    if (!locations.length) {
      return { locations: [], note: `No concept matching "${query}" occurs in this dataset. Try fewer or different words.` };
    }
    return { locations };
  }

  const rows = await vocabConcepts.findByWords({
    text: query,
    table,
    column,
    limit: LOOKUP_LIMIT,
    attributes: CONCEPT_ATTRIBUTES,
  });
  if (rows.length) return { concepts: rows.map((r) => r.get({ plain: true })) };

  // Nothing in that column: say where the words do occur, so the model can
  // switch column instead of guessing again.
  const elsewhere = (await lookupLocations({ query })).map((g) => `${g.table}.${g.column}`);
  return {
    concepts: [],
    note: elsewhere.length
      ? `No concept matching "${query}" occurs in ${table}.${column}, but some occur in ${elsewhere.join(", ")}.`
      : `No concept matching "${query}" occurs in ${table}.${column}. Try fewer or different words.`,
  };
};

/** How many concepts a lookup result returned, scoped or grouped. */
exports.lookupCount = (out) =>
  out.concepts ? out.concepts.length : (out.locations || []).reduce((n, g) => n + g.concepts.length, 0);

const isInt = (v) => Number.isInteger(v) || (typeof v === "string" && /^\d+$/.test(v));
const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

const RANGE_KEYS = ["gt", "lt", "eq", "between"];
const TEXT_KEYS = ["contains", "startsWith", "endsWith", "eq"];

/** Check one filter value; returns [normalizedValue, error]. */
const checkValue = (kind, key, value) => {
  if (kind === "id") {
    const list = Array.isArray(value) ? value : [value];
    if (!list.length || list.length > MAX_IDS_PER_FILTER || !list.every(isInt)) {
      return [null, `${key} must be a list of 1-${MAX_IDS_PER_FILTER} integers`];
    }
    return [list.map(Number), null];
  }
  if (kind === "date") {
    if (isDate(value)) return [value, null];
    const ok =
      value &&
      typeof value === "object" &&
      Object.keys(value).length > 0 &&
      Object.entries(value).every(([k, v]) =>
        k === "between" ? Array.isArray(v) && v.length === 2 && v.every(isDate) : RANGE_KEYS.includes(k) && isDate(v),
      );
    return ok ? [value, null] : [null, `${key} takes "YYYY-MM-DD" or {gt|lt|eq: date, between: [date, date]}`];
  }
  if (kind === "number") {
    // buildWhereClause ignores range objects on numeric columns, so a range
    // here would silently drop the filter — reject it instead.
    return isNum(value) ? [value, null] : [null, `${key} takes a single number; ranges are not supported on numeric columns`];
  }
  if (typeof value === "string" && value.trim()) return [value, null];
  const ok =
    value &&
    typeof value === "object" &&
    Object.keys(value).length === 1 &&
    TEXT_KEYS.includes(Object.keys(value)[0]) &&
    typeof Object.values(value)[0] === "string";
  return ok ? [value, null] : [null, `${key} takes "substring" or one of {contains|startsWith|endsWith|eq: text}`];
};

/** Concept ids in `ids` that do not occur in table.column, plus names of those that do. */
const checkConcepts = async (table, column, ids) => {
  const rows = await vocabConcepts.findInColumn({ ids, table, column });
  const names = Object.fromEntries(rows.map((r) => [r.concept_id, r.concept_name]));
  return { missing: ids.filter((id) => !(id in names)), names };
};

/**
 * Check one table's filter object: real columns, value shapes, and that every
 * concept id occurs in that column. Reports every problem, not just the first.
 * Resolves { body, concepts, errors }.
 */
const checkFilters = async (table, filters) => {
  if (!filters || typeof filters !== "object" || Array.isArray(filters)) {
    return { body: {}, concepts: {}, errors: ["filters must be an object"] };
  }
  const errors = [];
  const attrs = db[table].rawAttributes;
  const unknown = Object.keys(filters).filter((k) => !Object.prototype.hasOwnProperty.call(attrs, k));
  if (unknown.length) errors.push(`${table} has no column ${unknown.join(", ")}`);

  const body = {};
  const concepts = {};
  for (const [key, value] of Object.entries(filters)) {
    if (unknown.includes(key)) continue;
    const [normalized, error] = checkValue(columnKind(key, attrs[key]), key, value);
    if (error) {
      errors.push(error);
      continue;
    }
    body[key] = normalized;
    if (key.endsWith("_concept_id")) {
      const { missing, names } = await checkConcepts(table, key, normalized);
      Object.assign(concepts, names);
      if (missing.length) {
        errors.push(
          `${key} ${missing.join(", ")} does not occur in ${table}.${key} in this dataset — use lookup_concepts`,
        );
      }
    }
  }
  return { body, concepts, errors };
};

const checkPageSize = (call) => {
  const pageSize = call.page_size === undefined ? DEFAULT_PAGE_SIZE : call.page_size;
  const ok = Number.isInteger(pageSize) && pageSize >= 1 && pageSize <= MAX_PAGE_SIZE;
  return { pageSize, error: ok ? null : `page_size must be an integer from 1 to ${MAX_PAGE_SIZE}` };
};

const checkSearch = async (call) => {
  const { title, table, filters = {}, view } = call;
  if (!tables().includes(table)) return { errors: [`table "${table}" is not searchable`] };

  const { body, concepts, errors } = await checkFilters(table, filters);
  const { pageSize, error } = checkPageSize(call);
  if (error) errors.push(error);
  else {
    try {
      // The OMOP routes' own checks, on exactly what the client will send.
      validateFilterBody(table, body);
      validateQuery(table, { page: 1, pageSize }, body);
    } catch (err) {
      errors.push(err.message);
    }
  }

  if (errors.length) return { errors };
  return {
    call: {
      title: String(title || table).slice(0, 120),
      type: "search",
      table,
      view,
      method: "POST",
      endpoint: `/api/omop/${table}/search`,
      query: { page: 1, pageSize },
      body,
      concepts,
    },
  };
};

const checkCohort = async (call) => {
  const { title, view, criteria } = call;
  const match = call.match === undefined ? "all" : call.match;
  const errors = [];
  if (match !== "all" && match !== "any") errors.push('match must be "all" or "any"');
  if (!Array.isArray(criteria) || criteria.length < 1 || criteria.length > MAX_CRITERIA) {
    return { errors: [...errors, `criteria must be a list of 1-${MAX_CRITERIA}`] };
  }

  const allowed = cohortSearch.cohortTables();
  const normalized = [];
  const concepts = {};
  for (const [i, c] of criteria.entries()) {
    if (!c || !allowed.includes(c.table)) {
      errors.push(`criteria[${i}].table must be one of: ${allowed.join(", ")}`);
      continue;
    }
    const r = await checkFilters(c.table, c.filters);
    errors.push(...r.errors.map((e) => `criteria[${i}]: ${e}`));
    Object.assign(concepts, r.concepts);
    normalized.push({ table: c.table, filters: r.body, ...(c.exclude === true && { exclude: true }) });
  }

  const { pageSize, error } = checkPageSize(call);
  if (error) errors.push(error);
  const body = { match, criteria: normalized };
  if (!errors.length) {
    try {
      // The cohort route's own checks, on exactly what the client will send.
      cohortSearch.validateCohortBody(body);
      validateQuery("person", { page: 1, pageSize }, body);
    } catch (err) {
      errors.push(err.message);
    }
  }

  if (errors.length) return { errors };
  return {
    call: {
      title: String(title || "Cohort").slice(0, 120),
      type: "cohort",
      table: "person",
      view,
      method: "POST",
      endpoint: "/api/omop/person/cohort-search",
      query: { page: 1, pageSize },
      body,
      concepts,
    },
  };
};

const checkCall = async (call) => {
  if (!call || typeof call !== "object") return { errors: ["each call must be an object"] };
  if (call.view !== "table" && call.view !== "count") return { errors: ['view must be "table" or "count"'] };
  const type = call.type === undefined ? "search" : call.type;
  if (type === "cohort") return checkCohort(call);
  if (type === "search") return checkSearch(call);
  return { errors: ['type must be "search" or "cohort"'] };
};

/**
 * Validate a submit_plan input. Resolves { plan } when every call passes, or
 * { errors } — one line per problem, prefixed with the call index — to send
 * back to the model.
 */
exports.validatePlan = async (input) => {
  const { explanation, calls } = input || {};
  if (typeof explanation !== "string" || !explanation.trim()) return { errors: ["explanation is required"] };
  if (!Array.isArray(calls) || calls.length > MAX_CALLS) return { errors: [`calls must be a list of at most ${MAX_CALLS}`] };

  const errors = [];
  const valid = [];
  for (const [i, c] of calls.entries()) {
    const result = await checkCall(c);
    if (result.errors) errors.push(...result.errors.map((e) => `calls[${i}]: ${e}`));
    else valid.push(result.call);
  }
  return errors.length ? { errors } : { plan: { explanation: explanation.trim(), calls: valid } };
};
