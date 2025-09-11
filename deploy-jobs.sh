#!/usr/bin/env bash
# Deploy Cloud Run Jobs for async processing

set -euo pipefail

PROJECT_ID="zenlife-meditation"
REGION="us-central1"
JOB_IMAGE="gcr.io/${PROJECT_ID}/zenlife-job-processor"
CONNECTION_NAME="zenlife-meditation:us-central1:zenlife-db"

echo "=== Deploying Cloud Run Jobs ==="
echo "Project: $PROJECT_ID"
echo "Region: $REGION"
echo

# Set project
gcloud config set project "$PROJECT_ID"

# Build job processor image
echo "1. Building job processor image..."
docker build -f job.Dockerfile -t "${JOB_IMAGE}:latest" .

# Push to Container Registry
echo "2. Pushing image to Container Registry..."
docker push "${JOB_IMAGE}:latest"

# Create/update Cloud Run Jobs
echo "3. Creating Cloud Run Jobs..."

# LLM Processing Job
gcloud run jobs create llm-processor \
  --image "${JOB_IMAGE}:latest" \
  --region "$REGION" \
  --task-timeout 600 \
  --max-retries 2 \
  --memory 2Gi \
  --cpu 2 \
  --service-account "zenlife-run-sa@${PROJECT_ID}.iam.gserviceaccount.com" \
  --add-cloudsql-instances "$CONNECTION_NAME" \
  --set-env-vars "JOB_TYPE=llm,NODE_ENV=production,GCP_PROJECT_ID=${PROJECT_ID}" \
  --set-secrets "DATABASE_URL=db-url:latest" \
  --quiet || \
gcloud run jobs update llm-processor \
  --image "${JOB_IMAGE}:latest" \
  --region "$REGION" \
  --quiet

# Audio Generation Job
gcloud run jobs create audio-generator \
  --image "${JOB_IMAGE}:latest" \
  --region "$REGION" \
  --task-timeout 900 \
  --max-retries 1 \
  --memory 4Gi \
  --cpu 2 \
  --service-account "zenlife-run-sa@${PROJECT_ID}.iam.gserviceaccount.com" \
  --add-cloudsql-instances "$CONNECTION_NAME" \
  --set-env-vars "JOB_TYPE=audio_generate,NODE_ENV=production,GCP_PROJECT_ID=${PROJECT_ID}" \
  --set-secrets "DATABASE_URL=db-url:latest,ELEVENLABS_API_KEY=elevenlabs-api-key:latest" \
  --quiet || \
gcloud run jobs update audio-generator \
  --image "${JOB_IMAGE}:latest" \
  --region "$REGION" \
  --quiet

# Audio Mixing Job
gcloud run jobs create audio-mixer \
  --image "${JOB_IMAGE}:latest" \
  --region "$REGION" \
  --task-timeout 600 \
  --max-retries 2 \
  --memory 2Gi \
  --cpu 2 \
  --service-account "zenlife-run-sa@${PROJECT_ID}.iam.gserviceaccount.com" \
  --add-cloudsql-instances "$CONNECTION_NAME" \
  --set-env-vars "JOB_TYPE=audio_mix,NODE_ENV=production,GCP_PROJECT_ID=${PROJECT_ID}" \
  --set-secrets "DATABASE_URL=db-url:latest" \
  --quiet || \
gcloud run jobs update audio-mixer \
  --image "${JOB_IMAGE}:latest" \
  --region "$REGION" \
  --quiet

# HLS Conversion Job
gcloud run jobs create hls-converter \
  --image "${JOB_IMAGE}:latest" \
  --region "$REGION" \
  --task-timeout 300 \
  --max-retries 2 \
  --memory 1Gi \
  --cpu 1 \
  --service-account "zenlife-run-sa@${PROJECT_ID}.iam.gserviceaccount.com" \
  --add-cloudsql-instances "$CONNECTION_NAME" \
  --set-env-vars "JOB_TYPE=audio_hls,NODE_ENV=production,GCP_PROJECT_ID=${PROJECT_ID}" \
  --set-secrets "DATABASE_URL=db-url:latest" \
  --quiet || \
gcloud run jobs update hls-converter \
  --image "${JOB_IMAGE}:latest" \
  --region "$REGION" \
  --quiet

# Daily Publish Job (triggered by Cloud Scheduler)
gcloud run jobs create daily-publisher \
  --image "${JOB_IMAGE}:latest" \
  --region "$REGION" \
  --task-timeout 120 \
  --max-retries 1 \
  --memory 512Mi \
  --cpu 1 \
  --service-account "zenlife-run-sa@${PROJECT_ID}.iam.gserviceaccount.com" \
  --add-cloudsql-instances "$CONNECTION_NAME" \
  --set-env-vars "JOB_TYPE=publish,NODE_ENV=production,GCP_PROJECT_ID=${PROJECT_ID}" \
  --set-secrets "DATABASE_URL=db-url:latest" \
  --quiet || \
gcloud run jobs update daily-publisher \
  --image "${JOB_IMAGE}:latest" \
  --region "$REGION" \
  --quiet

# Update Cloud Scheduler to trigger the publish job
echo "4. Updating Cloud Scheduler..."
gcloud scheduler jobs update http publish-daily \
  --location "$REGION" \
  --uri "https://${REGION}-run.googleapis.com/apis/run.googleapis.com/v1/namespaces/${PROJECT_ID}/jobs/daily-publisher:run" \
  --http-method POST \
  --oauth-service-account-email "zenlife-scheduler-sa@${PROJECT_ID}.iam.gserviceaccount.com" \
  --quiet || echo "Scheduler job not found, creating new one..."

# Create if it doesn't exist
gcloud scheduler jobs create http publish-daily \
  --location "$REGION" \
  --schedule "0 5 * * *" \
  --time-zone "America/Chicago" \
  --uri "https://${REGION}-run.googleapis.com/apis/run.googleapis.com/v1/namespaces/${PROJECT_ID}/jobs/daily-publisher:run" \
  --http-method POST \
  --oauth-service-account-email "zenlife-scheduler-sa@${PROJECT_ID}.iam.gserviceaccount.com" \
  --quiet 2>/dev/null || true

echo
echo "=== Cloud Run Jobs Deployment Complete! ==="
echo
echo "Jobs created:"
echo "  - llm-processor: Handles AI content generation"
echo "  - audio-generator: Creates TTS and music"
echo "  - audio-mixer: Mixes narration with music"
echo "  - hls-converter: Converts to HLS format"
echo "  - daily-publisher: Publishes meditations at 5:00 AM CT"
echo
echo "To execute a job manually:"
echo "  gcloud run jobs execute llm-processor --region $REGION"
echo
echo "To view job logs:"
echo "  gcloud logging read 'resource.type=\"cloud_run_job\"' --limit 50"