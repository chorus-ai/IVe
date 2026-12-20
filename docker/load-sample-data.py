#!/usr/bin/env python3
"""
Load a public synthetic OMOP CDM sample (OHDSI Eunomia) into IVe's databases,
so a fresh install has something to explore.

    docker compose exec api python3 /srv/load-sample-data.py            # GiBleed
    docker compose exec api python3 /srv/load-sample-data.py --dataset synthea27nj

What it does:
  1. Downloads the dataset (CSV zip) from github.com/OHDSI/EunomiaDatasets,
     or uses --zip <file> if you already have it.
  2. Loads the OMOP clinical tables IVe reads into the OMOP database
     (OMOP_DB_STORAGE).
  3. Adds a few sample cohorts (most common conditions and drugs), because
     the Eunomia datasets ship none.
  4. Rebuilds the `concepts` search index in the app database
     (APP_DB_STORAGE): every concept used in each table/column with its
     patient count, named from the dataset's vocabulary. Same result as
     server/python-scripts/concepts-handler-sqlite.py, without pandas.

Refuses to touch an OMOP database that already has patients unless --force
is given, so it cannot overwrite real data by accident. SQLite only; standard
library only, so it runs on the api image's system python3.

Synced to the IVe repo as docker/load-sample-data.py and baked into the api
image as /srv/load-sample-data.py; edit the copy in docker/ive/.
"""

import argparse
import csv
import io
import os
import re
import sqlite3
import sys
import tempfile
import urllib.request
import zipfile

BASE = "https://raw.githubusercontent.com/OHDSI/EunomiaDatasets/main/datasets"
DATASETS = {
    "gibleed": (f"{BASE}/GiBleed/GiBleed_5.5.zip",
                "GiBleed: 2,694 synthetic patients (Synthea), CDM 5.5"),
    "synthea27nj": (f"{BASE}/Synthea27Nj/Synthea27Nj_5.4.zip",
                    "Synthea27Nj: 28 synthetic patients, CDM 5.4"),
}

# The OMOP tables IVe models (server/features/omop/models/).
CLINICAL_TABLES = [
    "person", "observation_period", "visit_occurrence", "visit_detail",
    "condition_occurrence", "drug_exposure", "procedure_occurrence",
    "device_exposure", "measurement", "observation", "death", "note", "note_nlp",
]

# Table -> concept columns indexed for search. Same set as
# server/python-scripts/concepts-handler-sqlite.py.
CONCEPT_COLUMNS = {
    "person": ["ethnicity_concept_id", "gender_concept_id", "race_concept_id"],
    "death": ["cause_concept_id", "death_type_concept_id"],
    "condition_occurrence": ["condition_concept_id", "condition_status_concept_id", "condition_type_concept_id"],
    "device_exposure": ["device_concept_id", "device_type_concept_id", "unit_concept_id"],
    "drug_exposure": ["drug_concept_id", "drug_type_concept_id", "route_concept_id"],
    "measurement": ["meas_event_field_concept_id", "measurement_concept_id", "measurement_type_concept_id",
                    "operator_concept_id", "unit_concept_id", "value_as_concept_id"],
    "observation": ["obs_event_field_concept_id", "observation_concept_id", "observation_type_concept_id",
                    "qualifier_concept_id", "unit_concept_id", "value_as_concept_id"],
    "procedure_occurrence": ["modifier_concept_id", "procedure_concept_id", "procedure_type_concept_id"],
    "visit_detail": ["admitted_from_concept_id", "discharged_to_concept_id", "visit_detail_concept_id",
                     "visit_detail_type_concept_id"],
    "visit_occurrence": ["admitted_from_concept_id", "discharged_to_concept_id", "visit_concept_id",
                         "visit_type_concept_id"],
    "note": ["encoding_concept_id", "language_concept_id", "note_class_concept_id",
             "note_event_field_concept_id", "note_type_concept_id"],
    "note_nlp": ["note_nlp_concept_id"],
}

CONCEPTS_DDL = [
    """CREATE TABLE IF NOT EXISTS concepts (
        concept_id INTEGER, concept_name VARCHAR(255),
        concept_class_id VARCHAR(20) NOT NULL, concept_code VARCHAR(50) NOT NULL,
        vocabulary_id VARCHAR(20) NOT NULL, table_name VARCHAR(255) NOT NULL,
        column_name VARCHAR(255) NOT NULL, count INTEGER,
        PRIMARY KEY (concept_id, table_name, column_name))""",
    "CREATE INDEX IF NOT EXISTS concepts_table_name_column_name ON concepts (table_name, column_name)",
    "CREATE INDEX IF NOT EXISTS concepts_concept_name ON concepts (concept_name)",
    "CREATE INDEX IF NOT EXISTS concepts_vocabulary_id ON concepts (vocabulary_id)",
    "CREATE INDEX IF NOT EXISTS concepts_concept_class_id ON concepts (concept_class_id)",
    "CREATE INDEX IF NOT EXISTS concepts_concept_code ON concepts (concept_code)",
]

# IVe's cohort_definition model maps its attributes to these column names.
COHORT_DEFINITION_DDL = """CREATE TABLE IF NOT EXISTS cohort_definition (
    id INTEGER PRIMARY KEY, name VARCHAR(255) NOT NULL, description TEXT,
    expression_type TEXT, created_date DATETIME)"""
COHORT_DDL = """CREATE TABLE IF NOT EXISTS cohort (
    cohort_definition_id INTEGER NOT NULL, subject_id INTEGER NOT NULL,
    cohort_start_date DATE NOT NULL, cohort_end_date DATE NOT NULL,
    PRIMARY KEY (cohort_definition_id, subject_id))"""


def die(msg):
    print(f"error: {msg}", file=sys.stderr)
    sys.exit(1)


def sqlite_path(var, default):
    path = os.environ.get(var) or default
    dialect = os.environ.get(var.replace("_STORAGE", "_DIALECT"), "sqlite")
    if dialect != "sqlite":
        die(f"{var.replace('_STORAGE', '_DIALECT')}={dialect}: this loader supports SQLite only.")
    return path


# "1963-12-31T00:00:00Z" or "1963-12-31 00:00:00" -> the form Sequelize writes
# for DATE on SQLite; it reads anything else back as null.
DATETIME = re.compile(r"^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.\d+)?Z?$")


def convert(value):
    """CSV text -> int / float / datetime text / text / NULL."""
    if value == "":
        return None
    m = DATETIME.match(value)
    if m:
        return f"{m.group(1)} {m.group(2)}.000 +00:00"
    try:
        return int(value)
    except ValueError:
        pass
    try:
        return float(value)
    except ValueError:
        return value


def read_csv(zf, names, table):
    """Return (lower-case header, row iterator) for <table>.csv in the zip, or None."""
    match = [n for n in names if os.path.basename(n).lower() == f"{table}.csv"]
    if not match:
        return None
    reader = csv.reader(io.TextIOWrapper(zf.open(match[0]), encoding="utf-8", newline=""))
    header = [h.strip().lower() for h in next(reader)]
    return header, reader


def table_columns(con, table):
    return [r[1] for r in con.execute(f'PRAGMA table_info("{table}")')]


def load_table(con, zf, names, table):
    data = read_csv(zf, names, table)
    if data is None:
        print(f"  {table}: not in dataset, skipped")
        return 0
    header, rows = data
    existing = table_columns(con, table)
    if not existing:
        # Server has not created it yet: create it from the CSV header.
        con.execute(f'CREATE TABLE "{table}" ({", ".join(header)})')
        existing = header
    cols = [c for c in header if c in existing]
    idx = [header.index(c) for c in cols]
    sql = f'INSERT INTO "{table}" ({", ".join(cols)}) VALUES ({", ".join("?" * len(cols))})'
    con.execute(f'DELETE FROM "{table}"')
    n = 0
    batch = []
    for row in rows:
        batch.append([convert(row[i]) for i in idx])
        if len(batch) == 5000:
            con.executemany(sql, batch)
            n += len(batch)
            batch = []
    con.executemany(sql, batch)
    n += len(batch)
    print(f"  {table}: {n:,} rows")
    return n


def load_vocabulary(zf, names):
    data = read_csv(zf, names, "concept")
    if data is None:
        die("dataset has no CONCEPT.csv")
    header, rows = data
    i = {c: header.index(c) for c in ("concept_id", "concept_name", "concept_class_id", "concept_code", "vocabulary_id")}
    return {int(r[i["concept_id"]]): (r[i["concept_name"]], r[i["concept_class_id"]], r[i["concept_code"]], r[i["vocabulary_id"]])
            for r in rows}


def add_sample_cohorts(con, vocab):
    con.execute(COHORT_DEFINITION_DDL)
    con.execute(COHORT_DDL)
    if con.execute("SELECT COUNT(*) FROM cohort_definition").fetchone()[0]:
        print("  cohorts: dataset already has cohort definitions, none added")
        return
    total = con.execute("SELECT COUNT(*) FROM person").fetchone()[0]
    picks = []
    for table, col, date_col, k in (("condition_occurrence", "condition_concept_id", "condition_start_date", 4),
                                    ("drug_exposure", "drug_concept_id", "drug_exposure_start_date", 2)):
        if not table_columns(con, table):
            continue
        # Concepts held by 2-50% of patients: a cohort of everyone shows nothing.
        top = con.execute(f"""SELECT {col}, COUNT(DISTINCT person_id) n FROM {table}
                              WHERE {col} IS NOT NULL AND {col} != 0
                              GROUP BY {col}
                              HAVING n BETWEEN MAX(2, 0.02 * ?) AND 0.5 * ?
                              ORDER BY n DESC LIMIT {k}""", (total, total)).fetchall()
        picks += [(table, col, date_col, cid) for cid, _ in top if cid in vocab]
    for def_id, (table, col, date_col, cid) in enumerate(picks, start=1):
        label = "Condition" if table == "condition_occurrence" else "Drug"
        name = vocab[cid][0]
        con.execute("INSERT INTO cohort_definition (id, name, description, expression_type, created_date) "
                    "VALUES (?, ?, ?, ?, datetime('now'))",
                    (def_id, f"Sample: {name}",
                     f"{label} cohort generated by load-sample-data.py: patients with {name} "
                     f"(concept {cid}), entering at their first record.", "SAMPLE"))
        con.execute(f"""INSERT INTO cohort (cohort_definition_id, subject_id, cohort_start_date, cohort_end_date)
                        SELECT ?, t.person_id, MIN(substr(t.{date_col}, 1, 10)),
                               COALESCE(MAX(substr(op.observation_period_end_date, 1, 10)), MIN(substr(t.{date_col}, 1, 10)))
                        FROM {table} t
                        LEFT JOIN observation_period op ON op.person_id = t.person_id
                        WHERE t.{col} = ?
                        GROUP BY t.person_id""", (def_id, cid))
        n = con.execute("SELECT COUNT(*) FROM cohort WHERE cohort_definition_id = ?", (def_id,)).fetchone()[0]
        print(f"  cohort {def_id}: Sample: {name} ({n} patients)")


def build_concept_index(omop, app_path, vocab):
    app = sqlite3.connect(app_path)
    for ddl in CONCEPTS_DDL:
        app.execute(ddl)
    app.execute("DELETE FROM concepts")
    total = 0
    for table, columns in CONCEPT_COLUMNS.items():
        present = table_columns(omop, table)
        count_field = "note_id" if table == "note_nlp" else "person_id"
        for col in columns:
            if col not in present:
                continue
            rows = []
            for cid, n in omop.execute(f"""SELECT {col}, COUNT(DISTINCT {count_field}) FROM {table}
                                           WHERE {col} IS NOT NULL GROUP BY {col}"""):
                v = vocab.get(cid)
                if not v or cid == 0 or v[0] == "No matching concept":
                    continue
                rows.append((cid, v[0], v[1], v[2], v[3], table, col, n))
            app.executemany("INSERT INTO concepts VALUES (?, ?, ?, ?, ?, ?, ?, ?)", rows)
            total += len(rows)
    app.commit()
    app.close()
    print(f"  concepts: {total:,} search entries")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dataset", choices=sorted(DATASETS), default="gibleed")
    ap.add_argument("--zip", help="use this downloaded Eunomia CSV zip instead of downloading")
    ap.add_argument("--force", action="store_true", help="replace an OMOP database that already has patients")
    args = ap.parse_args()

    omop_path = sqlite_path("OMOP_DB_STORAGE", "data/omop.sqlite3")
    app_path = sqlite_path("APP_DB_STORAGE", "data/app.sqlite3")

    omop = sqlite3.connect(omop_path)
    if table_columns(omop, "person") and omop.execute("SELECT COUNT(*) FROM person").fetchone()[0] and not args.force:
        die(f"{omop_path} already has patients. Re-run with --force to replace them with the sample.")

    url, label = DATASETS[args.dataset]
    zip_path = args.zip
    if not zip_path:
        zip_path = os.path.join(tempfile.gettempdir(), os.path.basename(url))
        print(f"Downloading {label}\n  {url}")
        urllib.request.urlretrieve(url, zip_path)

    with zipfile.ZipFile(zip_path) as zf:
        names = [n for n in zf.namelist() if not n.startswith("__MACOSX/")]
        print(f"Loading OMOP tables into {omop_path}")
        with omop:
            for t in CLINICAL_TABLES:
                load_table(omop, zf, names, t)
            for t in ("cohort_definition", "cohort"):
                if table_columns(omop, t):
                    omop.execute(f'DELETE FROM "{t}"')
        print("Reading vocabulary")
        vocab = load_vocabulary(zf, names)
        print(f"  {len(vocab):,} concepts")

    print("Adding sample cohorts")
    with omop:
        add_sample_cohorts(omop, vocab)
    print(f"Building the concept search index in {app_path}")
    build_concept_index(omop, app_path, vocab)
    omop.close()
    print("\nDone. Restart the api so cached results are dropped:  docker compose restart api")


if __name__ == "__main__":
    main()
