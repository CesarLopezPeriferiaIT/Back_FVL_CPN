# Multi-stage production container for Back_FVL_CPN (non-root USER node)
FROM node:24-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig*.json ./
COPY src ./src
RUN npm run build

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/src/infrastructure/rules/reglas_cpn.seed.json ./dist/infrastructure/rules/reglas_cpn.seed.json
# Llaves OpenPGP del servidor (rutas ./pgp-keypair/*.asc del .env). Las variables
# PGP_*_KEY_ARMORED, si se definen, tienen prioridad sobre estos archivos.
COPY --chown=node:node pgp-keypair ./pgp-keypair

USER node
EXPOSE 3002

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3002/health || exit 1

CMD ["node", "dist/index.js"]
