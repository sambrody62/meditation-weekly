#!/usr/bin/env bash
# Deploy script for ZenLife Meditation app

set -euo pipefail

PROJECT_ID="zenlife-meditation"
REGION="us-central1"
SERVICE_NAME="zenlife-api"
IMAGE_NAME="gcr.io/${PROJECT_ID}/${SERVICE_NAME}"

echo "=== Deploying ZenLife to Cloud Run ==="
echo "Project: $PROJECT_ID"
echo "Region: $REGION"
echo

# Set project
gcloud config set project "$PROJECT_ID"

# Build the application
echo "1. Building TypeScript application..."
npm run build

# Build Docker image
echo "2. Building Docker image..."
docker build -t "${IMAGE_NAME}:latest" .

# Push to Container Registry
echo "3. Pushing image to Container Registry..."
docker push "${IMAGE_NAME}:latest"

# Get database password from Secret Manager
DB_PASSWORD=$(gcloud secrets versions access latest --secret="db-password")
CONNECTION_NAME="zenlife-meditation:us-central1:zenlife-db"
DATABASE_URL="postgresql://zenlife_user:${DB_PASSWORD}@localhost:5432/zenlife?host=/cloudsql/${CONNECTION_NAME}"

# Run database migrations
echo "4. Running database migrations..."
npm run migrate

# Deploy to Cloud Run
echo "5. Deploying to Cloud Run..."
gcloud run deploy "$SERVICE_NAME" \
  --image "${IMAGE_NAME}:latest" \
  --region "$REGION" \
  --platform managed \
  --allow-unauthenticated \
  --add-cloudsql-instances "$CONNECTION_NAME" \
  --set-env-vars "NODE_ENV=production,GCP_PROJECT_ID=${PROJECT_ID}" \
  --set-secrets "DATABASE_URL=db-url:latest,SESSION_SECRET=jwt-secret:latest,GOOGLE_CLIENT_ID=oauth-client-id:latest,GOOGLE_CLIENT_SECRET=oauth-client-secret:latest,ELEVENLABS_API_KEY=elevenlabs-api-key:latest" \
  --service-account "zenlife-run-sa@${PROJECT_ID}.iam.gserviceaccount.com" \
  --memory 1Gi \
  --cpu 1 \
  --timeout 60 \
  --concurrency 100 \
  --min-instances 0 \
  --max-instances 10

# Get the service URL
SERVICE_URL=$(gcloud run services describe "$SERVICE_NAME" --region "$REGION" --format "value(status.url)")

echo
echo "=== Deployment Complete! ==="
echo "Service URL: $SERVICE_URL"
echo
echo "Next steps:"
echo "1. Update Google OAuth redirect URI to: ${SERVICE_URL}/auth/google/callback"
echo "2. Update ADMIN_EMAILS environment variable with admin email addresses"
echo "3. Test the application at: $SERVICE_URL"