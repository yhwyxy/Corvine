# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS dependencies

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

FROM dependencies AS build

ARG CORVINE_SITE_URL=http://localhost:8080
ARG CORVINE_MAX_REQUEST_BODY_BYTES=12582912
ENV CORVINE_SITE_URL=$CORVINE_SITE_URL
ENV CORVINE_MAX_REQUEST_BODY_BYTES=$CORVINE_MAX_REQUEST_BODY_BYTES

COPY . .
RUN npm run build

FROM dependencies AS production-dependencies

RUN npm prune --omit=dev

FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4321

WORKDIR /app

RUN mkdir -p /app/.data && chown node:node /app/.data

COPY --chown=node:node package.json package-lock.json ./
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node scripts ./scripts
COPY --chown=node:node src ./src

USER node

EXPOSE 4321

CMD ["npm", "start"]
