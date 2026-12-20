const db = require("../../../models");
const Sequelize = require('sequelize');
const { Op } = Sequelize;
const { getPaginationAndSort } = require("./_helper");

// Case-insensitive name matching on every dialect: SQLite's LIKE already
// ignores ASCII case, Postgres's does not.
const likeOp = () => (db.concept.sequelize.getDialect() === "postgres" ? Op.iLike : Op.like);

/**
 * 
 * @param {Number} page 
 * @param {Number} pageSize 
 * @param {Array<Array<String>>} sortOrder 
 * @returns all concepts
 */
exports.findAll = (table, column, page, pageSize, sortOrder, vocabularyId, conceptClassId, conceptCode) => {
  const {order, offset, limit } = getPaginationAndSort(page, pageSize, sortOrder);

  const where = {};

  if (table) {
    where.table_name = String(table);
  }

  if (column) {
    where.column_name = String(column);
  }

  if (vocabularyId) {
    where.vocabulary_id = String(vocabularyId);
  }

  if (conceptClassId) {
    where.concept_class_id = String(conceptClassId);
  }

  if (conceptCode) {
    where.concept_code = String(conceptCode);
  }

  return db.concept.findAll({
    where,
    order,
    offset,
    limit,
  });
};

/**
 * 
 * @param {Number} cid 
 * @returns the concept with the given id
 */
exports.findById = (cid) => {
  return db.concept.findByPk(cid);
};

/**
 *
 * @param {String} name - The search term.
 * @param {String} table - The table to filter concepts by.
 * @param {Number} page - The current page number.
 * @param {Number} pageSize - Number of items per page.
 * @param {Boolean} exactMatch - Whether to match terms exactly.
 * @returns {Promise} - A promise that resolves with the concepts of the current page.
 */
exports.searchByName = (name, table, column, page, pageSize, exactMatch = false, sortOrder, vocabularyId, conceptClassId, conceptCode) => {
  const { order, offset, limit } = getPaginationAndSort(page, pageSize, sortOrder);

  if (typeof name !== "string") {
    throw new TypeError("Name must be a string");
  }

  if (name.trim() === "") {
    throw new Error("Name cannot be empty");
  }

  const searchString = name.trim();

  const where = {};

  if (exactMatch) {
    where.concept_name = searchString;
  } else {
    where.concept_name = {
      [likeOp()]: `%${searchString}%`,
    };
  }

  if (table) {
    where.table_name = String(table);
  }

  if (column) {
    where.column_name = String(column);
  }

  if (vocabularyId) {
    where.vocabulary_id = String(vocabularyId);
  }

  if (conceptClassId) {
    where.concept_class_id = String(conceptClassId);
  }

  if (conceptCode) {
    where.concept_code = String(conceptCode);
  }

  return db.concept.findAll({
    where,
    order,
    offset,
    limit,
  });
};

/**
 * Concepts whose name contains every word of `text` (case-insensitive, any
 * order), optionally limited to the table/column they occur in, most
 * frequent first. "heart failure" finds "Congestive heart failure" and
 * "Heart failure with reduced ejection fraction".
 *
 * @param {Object} opts
 * @param {String} opts.text - Words to match; up to 6 are used.
 * @param {String} [opts.table] - OMOP table the concept occurs in.
 * @param {String} [opts.column] - Column within that table.
 * @param {Number} [opts.limit=30]
 * @param {String[]} [opts.attributes] - Columns to return (default: all).
 * @returns {Promise<Array>} concepts; [] when nothing matches.
 */
exports.findByWords = ({ text, table, column, limit = 30, attributes }) => {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean).slice(0, 6);
  if (!words.length) throw new Error("Name cannot be empty");

  const like = likeOp();
  const where = { [Op.and]: words.map((w) => ({ concept_name: { [like]: `%${w}%` } })) };
  if (table) where.table_name = String(table);
  if (column) where.column_name = String(column);

  return db.concept.findAll({
    attributes,
    where,
    order: [["count", "DESC"]],
    limit,
  });
};

/**
 * Which of `ids` occur in table.column — the concepts table only lists
 * concepts actually present in the data.
 *
 * @returns {Promise<Array>} [{ concept_id, concept_name }] for the ids found.
 */
exports.findInColumn = ({ ids, table, column }) =>
  db.concept.findAll({
    attributes: ["concept_id", "concept_name"],
    where: { table_name: String(table), column_name: String(column), concept_id: { [Op.in]: ids } },
  });
