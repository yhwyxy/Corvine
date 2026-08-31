# Production Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Prepare Corvine for a manually operated personal-server deployment while keeping manual backup/restore and the Node adapter.

**Architecture:** Keep the existing Astro Node standalone runtime. Add narrow runtime modules for test database isolation, health checks, seed policy, upload limits, security headers, and session lifecycle; add systemd/reverse-proxy artifacts and environment-driven site URL.

**Tech Stack:** Astro 7, Node 22, TypeScript, libSQL/Drizzle, systemd, Caddy.

## Global Constraints

- No automatic or off-site backups.
- No Vercel/Cloudflare adapter migration in this phase.
- Preserve existing manual JSON/Markdown/media restore workflow.
- Production must not silently seed example content.

---

### Task 1: Stabilize test/runtime database boundaries

**Files:**
- Modify: `src/lib/db/runtime.ts`
- Test: `src/lib/db/runtime.test.ts`

- [ ] Add a failing test proving separate explicitly supplied test database contexts do not authenticate against a stale singleton.
- [ ] Run the focused test and observe the stale-database failure.
- [ ] Implement an injectable runtime database context/reset hook used by route tests, while preserving one production database per process.
- [ ] Run focused tests, then the complete suite and confirm all 292 tests pass.

### Task 2: Production start and supervision artifacts

**Files:**
- Modify: `package.json`
- Create: `deploy/systemd/corvine.service`
- Create: `deploy/caddy/Caddyfile.example`
- Modify: `docs/deployment.md`

- [ ] Add a failing package-script/config assertion for `npm start` and documented service paths.
- [ ] Add `start: node ./dist/server/entry.mjs`, systemd environment file guidance, restart policy, and Caddy proxy example.
- [ ] Verify `npm run build` followed by `npm start` can listen on a configured loopback port.

### Task 3: Health endpoints

**Files:**
- Create: `src/pages/health/live.ts`
- Create: `src/pages/health/ready.ts`
- Create: `src/lib/health/health.ts`
- Test: `src/lib/health/health.test.ts`

- [ ] Add failing tests for liveness 200 and readiness database/media failure responses without secrets.
- [ ] Implement health classification and Astro routes with no admin session requirement.
- [ ] Verify headers, status codes, and production smoke behavior.

### Task 4: Production seed policy

**Files:**
- Modify: `src/lib/db/runtime.ts`
- Modify: `src/lib/config/runtime.ts`
- Test: `src/lib/db/runtime.test.ts`, `src/lib/config/runtime.test.ts`

- [ ] Add a failing test showing an empty production database must remain empty unless explicitly seeded.
- [ ] Gate seed insertion on local mode or an explicit opt-in variable.
- [ ] Verify local/test seed behavior and production no-seed behavior.

### Task 5: Upload and image limits

**Files:**
- Modify: `src/lib/config/runtime.ts`
- Modify: `src/pages/api/admin/media/index.ts`
- Modify: `src/lib/media/image-variants.ts`
- Test: `src/lib/media/media-api.test.ts`, `src/lib/media/image-variants.test.ts`

- [ ] Add failing tests for byte-size, pixel-size, and timeout rejection.
- [ ] Implement bounded request parsing and abort-aware image processing using environment-configured limits.
- [ ] Verify accepted files remain unchanged and rejected files create no metadata/object.

### Task 6: Proxy trust and security headers

**Files:**
- Modify: `src/lib/security/rate-limit.ts`
- Create: `src/middleware.ts`
- Test: `src/lib/security/rate-limit.test.ts`, `src/lib/security/security-headers.test.ts`
- Modify: `docs/deployment.md`

- [ ] Add failing tests for spoofed forwarded addresses and required security headers.
- [ ] Trust forwarded client IP only when proxy mode is explicitly enabled; add standard HTTPS/security headers.
- [ ] Verify direct access uses the socket address fallback and proxy deployments document the trust boundary.

### Task 7: Session lifecycle

**Files:**
- Modify: `src/lib/auth/admin-auth.ts`
- Modify: `src/pages/api/admin/session.ts`
- Create: `src/pages/api/admin/logout.ts`
- Test: `src/lib/auth/admin-auth.test.ts`, `src/lib/auth/admin-auth-api.test.ts`

- [ ] Add failing tests for logout revocation, session cleanup, and invalidated tokens.
- [ ] Implement revoke-current/revoke-all and bounded expired-session deletion.
- [ ] Verify cookie clearing and active-session preservation.

### Task 8: Environment-driven site URL

**Files:**
- Modify: `astro.config.mjs`
- Modify: `src/layouts/SiteLayout.astro`
- Modify: `src/pages/blog/[slug].astro`
- Modify: `src/pages/dynamics/[slug].astro`
- Modify: `src/pages/kb/p/[slug].astro`
- Modify: `src/lib/content/feed.ts`
- Test: `src/lib/config/runtime-config.test.ts`, `src/lib/content/feed-api.test.ts`
- Modify: `docs/deployment.md`

- [ ] Add failing tests for a configured origin and safe local fallback.
- [ ] Read `CORVINE_SITE_URL` consistently for Astro site, canonical URLs, feeds, and sitemap.
- [ ] Verify build output and generated URLs under a non-default origin.

### Final verification

- [ ] Run `npm test`.
- [ ] Run `npm run check`.
- [ ] Run `npm run build`.
- [ ] Run `npm run check:cloudflare-compat`.
- [ ] Review `git diff --check` and working-tree status before each commit.
