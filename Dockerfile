# AeroVerify online demo: one container with the C++20 kernel, the Python agent, the MCP server and the web app.
# Hugging Face Spaces (Docker SDK), Render, Railway and Fly.io all run it as is. Port: $PORT (7860 by default).
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends g++ python3 \
 && rm -rf /var/lib/apt/lists/*

# Hugging Face Spaces runs the container as user 1000 (the node image's "node" user)
WORKDIR /app

COPY --chown=1000:1000 package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY --chown=1000:1000 . .
RUN node scripts/build-core.mjs --force && npm run build && chown -R 1000:1000 /app

USER 1000
ENV NODE_ENV=production \
    PORT=7860 \
    AEROVERIFY_HOST=0.0.0.0 \
    AEROVERIFY_PUBLIC_DEMO=1 \
    AEROVERIFY_PYTHON=python3 \
    AEROVERIFY_MAX_CONCURRENT_JOBS=2
EXPOSE 7860
# node --import tsx: one process (~90 MB RSS) instead of npx + tsx wrappers
CMD ["node", "--import", "tsx", "server.ts", "--production"]
