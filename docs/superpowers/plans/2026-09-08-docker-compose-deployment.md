# Docker Compose Deployment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a production-oriented Docker image and one Compose topology for local and single-host production operation.

**Architecture:** Caddy is the only public service. The Astro Web process and background worker reuse one non-root Node 22 image and one persistent application-data volume; Caddy uses separate certificate volumes.

**Tech Stack:** Docker, Docker Compose v2.20+, Node.js 22, Astro Node adapter, Caddy 2, libSQL/SQLite.

## Global Constraints

- Preserve the existing systemd deployment path and application APIs.
- Never pass credentials as image build arguments.
- Keep `CORVINE_SITE_URL` and `CORVINE_MAX_REQUEST_BODY_BYTES` identical at build and runtime.
- Treat local SQLite and media storage as single-host, single-Web-instance storage.

---

### Task 1: Deployment Contract Tests

**Files:**
- Create: `src/lib/operations/docker-deployment.test.ts`

- [ ] Add assertions for the multi-stage non-root image, three Compose services, health gating, named volumes, proxy limits, environment defaults, and operator documentation.
- [ ] Run `node --test src/lib/operations/docker-deployment.test.ts` and confirm failure because the deployment artifacts do not exist.

### Task 2: Image And Compose Runtime

**Files:**
- Create: `Dockerfile`
- Create: `.dockerignore`
- Create: `compose.yaml`
- Create: `deploy/docker/Caddyfile`
- Create: `deploy/docker/corvine.env.example`
- Modify: `.gitignore`

- [ ] Build the Node 22 production image with separate dependency, build, prune, and runtime stages.
- [ ] Add Web, worker, and Caddy services with non-root/read-only application containers, health dependencies, graceful stops, and persistent volumes.
- [ ] Map all supported runtime integrations without placing secrets in the image.
- [ ] Run the focused test and both default and production-example `docker compose config --quiet` checks.

### Task 3: Operator Documentation

**Files:**
- Modify: `docs/deployment.md`
- Modify: `docs/operations.md`
- Create: `docs/superpowers/specs/2026-09-08-docker-compose-deployment-design.md`

- [ ] Document local start, production setup, bootstrap cleanup, health checks, logs, upgrades, shutdown, backup, and destructive volume removal.
- [ ] Document the single-host storage boundary and the Turso/S3/shared-backend migration path.

### Task 4: Runtime Acceptance

- [ ] Run `docker compose build` and confirm Astro, Sharp, and libSQL production dependencies build successfully.
- [ ] Start the stack and verify `/health/live`, `/health/ready`, Web UID, worker state, and service logs.
- [ ] Recreate the containers without deleting volumes and verify a volume sentinel survives.
- [ ] Stop the test stack and remove only its test volumes.
- [ ] Run `npm test`, `npm run check`, `npm run build`, `npm run performance:budget`, both Compose config checks, and `git diff --check`.
