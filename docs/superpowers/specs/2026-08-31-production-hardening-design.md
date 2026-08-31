# Production Hardening Design

## Goal

Make Corvine suitable for a manually operated personal-server deployment while preserving the existing manual backup and migration workflow.

## Scope and order

1. Restore the complete test baseline by isolating test database/runtime state without weakening production singleton behavior.
2. Add an explicit production start command and checked-in systemd plus reverse-proxy examples.
3. Add `/health/live` and `/health/ready`; readiness checks the database and configured media backend without exposing secrets.
4. Disable automatic seed data insertion in production; keep it available for local development and explicit test setup.
5. Enforce upload byte limits, image pixel limits, and processing timeouts at the application boundary.
6. Add security response headers and make client-IP handling trust only an explicitly configured proxy mode.
7. Add logout, server-side session revocation, and bounded cleanup of expired sessions.
8. Centralize the public site origin in `CORVINE_SITE_URL` with a safe local default, leaving adapter migration for a later platform-specific change.

## Architecture

The Node adapter remains the local-server runtime. Operational concerns are expressed as small, testable modules: health handlers, runtime policy, upload limits, security headers, and session lifecycle methods. Deployment artifacts are documentation/configuration only and do not introduce Docker or an external backup service.

Database and media paths remain configurable through the existing environment variables. Manual JSON/Markdown/media export and local restore remain the only backup path.

## Acceptance criteria

- `npm test`, `npm run check`, and `npm run build` pass on the implementation branch.
- A fresh local production start can be supervised by systemd and reverse-proxied without exposing the Node port.
- Liveness is independent of credentials; readiness fails closed when the database or required media configuration is unavailable.
- Empty production databases never receive seed content implicitly.
- Oversized uploads and oversized images are rejected before unbounded memory/disk work.
- Security headers and proxy trust behavior are covered by tests.
- Logout invalidates the session immediately and expired sessions can be cleaned without affecting active sessions.
- Public URLs, feeds, sitemap, and canonical links respect `CORVINE_SITE_URL`.

## Explicit non-goals

- No automatic or off-site backups.
- No Cloudflare/Vercel adapter migration in this phase.
- No multi-user RBAC redesign.
