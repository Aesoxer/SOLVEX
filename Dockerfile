# SOLVEX: one image with the API, the web app and Tesseract (Russian + English) for photo recognition.
#
#   docker build -t solvex .
#   docker run -d --name solvex -p 3000:3000 -v solvex-data:/app/storage --env-file .env solvex
#
# Put it behind an HTTPS reverse proxy (Caddy, nginx, Render, Fly.io, Railway ...): an iPhone installs a site on the
# Home Screen only over https. Set TRUST_PROXY=1 (one proxy in front), COOKIE_SECURE=true and, optionally, PUBLIC_URL=https://your.domain in .env.

# ── 1. build the web app and the server bundle ──────────────────────────────
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json* ./
# no lock file is shipped (it could not be generated offline): `npm install` creates one, commit it afterwards
RUN npm install --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
COPY public ./public
COPY data/textbooks.json data/covers.json data/numbering.json ./data/
COPY data/theory ./data/theory
RUN node scripts/build.ts

# ── 2. runtime ──────────────────────────────────────────────────────────────
FROM node:22-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 \
    DATABASE_PATH=/app/storage/solvex.sqlite COVER_CACHE_DIR=/app/storage/cache/covers
RUN apt-get update \
 && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-rus tesseract-ocr-eng ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY --from=build /app/data/textbooks.json /app/data/covers.json /app/data/numbering.json ./data/
COPY --from=build /app/data/theory ./data/theory
COPY package.json ./
# The database and the cover cache live in /app/storage: mount a volume there. (Not /app/data: that folder holds the
# catalog that ships with the image, and a volume would freeze an old copy of it.)
RUN mkdir -p /app/storage && chown -R node:node /app/storage
USER node
VOLUME ["/app/storage"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--disable-warning=ExperimentalWarning", "dist/server/index.js"]
