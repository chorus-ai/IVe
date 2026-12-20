# IVe Docker images
#
# This file builds two images:
#   web  nginx: serves the website and forwards /api and /docs to `api`
#   api  Node server with IVe's features (ive, omop, vocab, dicom, waveform)
#
# Build and run both with:  docker compose up -d --build
#
# Note for maintainers: this file is copied into the IVe repo by
# scripts/sync_downstream.py. Edit the original in docker/ive/.


# ---- Step 1: build the website ---------------------------------------------
FROM node:20-bookworm-slim AS client-build
WORKDIR /src/client

# Install packages. With a package-lock.json, `npm ci` installs the exact
# recorded versions; without one, `npm install` takes the newest allowed.
# --legacy-peer-deps: one package (react-helmet-async) still asks for React 18
# while IVe uses React 19; this tells npm to accept that.
COPY client/package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --legacy-peer-deps --no-audit --no-fund; \
    else npm install --legacy-peer-deps --no-audit --no-fund; fi

COPY client ./

# Settings written into the website when it is built (change them in .env,
# then rebuild). They are visible in the browser, so never put secrets here.
ARG VITE_APP_NAME=IVe
ARG VITE_API_DOC=/docs
ARG VITE_GITHUB_CLIENT_ID=
ENV VITE_APP_NAME=$VITE_APP_NAME \
    VITE_API_DOC=$VITE_API_DOC \
    VITE_GITHUB_CLIENT_ID=$VITE_GITHUB_CLIENT_ID

# Build the website into dist/. (No TypeScript check here: the code base
# has known type errors that do not affect the build.)
RUN npx vite build


# ---- Step 2: web image (nginx) ---------------------------------------------
# nginx serves the website, sends every page URL to index.html so browser
# refreshes work, and forwards /api and /docs to the api container.
FROM nginx:1.27-alpine AS web

# Address of the api container. nginx fills it into the config at start-up.
ENV API_UPSTREAM=http://api:8080
COPY docker/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=client-build /src/client/dist /usr/share/nginx/html
EXPOSE 80


# ---- Step 3: api image (Node server) ---------------------------------------
# Debian "trixie" rather than "bookworm": the SQLite driver needs a newer
# system library (glibc 2.38+) than bookworm has.
FROM node:20-trixie-slim AS api

# Python decodes waveform files for the waveform viewer.
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 python3-venv \
    && rm -rf /var/lib/apt/lists/*

# Only the Python packages the waveform decoders need (see the notes at the
# top of docker/decoder-requirements.txt).
COPY docker/decoder-requirements.txt /tmp/
RUN python3 -m venv /opt/py \
    && /opt/py/bin/pip install --no-cache-dir -r /tmp/decoder-requirements.txt

WORKDIR /srv/server

# Install server packages (production only), same lockfile rule as above.
# --legacy-peer-deps: one package (bullmq) asks for a newer Redis client than
# the server uses; it is optional, so npm is told to accept it.
COPY server/package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev --legacy-peer-deps --no-audit --no-fund; \
    else npm install --omit=dev --legacy-peer-deps --no-audit --no-fund; fi

COPY server ./

# Helper scripts, run with `docker compose exec api ...` (see README.md):
#   seed.js              creates the first admin user
#   load-sample-data.py  loads a synthetic OMOP sample dataset (optional)
COPY docker/seed.js /srv/seed.js
COPY docker/load-sample-data.py /srv/load-sample-data.py

ENV NODE_ENV=production \
    PORT=8080 \
    FEATURES=ive,omop,vocab,dicom,waveform \
    PYTHON_PATH=/opt/py/bin/python3

# Run as the unprivileged `node` user, not root.
USER node
EXPOSE 8080

# Health check: the server counts as up when /api/status answers at all.
# Without a login it answers 401, which is fine; only errors (500+) or no
# answer count as down.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s \
  CMD node -e "require('http').get('http://127.0.0.1:8080/api/status',r=>process.exit(r.statusCode<500?0:1)).on('error',()=>process.exit(1))"

CMD ["node", "server.js"]
