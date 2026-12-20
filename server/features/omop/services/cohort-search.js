"use strict";

// Cohort search: persons matching criteria across several OMOP tables.
//
//   POST /api/omop/person/cohort-search
//   { "match": "all",
//     "criteria": [
//       { "table": "person",        "filters": { "gender_concept_id": [8532] } },
//       { "table": "drug_exposure", "filters": { "drug_concept_id": [1321341] } },
//       { "table": "drug_exposure", "filters": { ... }, "exclude": true } ] }
//
// A person criterion filters `person` directly; any other table becomes a
// correlated subquery — `EXISTS (SELECT 1 FROM <table> WHERE <filters> AND
// person_id = person.person_id)`, or `NOT EXISTS` when `exclude` is set.
// That is a semi-join: each person appears once however many rows match, so
// counts and paging stay correct, and the database stops at the first match.
//
// Each criterion's filters go through the same column check
// (validateFilterBody) and the same builder (buildWhereClause) as the
// single-table searches, so a filter means the same thing in both. Values are
// escaped by Sequelize's query generator, never concatenated.
//
// Not supported: timing between criteria ("within 24 h of"), nesting.

const { Op, col, literal } = require("sequelize");
const db = require("../../../models");
const { buildWhereClause, getAttributes, getPaginationAndSort } = require("./_helper");
const { validateFilterBody, ValidationError, ENTITY_CONFIG } = require("./omop-search-validator");

const MAX_CRITERIA = 8;
const MATCH = ["all", "any"];

/** OMOP tables a criterion may use: person itself, and any table with a person_id. */
const cohortTables = () =>
  Object.keys(ENTITY_CONFIG).filter((t) => db[t] && (t === "person" || db[t].rawAttributes.person_id));

/**
 * Validate and normalize a cohort body. Always returns `match` explicitly, so
 * the body has two keys and gets a hashed (collision-free) cache key.
 */
function validateCohortBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ValidationError("Request body must be an object");
  }
  const match = body.match === undefined ? "all" : body.match;
  if (!MATCH.includes(match)) throw new ValidationError('match must be "all" or "any"');

  const { criteria } = body;
  if (!Array.isArray(criteria) || criteria.length < 1 || criteria.length > MAX_CRITERIA) {
    throw new ValidationError(`criteria must be a list of 1-${MAX_CRITERIA}`);
  }

  const allowed = cohortTables();
  const normalized = criteria.map((c, i) => {
    if (!c || typeof c !== "object") throw new ValidationError(`criteria[${i}] must be an object`);
    if (!allowed.includes(c.table)) {
      throw new ValidationError(`criteria[${i}].table must be one of: ${allowed.join(", ")}`);
    }
    if (c.exclude !== undefined && typeof c.exclude !== "boolean") {
      throw new ValidationError(`criteria[${i}].exclude must be true or false`);
    }
    try {
      const filters = validateFilterBody(c.table, c.filters);
      return { table: c.table, filters, exclude: c.exclude === true };
    } catch (err) {
      throw new ValidationError(`criteria[${i}]: ${err.message}`);
    }
  });

  return { match, criteria: normalized };
}

/** `EXISTS (...)` for one non-person criterion, correlated to the outer person row. */
function existsClause({ table, filters, exclude }, alias) {
  const model = db[table];
  const where = { ...buildWhereClause(filters), person_id: { [Op.eq]: col("person.person_id") } };
  const sql = model.sequelize
    .getQueryInterface()
    .queryGenerator.selectQuery(model.getTableName(), { attributes: [literal("1")], where, tableAs: alias }, model)
    .replace(/;\s*$/, "");
  return literal(`${exclude ? "NOT " : ""}EXISTS (${sql})`);
}

/** The WHERE for db.person: inclusions combined by `match`, exclusions always AND-ed. */
function buildCohortWhere({ match, criteria }) {
  const include = [];
  const exclude = [];
  criteria.forEach((c, i) => {
    let clause;
    if (c.table === "person") {
      const w = buildWhereClause(c.filters);
      clause = c.exclude ? { [Op.not]: w } : w;
    } else {
      clause = existsClause(c, `c${i}`);
    }
    (c.exclude ? exclude : include).push(clause);
  });

  const parts = [...exclude];
  if (include.length) parts.unshift(match === "any" ? { [Op.or]: include } : { [Op.and]: include });
  return { [Op.and]: parts };
}

// Same interface as the per-entity services, so createCachedListHandler can
// drive it. `body` has already been through validateCohortBody.
exports.advancedSearch = (body, attrs, page, pageSize, sortOrder) => {
  const { order, offset, limit } = getPaginationAndSort(page, pageSize, sortOrder, "person_id");
  return db.person.findAll({
    where: buildCohortWhere(body),
    attributes: getAttributes(attrs, "person"),
    order,
    offset,
    limit,
  });
};

exports.countBySearch = (body) => db.person.count({ where: buildCohortWhere(body) });

// A cohort always has criteria, so the handler never takes the unfiltered path.
exports.findAll = () => {
  throw new ValidationError("criteria are required");
};
exports.countAll = exports.findAll;

exports.validateCohortBody = validateCohortBody;
exports.cohortTables = cohortTables;
exports.MAX_CRITERIA = MAX_CRITERIA;
exports.buildCohortWhere = buildCohortWhere;
