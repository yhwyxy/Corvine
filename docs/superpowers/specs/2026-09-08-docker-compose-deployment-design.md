# Docker Compose Deployment Design

## Goal

Add one Docker Compose topology that supports local evaluation and single-host production deployment without replacing the existing systemd path.

## Architecture

Compose runs three services. Caddy is the only published network entry point, Web runs the Astro Node standalone server, and worker runs the existing durable job daemon. Web and worker use the same image and share a named volume at `/app/.data`; Caddy stores certificates and runtime configuration in separate named volumes.

The image uses Node 22 and a multi-stage build. `CORVINE_SITE_URL` and `CORVINE_MAX_REQUEST_BODY_BYTES` enter only as non-secret build arguments because both affect the compiled Astro output. Runtime credentials remain container environment variables. The final image runs as the `node` user with a read-only root filesystem; only `/app/.data` and `/tmp` are writable.

## Local And Production Modes

The default configuration serves `http://localhost:8080`, stores SQLite at `file:/app/.data/corvine.sqlite`, and stores media below `/app/.data/media`. Production uses the same topology with `deploy/docker/corvine.env`: the public origin and Caddy address become the real domain, and host ports become 80 and 443 so Caddy can obtain certificates automatically.

Local file storage is limited to one host and one Web replica. A deployment that needs horizontal scaling must switch through existing environment variables to Turso, S3/R2, and the shared HTTP state backend.

## Lifecycle And Failure Handling

Web readiness checks both database and media storage through `/health/ready`. Caddy and worker wait for that health check before starting. Services restart unless explicitly stopped and receive a 30-second graceful-stop window. `docker compose down` preserves all named volumes; `docker compose down -v` is documented as destructive.

Admin bootstrap credentials are optional and must be supplied together only for the first bootstrap, then removed before recreating the application services. Domain and request-body changes require an image rebuild so build-time and runtime values remain aligned.

## Verification

Repository tests enforce the image, Compose, proxy, environment-example, persistence, and documentation contracts. Acceptance also requires Compose configuration parsing, a real image build, healthy Web and worker containers, proxy health responses, non-root execution, and data survival across container recreation.
