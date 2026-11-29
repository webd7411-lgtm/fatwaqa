# FatwaQA Archiver — production image
# Build (project root se):  docker build -f deploy/Dockerfile -t fatwaqa .
# Ya:                       docker compose -f deploy/docker-compose.yml up -d --build

FROM node:22-bookworm-slim

# qpdf = PDF merge, ca-certificates = HTTPS downloads
RUN apt-get update \
    && apt-get install -y --no-install-recommends qpdf ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY lib ./lib
COPY public ./public
COPY cli.js server.js app.js ./
COPY data/catalog.json ./data/catalog.json

RUN mkdir -p output data/tmp \
    && chown -R node:node /app

USER node

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    OUTPUT_TTL_HOURS=24

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:8080/api/status').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "cli.js", "serve"]
