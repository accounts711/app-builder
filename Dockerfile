# Stage 1: build the React app
FROM node:24-alpine AS build
WORKDIR /app/builder
COPY builder/package.json builder/package-lock.json ./
RUN npm ci
COPY builder/ ./
RUN npm run build

# Stage 2: runtime (the server's only dependency is `pg`, used when you connect a Postgres database)
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8787 DATA_DIR=/app/data
COPY server/package.json server/package-lock.json ./server/
RUN cd server && npm ci --omit=dev
COPY server/ ./server/
COPY --from=build /app/builder/dist ./builder/dist
# Saved connections (Settings screen) live here, so keep this folder on a volume.
RUN mkdir -p /app/data && chown node:node /app/data
VOLUME /app/data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:8787/readyz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
USER node
CMD ["node", "server/index.mjs"]
