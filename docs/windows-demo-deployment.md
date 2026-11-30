# Local Windows demo deployment

This is a standalone prototype for testing and demonstrations, not a production deployment. Use a fresh checkout with no real student records, CSV imports, production secrets, or physical equipment connected.

## Prerequisites

- Windows 11 with WSL 2 and Docker Desktop running Linux containers (the `desktop-linux` Docker context).
- Git for cloning the repository.
- Docker Compose with support for `up --wait`.
- Local TCP port 8001 available. Node.js, pnpm and PostgreSQL do not need to be installed on Windows.

## Start the demo

From the repository root in PowerShell:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-demo.ps1
```

The execution-policy option applies only to this PowerShell process. Review the script before running it. Do not change the system-wide execution policy.

The script builds the application, starts a separate PostgreSQL container, waits for both services to become healthy, and checks the kiosk over HTTP. The existing Docker startup command applies migrations and seeds the sample data.

Open http://127.0.0.1:8001/ and select a sample student. The demo uses project `mac-local-demo`, its own network and persistent `mac-local-demo_pg_data` volume. The database is not published to the host, and the application binds only to loopback.

Database and session secrets are generated on first use and stored in `%LOCALAPPDATA%\Makerspace\local-demo\demo.env`, outside the checkout and Docker build context. Keep that file private and retain it for subsequent starts. Running the script again reuses the saved configuration and volume. If the credentials are missing but a demo volume exists, setup stops rather than overwriting the database.

## Stop and restart

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-demo.ps1 -Stop
```

The stop command retains the database and generated secrets. Run the start command again to restart or rebuild. The script never removes volumes. Do not use `down -v` unless intentionally discarding the demo database.

## Verification and troubleshooting

- In Docker Desktop, expand the `mac-local-demo` project and verify both containers are healthy.
- Check the scanner page, a synthetic student's eligibility results, and the administrative dashboard using only test information.
- The script verifies the host-facing kiosk and the internal container health checks separately. Once the database-only health check from PR #49 is integrated, `curl.exe -i http://127.0.0.1:8001/healthcheck` should return HTTP 200 with a healthy database.
- If setup fails, inspect the `app` and `postgres` container logs in Docker Desktop. Confirm Docker Desktop is running and port 8001 is not occupied.
- PR #56 supplies the frozen-lockfile Docker build improvements. The automation uses the Dockerfile in the checked-out branch; test the combined changes before client handoff.

## Security boundary

The current prototype seed uses a predefined account and public registration grants staff-level access. This demo is local-only and is not a secure production account-provisioning procedure. Do not publish port 8001 through a reverse proxy, tunnel or port forward. Production deployment requires controlled staff provisioning, replacement of default credentials, explicit authorization checks and a review of existing accounts.

## Validation

Manual Windows 11 deployment on November 28, 2026 verified a clean Docker build of PR #56, database startup and application rendering. A local integration of PRs #49 and #56 also returned HTTP 200 with the database available, HTTP 503 when PostgreSQL was stopped, and HTTP 200 after it restarted. These tests validate the underlying manual procedure, not this new automation script. Verify the script's first run, repeat run and stop/restart behavior on Windows before merging.
