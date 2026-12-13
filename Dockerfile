# syntax=docker/dockerfile:1
# One image for everything: the API (serving the built web), the worker, the migration initContainer and, in
# docker compose, the local fake feeds. Kubernetes picks the process per Deployment (devops/DEV, ADR-0020).
#
# Build args (passed by devops/azure-pipeline-k8s-dev.yml; optional locally):
#   APP_VERSION  pipeline build number (e.g. 20261213.1-dev), shown by GET /healthz
#   GIT_SHA      commit of the build, for traceability (OCI label)
ARG NODE_IMAGE=node:24-alpine

FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM ${NODE_IMAGE}
ARG APP_VERSION=""
ARG GIT_SHA=""
LABEL org.opencontainers.image.title="opt-news" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${GIT_SHA}"
ENV NODE_ENV=production \
    TZ=America/Sao_Paulo \
    APP_VERSION=${APP_VERSION}
RUN apk add --no-cache tzdata
WORKDIR /app
# Owned by root and only readable by the app: the process never writes to its own code (Kubernetes also mounts the
# root filesystem read-only).
COPY --from=build /app /app
# Numeric UID of the image's `node` user: the kubelet can only check runAsNonRoot against a numeric USER.
USER 1000:1000
EXPOSE 3001
CMD ["node", "apps/api/src/main.ts"]
