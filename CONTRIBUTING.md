# Contributing to IVe

Thanks for your interest in IVe. Bug reports, fixes, documentation and new widgets are all welcome.

## How this repository is maintained

IVe's code is maintained in an internal repository and published here by a sync, together with other CHoRUS apps. In practice:

- **Open pull requests against `main`** in this repository. There is no `develop` branch to target.
- When a maintainer accepts your pull request, they also apply the change upstream, so it survives the next sync. A later sync may re-apply your change in a slightly different form; your authorship is kept in the merged pull request.
- Changes outside IVe's own code (for example shared client or server infrastructure) may take longer, because they affect other apps too.

## Before you start

- For anything larger than a small fix, **open an issue first** describing the problem or idea, so we can agree on the approach before you write code.
- Look for issues labelled `good first issue` if you want somewhere to start.

## Development setup

### With Docker (closest to a deployment)

```bash
cp .env.example .env            # set JWT_SECRET: openssl rand -hex 32
mkdir -p server/data
docker compose up -d --build
```

Then create the first admin and open <http://localhost:8080>. See [docker/README.md](docker/README.md) for details, including Redis and Orthanc.

### Without Docker (for client and server development)

Requires Node 20+, and Python 3 for waveform decoding.

```bash
# server (Express on port 8080)
cd server
cp .env.example .env
npm install
npm start

# client (Vite on port 5173, proxies /api to 8080)
cd client
npm install
npm run dev
```

## Where code goes

| Area | Location |
|---|---|
| IVe pages, widgets and state | `client/src/apps/ive/` |
| Widgets | `client/src/apps/ive/components/widgets/<name>/` (`definition.ts` + `index.tsx`, registered in `registry.tsx`) |
| IVe server endpoints (agent, settings) | `server/features/ive/` |
| OMOP data access | `server/features/omop/`; vocabulary lookup in `server/features/vocab/` |
| Imaging and waveforms | `server/features/dicom/`, `server/features/waveform/` |
| Docker files | `Dockerfile`, `docker-compose.yml`, `docker/` |

Server features follow one layout: `routes/` → `handlers/` (HTTP only) → `services/` (logic), with models in `models/` and the API described in the feature's `swagger.json`. Routes and models are loaded by file location, so follow the existing names.

On the client, call the backend from the app's `api/` modules, not directly from components, and use the existing Redux store and `useApiQuery` hooks instead of adding new data libraries. IVe styles with Tailwind; follow the components in `components/ui/`.

## Pull request checklist

- [ ] One topic per pull request; unrelated refactors go in their own.
- [ ] `npm run build` and `npm run lint` pass in `client/`.
- [ ] The server starts and your endpoints work (`npm start` in `server/`, or `docker compose up`).
- [ ] New or changed endpoints are documented in the feature's `swagger.json`.
- [ ] Screenshots for visible UI changes.
- [ ] The description says what changed, why, and how you tested it.

## Data and privacy

IVe works with clinical data. **Never commit or attach real patient data**, including in issues, screenshots, logs, fixtures and test databases.

- Use synthetic data (for example Synthea in OMOP form, or `docker/dicom-fixtures.py` for imaging) or the public demo data.
- Never commit secrets: `.env` files, API keys, tokens or database credentials.
- Screenshots must show synthetic data only.

## Reporting bugs

Open an issue with:

- what you did, what you expected, and what happened;
- browser, OS, and whether you run IVe with Docker or locally;
- relevant log output from `docker compose logs api` or the browser console, with any sensitive values removed.

## Security issues

**Do not open a public issue for a vulnerability.** Report it privately via the repository's **Security → Report a vulnerability** page (GitHub private vulnerability reporting). We will acknowledge the report and coordinate a fix and disclosure with you.

## License

IVe is released under the [MIT License](LICENSE). By contributing, you agree that your contributions are licensed under the same terms.
