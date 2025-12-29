# DataHopper — Minimal Deploy Guide

Multi-env deployments (dev / test / prod) via **GitHub Actions → Artifact Registry → Cloud Run**.  
Auth uses **Workload Identity Federation (WIF)** — no JSON keys. Frontend deploy to Firebase Hosting is optional.

---

## 1) GitHub

### Branches
Create: `dev`, `test`, `main`.

### Workflows
Place these in `.github/workflows/` (one per environment):
- `deploy-dev.yml`
- `deploy-test.yml`
- `deploy-prod.yml`

### Repository secret (shared)
- **`GCP_WORKLOAD_IDENTITY_PROVIDER`**  
  Format: `projects/<PROJECT_NUMBER>/locations/global/workloadIdentityPools/<POOL_ID>/providers/<PROVIDER_ID>`

### Environments
Create **dev**, **test**, **prod** (Settings → Environments).

**Per-environment *secrets***  
- `GCP_SERVICE_ACCOUNT` → `gh-deploy-<env>@<PROJECT_ID>.iam.gserviceaccount.com`  
- `CLOUD_RUN_SERVICE` → e.g. `dh-api-<env>`  
- `FIREBASE_TOKEN` *(optional, only if deploying Hosting)*

**Per-environment *variables***  
- `DATABASE_SECRET_NAME` → e.g. `dh-db-url-<env>`  
- `CORS_SECRET_NAME` → e.g. `dh-cors-<env>`  
- `SESSION_SECRET_NAME` → e.g. `dh-session-secret-<env>`  
- `AUTH0_CLIENT_SECRET_NAME` → e.g. `dh-auth0-client-secret-<env>` *(Secret Manager name)*
- `FIREBASE_SITE` *(optional; set to enable frontend deploy)*
- `RUNTIME_SERVICE_ACCOUNT` → e.g. `dh-runtime-<env>@<PROJECT_ID>.iam.gserviceaccount.com`
- `CLOUDSQL_CONNECTION_NAME` → e.g. `dh-sql-<env>`
- `DESKTOP_API_URL` → e.g. `https://dh-api-<env>.run.app` *(required for desktop builds)*
- **Auth0 Configuration:**
  - `AUTH0_DOMAIN` → Your Auth0 domain
  - `AUTH0_CLIENT_ID` → Your Auth0 client ID
- **App Configuration:**
  - `APP_URL` → `https://dh-web-<env>.web.app` *(Firebase Hosting URL)*
  - `SESSION_COOKIE_DOMAIN` → e.g. `.web.app` or your domain
- **Environment-specific:**
  - `RESET_SCHEMA` *(dev only)* → `true` to reset DB on deploy (use with caution)
  - `CLOUD_RUN_SERVICE` → e.g. `dh-api-<env>`

> **Secret Naming Convention:** Use `*_SECRET_NAME` pattern for variables that reference Secret Manager secret names. This distinguishes GitHub environment variables from GCP Secret Manager references.

---

## 2) GCP (fill placeholders)

```bash
# Set project
gcloud config set project <PROJECT_ID>

# Enable required APIs
gcloud services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com iamcredentials.googleapis.com

# Artifact Registry (Docker)
gcloud artifacts repositories create <ARTIFACT_REPO>   --repository-format=docker --location=<REGION> || true
```

### CI Service Accounts (one per env)
```bash
for env in dev test prod; do
  gcloud iam service-accounts create gh-deploy-$env --display-name="GitHub Deploy ($env)" || true
  SA="gh-deploy-$env@<PROJECT_ID>.iam.gserviceaccount.com"
  for role in roles/run.admin roles/artifactregistry.writer roles/iam.serviceAccountUser; do
    gcloud projects add-iam-policy-binding <PROJECT_ID> --member="serviceAccount:$SA" --role="$role"
  done
done
```

### Runtime Service Accounts (one per env)
```bash
for env in dev test prod; do
  gcloud iam service-accounts create dh-runtime-$env --display-name="Runtime ($env)" || true
  SA="dh-runtime-$env@<PROJECT_ID>.iam.gserviceaccount.com"
  gcloud projects add-iam-policy-binding <PROJECT_ID> --member="serviceAccount:$SA" --role="roles/secretmanager.secretAccessor"
done
```

### Workload Identity Federation (pool + provider)
```bash
# Pool
gcloud iam workload-identity-pools create <POOL_ID> --location=global --display-name="GitHub OIDC Pool" || true

# Provider
gcloud iam workload-identity-pools providers create-oidc <PROVIDER_ID>   --workload-identity-pool=<POOL_ID> --location=global   --display-name="GitHub OIDC Provider"   --issuer-uri="https://token.actions.githubusercontent.com"   --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref"   || gcloud iam workload-identity-pools providers update-oidc <PROVIDER_ID>        --workload-identity-pool=<POOL_ID> --location=global        --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref"

# (Optional) restrict to repo/branches
# --attribute-condition="assertion.repository == '<OWNER>/<REPO>' && ( assertion.ref == 'refs/heads/dev' || assertion.ref == 'refs/heads/test' || assertion.ref == 'refs/heads/main' )"

# Copy this output for the GitHub secret GCP_WORKLOAD_IDENTITY_PROVIDER
gcloud iam workload-identity-pools providers describe <PROVIDER_ID>   --workload-identity-pool=<POOL_ID> --location=global --format='value(name)'
```

### Allow GitHub to impersonate each deploy SA
```bash
NUM=$(gcloud projects describe <PROJECT_ID> --format='value(projectNumber)')

gcloud iam service-accounts add-iam-policy-binding gh-deploy-dev@<PROJECT_ID>.iam.gserviceaccount.com   --role=roles/iam.workloadIdentityUser   --member="principalSet://iam.googleapis.com/projects/$NUM/locations/global/workloadIdentityPools/<POOL_ID>/attribute.repository/<OWNER>/<REPO>/attribute.ref/refs/heads/dev"

gcloud iam service-accounts add-iam-policy-binding gh-deploy-test@<PROJECT_ID>.iam.gserviceaccount.com   --role=roles/iam.workloadIdentityUser   --member="principalSet://iam.googleapis.com/projects/$NUM/locations/global/workloadIdentityPools/<POOL_ID>/attribute.repository/<OWNER>/<REPO>/attribute.ref/refs/heads/test"

gcloud iam service-accounts add-iam-policy-binding gh-deploy-prod@<PROJECT_ID>.iam.gserviceaccount.com   --role=roles/iam.workloadIdentityUser   --member="principalSet://iam.googleapis.com/projects/$NUM/locations/global/workloadIdentityPools/<POOL_ID>/attribute.repository/<OWNER>/<REPO>/attribute.ref/refs/heads/main"
```

### Secret Manager (names only)
```bash
for env in dev test prod; do
  gcloud secrets create dh-db-url-$env --replication-policy=automatic || true
  gcloud secrets create dh-cors-$env   --replication-policy=automatic || true
  gcloud secrets create dh-session-secret-$env --replication-policy=automatic || true
  gcloud secrets create dh-auth0-client-secret-$env --replication-policy=automatic || true
  # Add versions with your real values:
  # echo -n "your-secret-value" | gcloud secrets versions add dh-db-url-$env --data-file=-
done

# Also create GH_TOKEN secret for GitHub release access (shared)
gcloud secrets create GH_TOKEN --replication-policy=automatic || true
# echo -n "your-github-token" | gcloud secrets versions add GH_TOKEN --data-file=-
```

> Ensure your **Cloud Run runtime service account** has `roles/secretmanager.secretAccessor` on those secrets.

---

## 3) Environment-Specific Behaviors

All three environments (dev, test, prod) now have **consistent deployment patterns** with the following environment-specific differences:

### Database Migrations

All environments run database migrations automatically on deployment:

- **DEV**: Optional `RESET_SCHEMA=true` allows dropping and recreating the schema before migrations (useful for rapid iteration)
- **TEST**: Migrations only (no schema reset) to maintain test data stability between deployments
- **PROD**: Migrations only (no reset option available) for maximum safety

> ⚠️ **Migration Safety**: All environments use cached migration tools (cloud-sql-proxy + golang-migrate) for faster deployments. Migrations are transactional and run via Cloud SQL Proxy for security.

### Cloud Run Configuration

Resource allocation varies by environment:

- **DEV**: `cpu=1, memory=512Mi, min=0, max=4, concurrency=80`
- **TEST**: `cpu=1, memory=512Mi, min=0, max=4, concurrency=80`
- **PROD**: `cpu=2, memory=1Gi, min=1, max=8, concurrency=160`

### Desktop Releases

All environments support desktop application builds:

#### Manual Workflow Dispatch

Trigger from GitHub Actions → Run workflow → Toggle desktop build:

- **Build Desktop**: Boolean toggle (true to build, false to skip)
- **Version**: Leave blank for auto-increment or specify manually
- Desktop builds run **after** API+frontend deployment succeeds
- **Channel**: Automatically set based on environment:
  - DEV → `dev` channel
  - TEST → `test` channel
  - PROD → `prod` channel

#### Tag-Driven Releases

Push tags to trigger automatic desktop releases:

- **DEV**: `v{VERSION}-dev` (e.g., `v0.1.5-dev`)
- **TEST**: `v{VERSION}-test` (e.g., `v0.1.5-test`)
- **PROD**: `v{VERSION}` (e.g., `v0.1.5`)

Channel detection from tags:
- Contains `-dev` → dev channel
- Contains `-test` → test channel
- Otherwise → prod channel

#### Desktop Build Process

1. **Frontend Build Job**: Builds frontend once for all platforms (performance optimization)
2. **Release Setup Job**: Determines version, creates draft GitHub release
3. **Desktop Build Jobs**: Parallel builds for macOS (x64+arm64), Windows, Linux
4. **Publish Job**: Marks release as published after all builds complete

> **Performance Note**: Frontend is built once and shared across all desktop platform builds via GitHub Actions artifacts.

---

## 4) Deploy

- Push to **`dev`** → Deploy DEV  
- Push to **`test`** → Deploy TEST  
- Push to **`main`** → Deploy PROD  
- Or run each workflow manually from **Actions**.

### Desktop Deployments

- **Workflow Dispatch**: Actions → Deploy {ENV} → Run workflow → Toggle "Build Desktop"
- **Tag Push**: `git tag v0.1.5-dev && git push origin v0.1.5-dev` (adjust suffix per environment)
- **Channels**: Desktop apps use environment-specific channels (dev/test/prod) for auto-updates

---

## 5) Quick Troubleshooting

### API Deployment Issues

- **Auth fails** → verify `GCP_WORKLOAD_IDENTITY_PROVIDER` and the `principalSet` bindings.  
- **Build fails** → confirm Docker builds with repo-root context and Dockerfile path is correct.  
- **Secret not found** → ensure Secret Manager names match your environment variables and follow `*_SECRET_NAME` convention.  
- **Cloud Run errors** → check Cloud Logging for the service/revision.
- **Configuration errors** → check that all required environment variables are set in GitHub Environments.
- **Migration failures** → check Cloud SQL Proxy connection and database permissions.

### Desktop Build Issues

- **DESKTOP_API_URL not found** → verify `DESKTOP_API_URL` is set in environment variables for each environment.
- **Frontend build fails** → check `GA4_{ENV}_ID` environment variable and frontend dependencies.
- **Desktop package too small** → macOS builds should be ~800MB (includes both x64 and arm64); Windows/Linux ~400MB.
- **Release not publishing** → ensure all platform builds complete successfully before the publish job runs.
- **Version conflicts** → manual version input overrides auto-increment; check existing releases for conflicts.

### Configuration Checklist

Ensure these are set for **each environment** (dev, test, prod):

**GitHub Secrets:**
- `GCP_WORKLOAD_IDENTITY_PROVIDER` (shared across environments)
- `GCP_SERVICE_ACCOUNT` (per environment)
- `FIREBASE_TOKEN` (optional, for Firebase Hosting)

**GitHub Variables:**
- Core: `CLOUD_RUN_SERVICE`, `RUNTIME_SERVICE_ACCOUNT`, `CLOUDSQL_CONNECTION_NAME`
- Secrets: `DATABASE_SECRET_NAME`, `CORS_SECRET_NAME`, `SESSION_SECRET_NAME`, `AUTH0_CLIENT_SECRET_NAME`
- Auth0: `AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`
- App: `APP_URL`, `SESSION_COOKIE_DOMAIN`
- Desktop: `DESKTOP_API_URL`
- Frontend: `FIREBASE_SITE` (optional)
- Dev only: `RESET_SCHEMA` (optional, use with caution)