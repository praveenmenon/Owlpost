# DataHopper Deployment Guide

This repository includes production-ready Dockerization and multi-environment deployment using GitHub Actions, Google Cloud Run, and Firebase Hosting.

## Architecture

- **API**: Go application containerized and deployed to Google Cloud Run
- **Frontend**: React application deployed to Firebase Hosting (optional)
- **Environments**: dev, test, prod with separate Cloud Run services
- **Authentication**: Workload Identity Federation (WIF) - no service account keys needed

## Required GitHub Repository Secrets

Set these in your GitHub repository settings under Settings → Secrets and variables → Actions:

### Repository Secrets
- `GCP_WORKLOAD_IDENTITY_PROVIDER`: The full resource name of your Workload Identity Provider
  - Format: `projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/POOL_ID/providers/PROVIDER_ID`

### Repository Variables
- `GCP_PROJECT_ID`: `data-hopper`
- `GCP_REGION`: `us-central1`
- `ARTIFACT_REPO`: `dh-artifacts`

## Required GitHub Environment Secrets

For each environment (dev, test, prod), set these in GitHub Environments:

### Environment Secrets
- `GCP_SERVICE_ACCOUNT`: Service account email for deployment
  - Format: `gh-deploy-{env}@data-hopper.iam.gserviceaccount.com`
- `CLOUD_RUN_SERVICE`: Cloud Run service name
  - Values: `dh-api-dev`, `dh-api-test`, `dh-api-prod`
- `FIREBASE_SITE`: Firebase Hosting site ID (optional, leave empty to skip frontend deploy)
- `FIREBASE_TOKEN`: Firebase CI token (optional, for automated deployments)

### Environment Variables
- `DATABASE_SECRET_NAME`: Secret Manager secret name for database URL
  - Values: `dh-db-url-dev`, `dh-db-url-test`, `dh-db-url-prod`
- `JWT_SECRET_NAME`: Secret Manager secret name for JWT secret
  - Values: `dh-jwt-dev`, `dh-jwt-test`, `dh-jwt-prod`
- `CORS_SECRET_NAME`: Secret Manager secret name for CORS origins
  - Values: `dh-cors-dev`, `dh-cors-test`, `dh-cors-prod`

## GCP Setup

### 1. Enable Required APIs
```bash
gcloud services enable \
  run.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  iamcredentials.googleapis.com
```

### 2. Create Artifact Registry Repository
```bash
gcloud artifacts repositories create dh-artifacts \
  --repository-format=docker \
  --location=us-central1 \
  --description="DataHopper Docker images"
```

### 3. Create Cloud Run Services
```bash
# Create placeholder services (will be updated by GitHub Actions)
for env in dev test prod; do
  gcloud run deploy dh-api-$env \
    --image=gcr.io/cloudrun/hello \
    --region=us-central1 \
    --allow-unauthenticated \
    --project=data-hopper
done
```

### 4. Create Service Accounts
```bash
for env in dev test prod; do
  gcloud iam service-accounts create gh-deploy-$env \
    --display-name="GitHub Deploy $env" \
    --description="Service account for GitHub Actions deployment to $env"
  
  # Grant necessary permissions
  gcloud projects add-iam-policy-binding data-hopper \
    --member="serviceAccount:gh-deploy-$env@data-hopper.iam.gserviceaccount.com" \
    --role="roles/run.admin"
  
  gcloud projects add-iam-policy-binding data-hopper \
    --member="serviceAccount:gh-deploy-$env@data-hopper.iam.gserviceaccount.com" \
    --role="roles/iam.serviceAccountUser"
  
  gcloud projects add-iam-policy-binding data-hopper \
    --member="serviceAccount:gh-deploy-$env@data-hopper.iam.gserviceaccount.com" \
    --role="roles/secretmanager.secretAccessor"
done
```

### 5. Set Up Workload Identity Federation
```bash
# Create Workload Identity Pool
gcloud iam workload-identity-pools create github-pool \
  --location=global \
  --display-name="GitHub Actions Pool"

# Create Provider
gcloud iam workload-identity-pools providers create-oidc github-provider \
  --location=global \
  --workload-identity-pool=github-pool \
  --display-name="GitHub Provider" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository" \
  --issuer-uri="https://token.actions.githubusercontent.com"

# Get the provider resource name
gcloud iam workload-identity-pools providers describe github-provider \
  --location=global \
  --workload-identity-pool=github-pool \
  --format="value(name)"

# Allow GitHub Actions to impersonate service accounts
for env in dev test prod; do
  gcloud iam service-accounts add-iam-policy-binding \
    gh-deploy-$env@data-hopper.iam.gserviceaccount.com \
    --role="roles/iam.workloadIdentityUser" \
    --member="principalSet://iam.googleapis.com/projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/github-pool/attribute.repository/YOUR_GITHUB_REPO"
done
```

### 6. Create Secrets in Secret Manager
```bash
# Database URLs
for env in dev test prod; do
  echo "postgresql://user:pass@host:5432/db_$env" | \
    gcloud secrets create dh-db-url-$env --data-file=-
done

# JWT Secrets
for env in dev test prod; do
  echo "your-jwt-secret-$env" | \
    gcloud secrets create dh-jwt-$env --data-file=-
done

# CORS Origins
for env in dev test prod; do
  echo "https://your-frontend-$env.web.app,https://your-api-$env.run.app" | \
    gcloud secrets create dh-cors-$env --data-file=-
done
```

## Deployment

### Automatic Deployment
- Push to `dev` branch → deploys to dev environment
- Push to `test` branch → deploys to test environment  
- Push to `main` branch → deploys to prod environment

### Manual Deployment
1. Go to Actions tab in GitHub
2. Select "Deploy (dev / test / prod)" workflow
3. Click "Run workflow"
4. Choose environment and click "Run workflow"

## Monitoring

- **Cloud Run**: Monitor in Google Cloud Console → Cloud Run
- **Logs**: View in Cloud Logging
- **Metrics**: Available in Cloud Monitoring

## Troubleshooting

### Common Issues
1. **Permission denied**: Check service account permissions and WIF binding
2. **Secret not found**: Verify secret names in Secret Manager
3. **Build fails**: Check Dockerfile and go.mod in api/ directory
4. **Deploy fails**: Check Cloud Run service names and region

### Debug Commands
```bash
# Check service account permissions
gcloud projects get-iam-policy data-hopper

# List secrets
gcloud secrets list

# Check Cloud Run services
gcloud run services list --region=us-central1

# View logs
gcloud logging read "resource.type=cloud_run_revision" --limit=50
```
