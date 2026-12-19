# syntax=docker/dockerfile:1

# --- Dependencias (todas). better-sqlite3, @node-rs/argon2 y lightningcss traen binarios
# precompilados para linux x64/arm64 con glibc: no hace falta compilador. Con --ignore-scripts npm
# no intenta `node-gyp rebuild` por el binding.gyp de better-sqlite3 (usa su carpeta prebuilds/). ---
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# El secreto `ca` es opcional: solo para construir detrás de un proxy que reemplaza los certificados.
RUN --mount=type=secret,id=ca,required=false \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
    npm ci --ignore-scripts --no-audit --no-fund

# --- Compilación: servidor (tsc) y consola (Vite) en dist/ ---
FROM deps AS build
COPY . .
RUN npm run build

# --- Solo dependencias de ejecución (Tailwind incluido: el CSS del sitio se compila en el servidor) ---
FROM deps AS prod-deps
RUN npm prune --omit=dev --no-audit --no-fund

# --- Imagen final ---
FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    DATA_DIR=/data \
    PORT=3000
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/dist/src ./dist/src
COPY --from=build /app/dist/web ./dist/web
# El código queda de root y de solo lectura para el proceso; lo único escribible es /data.
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/_health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "dist/src/server/index.js"]
