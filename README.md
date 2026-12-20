---
description: IVe — Integrated Viewer
---

# IVe — Integrated Viewer

[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

IVe is a clinical research workspace for the OMOP Common Data Model, built for the CHoRUS project. Search clinical vocabularies, build patient cohorts, explore a patient's full record (EHR data, note concepts, waveforms, imaging) and ask questions in plain language through an AI agent.

![IVe search page](.gitbook/assets/01-search.png)

## Quick start (Docker)

**You need:** Git, and Docker with Compose v2 (Docker Desktop, or Colima on macOS).

### 1. Fork and clone

To contribute, click **Fork** at the top of this page, then clone your fork:

```bash
git clone https://github.com/<your-username>/IVe.git
cd IVe
git remote add upstream https://github.com/chorus-ai/IVe.git
```

To just run IVe, clone this repository directly:

```bash
git clone https://github.com/chorus-ai/IVe.git
cd IVe
```

### 2. Configure `.env`

```bash
cp .env.example .env
openssl rand -hex 32          # paste the output as JWT_SECRET in .env
```

Only `JWT_SECRET` is required; everything else has a working default.

| Variable | Default | Set it when |
|---|---|---|
| `JWT_SECRET` | *(empty)* | **Always.** Signs login tokens. |
| `WEB_PORT` | `8080` | Port 8080 is taken. |
| `APP_HOST` | `https://ive.example.org` | Deploying on a server: its public URL. |
| `APP_DB_*`, `OMOP_DB_*` | SQLite files in `server/data/` | Using Postgres (see the commented block in `.env.example`). |
| `ANTHROPIC_API_KEY` | *(empty: agent off)* | Enabling the Agent page. |
| `REDIS_HOST`, `REDIS_PORT` | `host.docker.internal:6379` | Optional query cache; IVe works without it. |
| `ORTHANC_URL` | `http://host.docker.internal:8042` | Enabling the imaging pages (DICOM). |
| `GITHUB_CLIENT_*`, `AZURE_*` | *(empty)* | Enabling GitHub or Azure sign-in. |

Each variable is explained in [`.env.example`](.env.example).

### 3. Run

```bash
mkdir -p server/data          # create it yourself; see note below
docker compose up -d --build
```

Create `server/data` before the first run. If Docker creates it, it is owned by root and the server cannot write its database (`SQLITE_CANTOPEN` in the log). On Linux, if your user id is not 1000, also run `sudo chown 1000 server/data`.

### 4. Seed the first admin

A new database has no users. Create an admin:

```bash
docker compose exec -e IVE_ADMIN_PASSWORD='choose-a-password' api \
  node /srv/seed.js --username admin --email admin@example.org
```

Safe to re-run: it keeps existing data, re-grants admin, and changes the password only when you pass one.

### 5. Load sample data

IVe ships no data. To try it, load a public synthetic OMOP dataset (OHDSI Eunomia GiBleed: 2,694 synthetic patients and six sample cohorts):

```bash
docker compose exec api python3 /srv/load-sample-data.py
docker compose restart api
```

Skip this step if you are using your own data (below).

### 6. Open

Go to <http://localhost:8080> and sign in as `admin`.

## Your own data

Put your files in `server/data/` **before** `docker compose up`:

| File | Contents |
|---|---|
| `omop.sqlite3` | Your OMOP CDM 5.4 database (or point `OMOP_DB_*` at Postgres) |
| `waveforms/` | WFDB waveform records (optional) |
| `app.sqlite3` | Users, layouts and the concept search index; created automatically |

Search needs a concept index built from your data. See [docker/README.md](docker/README.md#your-own-omop-data) for the tables IVe reads and how to build the index.

Never commit real patient data. `server/data/` is gitignored.

## Everyday commands

```bash
docker compose logs -f api       # server log
docker compose up -d             # apply .env changes
docker compose up -d --build     # after pulling new code
docker compose down              # stop (data in server/data is kept)
git pull upstream main           # update your fork from this repository
```

## Local development (without Docker)

For changing the code. Needs Node 20+, and Python 3 for waveforms.

```bash
# terminal 1: server on :8080
cd server
cp .env.example .env     # then edit it as shown below
npm install
npm start

# terminal 2: client on :5173 (proxies /api to :8080)
cd client
npm install
npm run dev
```

Minimum `server/.env` for local development, reusing the Docker database files:

```bash
JWT_SECRET=<output of openssl rand -hex 32>
FEATURES=ive,omop,vocab,dicom,waveform
APP_DB_DIALECT=sqlite
APP_DB_STORAGE=data/app.sqlite3
OMOP_DB_DIALECT=sqlite
OMOP_DB_STORAGE=data/omop.sqlite3
BUCKET_PATH=data
```

The seed script runs in the Docker image, so seed the admin with Docker once (step 4); the local server then uses the same `server/data/app.sqlite3`. Don't run both servers on the same files at the same time.

## Documentation

- **Pages:** [Search](docs/search.md) · [Cohort](docs/cohort.md) · [Workspace](docs/workspace.md) · [Endpoints](docs/endpoints.md) · [Agent](docs/agent.md) · [Clinical Tables](docs/clinical-tables.md) · [Waveform](docs/waveform.md) · [DICOM](docs/dicom.md) · [Person](docs/person.md) · [Visit](docs/visit.md)
- **Developers:** [Widgets](docs/widgets.md) · [Layouts](docs/layouts.md)
- **Deployment:** [Docker details](docker/README.md) (Postgres, HTTPS, Redis, Orthanc, backups)

## Contributing

Pull requests go to `main`. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)

## Contact

- Email: dbold@emory.edu
- Website: https://nursingdatascience.emory.edu
