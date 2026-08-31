# Production Hardening Important Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the checked-in Astro Node, Caddy, and systemd deployment path safe and functional for a personal server behind HTTPS.

**Architecture:** Keep the Astro Node standalone adapter and add two defensive boundaries: Caddy rejects oversized requests and emits HTTPS-only headers, while Astro validates the configured public origin and enforces its own request-body ceiling. Media persistence becomes compensating/atomic, readiness probes actual storage, client address resolution is centralized, and the public origin is compiled once so canonical pages and runtime feeds cannot diverge.

**Tech Stack:** Astro 7, Node.js 22, TypeScript, libSQL/Drizzle, Sharp, Caddy, systemd, Node test runner.

## Global Constraints

- No automatic or off-site backups.
- Keep the Astro Node adapter; do not migrate to Vercel or Cloudflare in this change.
- Node listens only on loopback in the documented deployment.
- Forwarded headers are trusted only when `CORVINE_TRUST_PROXY=true` and the Node port is unreachable from the public network.
- Default file upload limit remains 10 MiB; the request-body ceiling is 12 MiB to allow multipart overhead.
- Health responses remain public, cache-free, and free of paths, credentials, provider errors, and other secrets.
- Every behavior change starts with a failing test and ends with focused plus full verification.

---

### Task 1: Make HTTPS proxy origin handling functional and explicit

**Files:**
- Create: `src/lib/config/site-origin.mjs`
- Create: `src/lib/config/site-origin.test.ts`
- Modify: `astro.config.mjs`
- Modify: `deploy/caddy/Caddyfile.example`
- Modify: `deploy/systemd/corvine.env.example`
- Modify: `docs/deployment.md`
- Test: `src/lib/auth/request-guard.test.ts`

**Interfaces:**
- Produces: `resolveSiteOrigin(env): URL`, which accepts only absolute `http:` or `https:` origins without credentials, query, or hash.
- Produces: `createAllowedDomain(origin): { protocol: string; hostname: string; port?: string }` for Astro `security.allowedDomains`.
- Consumes: `CORVINE_SITE_URL` during build and `CORVINE_TRUST_PROXY` during runtime.

- [ ] **Step 1: Add failing origin/config tests**

  Test that `https://example.test/` normalizes to `https://example.test`, invalid protocols/credentials are rejected, and the allowed-domain pattern contains `protocol: 'https'` and `hostname: 'example.test'`. Add a request-guard regression proving a request reconstructed as `https://example.test/api/admin/login` accepts `Origin: https://example.test`.

- [ ] **Step 2: Run the focused tests and confirm RED**

  Run: `node --test src/lib/config/site-origin.test.ts src/lib/auth/request-guard.test.ts`

  Expected: failure because `site-origin.mjs` and its exports do not exist.

- [ ] **Step 3: Implement validated origin and Astro proxy configuration**

  Implement `resolveSiteOrigin` and `createAllowedDomain`. In `astro.config.mjs`, resolve the public origin once, set `site` to its normalized origin, and set:

  ```js
  security: {
    allowedDomains: [createAllowedDomain(siteOrigin)],
  }
  ```

  Keep forwarded headers effective only at the infrastructure boundary: document that `CORVINE_TRUST_PROXY=true` is valid only when Caddy is the sole caller of Node.

- [ ] **Step 4: Add proxy-layer HSTS and preserve forwarded host/protocol**

  Add to the Caddy site block:

  ```caddyfile
  header Strict-Transport-Security "max-age=31536000; includeSubDomains"
  reverse_proxy 127.0.0.1:4321 {
      header_up X-Forwarded-Host {host}
      header_up X-Forwarded-Proto {scheme}
  }
  ```

  Add `CORVINE_TRUST_PROXY=true` to the example environment with the trust-boundary warning.

- [ ] **Step 5: Build and run a real proxy-origin smoke test**

  Build with `CORVINE_SITE_URL=https://corvine.example.com`, start on loopback, then POST to `/api/admin/login` with HTTPS `Origin`, `X-Forwarded-Host`, and `X-Forwarded-Proto` headers. Expected: response is not the cross-site 403, and response headers contain HSTS either from the application request reconstruction or Caddy in the complete deployment.

- [ ] **Step 6: Run focused tests and commit**

  Run: `node --test src/lib/config/site-origin.test.ts src/lib/auth/request-guard.test.ts src/lib/security/security-headers.test.ts`

  Commit: `fix: trust validated https proxy origin`

---

### Task 2: Enforce request size before multipart parsing

**Files:**
- Modify: `src/lib/config/site-origin.mjs`
- Modify: `src/lib/config/site-origin.test.ts`
- Modify: `astro.config.mjs`
- Modify: `deploy/caddy/Caddyfile.example`
- Modify: `deploy/systemd/corvine.env.example`
- Modify: `docs/deployment.md`
- Test: `src/lib/media/media-api.test.ts`

**Interfaces:**
- Produces: `resolveRequestBodyLimit(env): number`, defaulting to `12 * 1024 * 1024` and rejecting invalid build-time values.
- Consumes: `CORVINE_MAX_REQUEST_BODY_BYTES` at build time and `CORVINE_MAX_UPLOAD_BYTES` at runtime.

- [ ] **Step 1: Add failing adapter-limit tests**

  Test default 12 MiB, a valid positive integer override, and rejection of zero, negative, partial numeric, and unsafe integer values. Add an API test confirming a file above `CORVINE_MAX_UPLOAD_BYTES` returns 413 and creates no media row.

- [ ] **Step 2: Run focused tests and confirm RED**

  Run: `node --test src/lib/config/site-origin.test.ts src/lib/media/media-api.test.ts`

- [ ] **Step 3: Configure the Node adapter and Caddy limits**

  Pass `bodySizeLimit: resolveRequestBodyLimit(process.env)` to `node({ mode: 'standalone' })`. Add `request_body { max_size 12MB }` to the Caddy example. Document that build-time request ceiling must exceed the runtime file limit enough for multipart overhead.

- [ ] **Step 4: Verify real rejection occurs before route parsing**

  Start the production build with a small test body limit and send a larger multipart request. Expected: request is rejected by the adapter/proxy boundary, memory does not scale with the submitted body, and no database/media object is created.

- [ ] **Step 5: Run focused tests and commit**

  Run: `node --test src/lib/config/site-origin.test.ts src/lib/media/media-api.test.ts`

  Commit: `fix: bound multipart requests before parsing`

---

### Task 3: Roll back failed media creation completely

**Files:**
- Modify: `src/lib/media/media-service.ts`
- Modify: `src/lib/media/media-service.test.ts`

**Interfaces:**
- Consumes: `MediaStorage.deleteObject?(key): Promise<void>`.
- Produces: `createSourceAsset` with all-or-nothing observable behavior: success returns the full asset and variants; failure leaves no new rows or objects.

- [ ] **Step 1: Add failing rollback tests**

  Add a storage fake that records objects and a processor that succeeds for the first variant then throws for the second. Assert the promise rejects, `media_assets` and `media_variants` contain no row for the attempted asset, and the storage fake contains neither source nor variant objects. Add a second test for database insertion failure after object write.

- [ ] **Step 2: Run the focused tests and confirm RED**

  Run: `node --test src/lib/media/media-service.test.ts`

- [ ] **Step 3: Implement compensating cleanup**

  Track every object key written during `createSourceAsset`. Wrap source insertion and variant creation in `try/catch`; on failure delete variant rows, the asset row, and every tracked object in reverse order. Cleanup is best-effort but preserves the original error; collect cleanup failures only for server logging without returning paths or credentials to the client.

- [ ] **Step 4: Verify success and failure paths**

  Run: `node --test src/lib/media/media-service.test.ts src/lib/media/media-api.test.ts`

  Expected: existing success/deduplication behavior passes and both failure tests leave storage/database empty.

- [ ] **Step 5: Commit**

  Commit: `fix: roll back failed media uploads`

---

### Task 4: Probe the actual media backend in readiness

**Files:**
- Modify: `src/lib/media/storage.ts`
- Modify: `src/lib/media/local-storage.ts`
- Modify: `src/lib/media/local-storage.test.ts`
- Modify: `src/lib/media/s3-storage.ts`
- Modify: `src/lib/media/s3-storage.test.ts`
- Modify: `src/lib/health/health.ts`
- Modify: `src/lib/health/health.test.ts`

**Interfaces:**
- Adds: `MediaStorage.checkHealth(): Promise<void>`.
- Local behavior: create the configured root if needed and verify read/write access without exposing the path.
- S3 behavior: send a signed, bounded `HEAD` request to the configured bucket endpoint and require a successful response.
- Changes: `ReadinessDependencies.media` from `() => boolean` to `() => Promise<void>`.

- [ ] **Step 1: Add failing local/S3/readiness tests**

  Test a healthy local root, a local path that cannot be used as a directory, successful and failed S3 HEAD responses, and readiness returning 503 when `media()` rejects. Assert response text excludes the thrown error and configured endpoint/path.

- [ ] **Step 2: Run focused tests and confirm RED**

  Run: `node --test src/lib/media/local-storage.test.ts src/lib/media/s3-storage.test.ts src/lib/health/health.test.ts`

- [ ] **Step 3: Implement storage health checks with timeout**

  Add `checkHealth` to both adapters. Bound S3 checks with `AbortSignal.timeout`, default 3 seconds, and keep error details internal. Update runtime readiness to call `getMediaStorage().checkHealth()` after runtime configuration validation.

- [ ] **Step 4: Run focused tests and production health smoke test**

  Expected: local valid storage returns ready; invalid local storage and failing S3 return 503 with only `{ status, checks }`.

- [ ] **Step 5: Commit**

  Commit: `fix: verify media backend readiness`

---

### Task 5: Centralize trusted client-address resolution

**Files:**
- Create: `src/lib/security/client-address.ts`
- Create: `src/lib/security/client-address.test.ts`
- Modify: `src/lib/security/rate-limit.ts`
- Modify: `src/lib/security/rate-limit.test.ts`
- Modify: `src/lib/audit/audit-log.ts`
- Modify: `src/lib/audit/audit-log.test.ts`
- Modify: admin API routes that call `getAuditRequestContext` or construct rate-limit keys

**Interfaces:**
- Produces: `resolveClientAddress(request, directAddress, env): string | undefined`.
- Behavior: when proxy trust is false, return only `directAddress`; when true, prefer the first X-Forwarded-For value, then CF-Connecting-IP, X-Real-IP, then `directAddress`.
- Changes: `getAuditRequestContext(request, directAddress?, env?)` and rate-limit key helpers accept the Astro context `clientAddress` fallback.

- [ ] **Step 1: Add failing spoofing and fallback tests**

  Cover an untrusted spoofed X-Forwarded-For header, two distinct direct addresses, trusted proxy precedence, missing headers, and audit context using the same resolver as rate limiting.

- [ ] **Step 2: Run focused tests and confirm RED**

  Run: `node --test src/lib/security/client-address.test.ts src/lib/security/rate-limit.test.ts src/lib/audit/audit-log.test.ts`

- [ ] **Step 3: Implement the shared resolver and update consumers**

  Remove the duplicate private address readers. Destructure `clientAddress` from Astro API contexts and pass it into login/bootstrap rate limiting and all audit-context calls. Do not accept a forwarded address when proxy trust is disabled.

- [ ] **Step 4: Run focused and route-level tests**

  Run: `node --test src/lib/security/client-address.test.ts src/lib/security/rate-limit.test.ts src/lib/audit/audit-log.test.ts src/lib/auth/admin-auth-api.test.ts`

- [ ] **Step 5: Commit**

  Commit: `fix: unify trusted client address handling`

---

### Task 6: Compile one public origin and document reproducible builds

**Files:**
- Modify: `astro.config.mjs`
- Modify: `src/lib/content/feed.ts`
- Modify: `src/lib/content/feed-api.test.ts`
- Modify: `docs/deployment.md`
- Modify: `deploy/systemd/corvine.env.example`

**Interfaces:**
- Produces: a build-defined `__CORVINE_SITE_URL__` constant used by server-rendered RSS/sitemap code.
- Constraint: changing `CORVINE_SITE_URL` requires rebuilding; runtime must use the same environment file used for the build.

- [ ] **Step 1: Add a failing non-default-origin build/runtime test**

  Build with `CORVINE_SITE_URL=https://example.test`, start the generated server without relying on a different runtime origin, and assert canonical page, RSS, and sitemap URLs all use `https://example.test`.

- [ ] **Step 2: Run the focused test and confirm RED**

  Expected: current runtime feed origin can diverge from the compiled `Astro.site` origin.

- [ ] **Step 3: Define and consume a single compiled origin**

  In Astro/Vite config define `__CORVINE_SITE_URL__` from the validated build origin. Declare its TypeScript type and update `getSiteUrl()` to return that compiled value rather than reading mutable runtime environment state.

- [ ] **Step 4: Document the exact build procedure**

  Document loading `/etc/corvine/corvine.env` before `npm run build`, rebuilding after domain/request-limit changes, then restarting both services. Explain that the systemd environment file alone cannot retroactively change URLs in an existing build.

- [ ] **Step 5: Run focused tests and commit**

  Run: `node --test src/lib/content/feed-api.test.ts src/lib/config/site-origin.test.ts`

  Commit: `fix: compile one canonical site origin`

---

### Task 7: Final production-path verification

**Files:**
- Modify only if a verification defect is found.

- [ ] **Step 1: Run the complete automated suite**

  Run: `npm test`

  Expected: all tests pass with zero failures.

- [ ] **Step 2: Run type and compatibility checks**

  Run: `npm run check`

  Run: `npm run check:cloudflare-compat`

  Expected: zero type errors and compatibility scan passes.

- [ ] **Step 3: Build with the deployment origin**

  Run with `CORVINE_SITE_URL=https://corvine.example.com` and the documented request limits: `npm run build`.

  Expected: standalone server build succeeds.

- [ ] **Step 4: Run production smoke tests**

  Start on an unused loopback port with a temporary local database/media root. Verify:

  - `/health/live` returns 200 and `Cache-Control: no-store`.
  - `/health/ready` returns 200 with database/media true.
  - HTTPS-origin login through Caddy-style forwarded headers is not rejected as cross-site.
  - HSTS is present on the HTTPS proxy path.
  - An oversized multipart request is rejected before route persistence.
  - A forced image-processing failure leaves no media rows or objects.

- [ ] **Step 5: Inspect repository state**

  Run: `git diff --check`

  Run: `git status --short`

  Expected: no whitespace errors and no unintended/uncommitted files.

- [ ] **Step 6: Request final code review**

  Review the complete fix range for security regressions and plan coverage. Resolve every Critical or Important finding, repeat verification, then report whether local production deployment is ready.
