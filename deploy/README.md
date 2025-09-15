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
- `JWT_SECRET_NAME` → e.g. `dh-jwt-<env>`  
- `CORS_SECRET_NAME` → e.g. `dh-cors-<env>`  
- `SESSION_SECRET_NAME` → e.g. `dh-session-secret-<env>`  
- `FIREBASE_SITE` *(optional; set to enable frontend deploy)*
- `RUNTIME_SERVICE_ACCOUNT` → e.g. `dh-runtime-<env>@<PROJECT_ID>.iam.gserviceaccount.com`
- `CLOUDSQL_CONNECTION_NAME` → e.g. `dh-sql-<env>`
- **Auth0 Configuration:**
  - `AUTH0_DOMAIN` → Your Auth0 domain
  - `AUTH0_CLIENT_ID` → Your Auth0 client ID
  - `AUTH0_CLIENT_SECRET` → Your Auth0 client secret
  - `AUTH0_CALLBACK_URL` → `https://your-api-<env>.run.app/callback`
- **App Configuration:**
  - `APP_URL` → `https://your-api-<env>.run.app`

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
  gcloud secrets create dh-jwt-$env    --replication-policy=automatic || true
  gcloud secrets create dh-cors-$env   --replication-policy=automatic || true
  gcloud secrets create dh-session-secret-$env --replication-policy=automatic || true
  # Add versions with your real values:
  # gcloud secrets versions add dh-db-url-$env --data-file=-
done
```

> Ensure your **Cloud Run runtime service account** has `roles/secretmanager.secretAccessor` on those secrets.

---

## 3) Deploy

- Push to **`dev`** → Deploy DEV  
- Push to **`test`** → Deploy TEST  
- Push to **`main`** → Deploy PROD  
- Or run each workflow manually from **Actions**.

---

## 4) Quick Troubleshooting

- **Auth fails** → verify `GCP_WORKLOAD_IDENTITY_PROVIDER` and the `principalSet` bindings.  
- **Build fails** → confirm Docker builds with repo-root context and Dockerfile path is correct.  
- **Secret not found** → ensure Secret Manager names match your environment variables.  
- **Cloud Run errors** → check Cloud Logging for the service/revision.
- **Configuration errors** → check that all required environment variables are set in GitHub Environments.