const svc = require("../services/person");
const cohortSvc = require("../services/cohort-search");
const { createCachedListHandler } = require("../services/_search-handler");

const cachedList = createCachedListHandler("person", svc);

// POST /api/omop/person/cohort-search — persons matching criteria across
// tables (services/cohort-search.js); same cache/deferral as /search.
exports.cohortSearch = createCachedListHandler("person", cohortSvc, {
  validateBody: cohortSvc.validateCohortBody,
  cacheEntity: "person_cohort",
});

exports.findAll = cachedList;
exports.search = cachedList;

exports.findById = (req, res) => {
  const { pid } = req.params;
  svc.findById(pid)
    .then((result) => {
      if (result) return res.status(200).json(result);
      return res.status(404).json({ message: "Not found." });
    })
    .catch((err) => res.status(500).json({ message: err.message }));
};
