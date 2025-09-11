# FILENAME: bootstrap_any_cloud.sh
#!/usr/bin/env bash
# Universal MVP infra bootstrap (GCP or AWS) — No SQL by default
# App DB: Supabase (managed; bring your keys) OR Firestore (GCP) OR none
# Large files: GCS (GCP) or S3 (AWS); Messaging: Pub/Sub or SQS; Compute: Cloud Run or Lambda
# Optional vectors: Vertex Matching Engine (GCP) or OpenSearch Serverless (AWS)

set -euo pipefail

CLOUD="${CLOUD:-gcp}"               # gcp|aws
REGION="${REGION:-us-central1}"    # GCP default; AWS uses AWS_REGION
SERVICE_NAME="${SERVICE_NAME:-app-api}"
IMAGE_TAG="${IMAGE_TAG:-dev}"
ENABLE_VECTORS="${ENABLE_VECTORS:-false}"     # true|false

DB_PROVIDER="${DB_PROVIDER:-supabase}"        # supabase|firestore|none
BUCKET_NAME="${BUCKET_NAME:-app-assets-${SERVICE_NAME}}"

# Supabase (stored in secret store if provided)
SUPABASE_URL="${SUPABASE_URL:-}"
SUPABASE_ANON_KEY="${SUPABASE_ANON_KEY:-}"

# ---------- GCP ----------
PROJECT_ID="${PROJECT_ID:-}"                  # required for GCP
REPO="${REPO:-app-repo}"
TOPIC="${TOPIC:-app-events}"
INDEX_NAME="${INDEX_NAME:-app-index}"
INDEX_EP_NAME="${INDEX_EP_NAME:-app-index-endpoint}"
GCP_SUPABASE_URL_SECRET="${GCP_SUPABASE_URL_SECRET:-supabase-url}"
GCP_SUPABASE_KEY_SECRET="${GCP_SUPABASE_KEY_SECRET:-supabase-anon-key}"

# ---------- AWS ----------
AWS_REGION="${AWS_REGION:-us-east-1}"
AWS_ACCOUNT_ID="${AWS_ACCOUNT_ID:-}"
AWS_REPO="${AWS_REPO:-app-repo}"
AWS_QUEUE_NAME="${AWS_QUEUE_NAME:-app-queue}"
AWS_LAMBDA_NAME="${AWS_LAMBDA_NAME:-app-api}"
AWS_LAMBDA_MEMORY="${AWS_LAMBDA_MEMORY:-1024}"
AWS_LAMBDA_TIMEOUT="${AWS_LAMBDA_TIMEOUT:-30}"

usage(){
  cat <<EOF
Usage: env VARS ./bootstrap_any_cloud.sh

Required (GCP): PROJECT_ID, REGION
Optional: SERVICE_NAME, IMAGE_TAG, DB_PROVIDER=[supabase|firestore|none], BUCKET_NAME, ENABLE_VECTORS

Examples:
  CLOUD=gcp PROJECT_ID=my-proj REGION=us-central1 SERVICE_NAME=zenlife-api IMAGE_TAG=dev DB_PROVIDER=firestore \
    BUCKET_NAME=zenlife-dev-assets ./bootstrap_any_cloud.sh

  CLOUD=aws AWS_REGION=us-east-1 SERVICE_NAME=zenlife-api IMAGE_TAG=dev DB_PROVIDER=supabase \
    BUCKET_NAME=zenlife-dev-assets ./bootstrap_any_cloud.sh
EOF
}

have(){ command -v "$1" >/dev/null 2>&1; }

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then usage; exit 0; fi

# -------------------------------
# Shared helpers
# -------------------------------
random(){ tr -dc 'a-z0-9' </dev/urandom | head -c 8; echo; }

note(){ echo -e "\n[INFO] $*"; }
warn(){ echo -e "\n[WARN] $*" >&2; }
err(){ echo -e "\n[ERROR] $*" >&2; exit 1; }

# -------------------------------
# GCP path
# -------------------------------
bootstrap_gcp(){
  have gcloud || { echo "gcloud CLI not found"; exit 1; }
  [[ -n "$PROJECT_ID" ]] || { echo "--project/PROJECT_ID is required for GCP"; exit 1; }
  gcloud config set project "$PROJECT_ID" >/dev/null

  note "Enable required APIs (idempotent)"
  gcloud services enable \
    run.googleapis.com \
    pubsub.googleapis.com \
    cloudscheduler.googleapis.com \
    artifactregistry.googleapis.com \
    storage.googleapis.com \
    secretmanager.googleapis.com \
    logging.googleapis.com \
    monitoring.googleapis.com --quiet
  [[ "$DB_PROVIDER" == "firestore" ]] && gcloud services enable firestore.googleapis.com identitytoolkit.googleapis.com --quiet
  [[ "$ENABLE_VECTORS" == "true" ]] && gcloud services enable aiplatform.googleapis.com --quiet

  note "Create Artifact Registry (Docker)"
  gcloud artifacts repositories describe "$REPO" --location="$REGION" >/dev/null 2>&1 || \
  gcloud artifacts repositories create "$REPO" --repository-format=docker --location="$REGION" --description="App repo"

  note "Create Pub/Sub topic + DLQ"
  gcloud pubsub topics describe "$TOPIC" >/dev/null 2>&1 || gcloud pubsub topics create "$TOPIC"
  gcloud pubsub topics describe "$TOPIC-dlq" >/dev/null 2>&1 || gcloud pubsub topics create "$TOPIC-dlq"

  note "Create Storage bucket"
  gsutil ls -p "$PROJECT_ID" "gs://${BUCKET_NAME}" >/dev/null 2>&1 || gsutil mb -p "$PROJECT_ID" -l "$REGION" "gs://${BUCKET_NAME}"

  note "Set basic CORS for HLS"
  cat > /tmp/cors.json <<CORS
[{
  "origin": ["*"],
  "method": ["GET", "HEAD"],
  "responseHeader": ["Content-Type", "Cache-Control"],
  "maxAgeSeconds": 3600
}]
CORS
  gsutil cors set /tmp/cors.json "gs://${BUCKET_NAME}" || true

  if [[ "$DB_PROVIDER" == "supabase" ]]; then
    note "Store Supabase creds in Secret Manager (if provided)"
    [[ -n "$SUPABASE_URL" ]] && printf %s "$SUPABASE_URL" | gcloud secrets create "$GCP_SUPABASE_URL_SECRET" --data-file=- 2>/dev/null || true
    [[ -n "$SUPABASE_ANON_KEY" ]] && printf %s "$SUPABASE_ANON_KEY" | gcloud secrets create "$GCP_SUPABASE_KEY_SECRET" --data-file=- 2>/dev/null || true
  fi

  if [[ "$DB_PROVIDER" == "firestore" ]]; then
    note "Enable Firestore in Native mode (idempotent)"
    gcloud firestore databases describe --location="$REGION" >/dev/null 2>&1 || \
    gcloud firestore databases create --location="$REGION" --type=firestore-native
  fi

  note "Create Cloud Run service (placeholder)"
  gcloud run deploy "$SERVICE_NAME" \
    --region="$REGION" \
    --image="us-docker.pkg.dev/cloudrun/container/hello" \
    --allow-unauthenticated \
    --platform=managed \
    --quiet

  note "Create Cloud Scheduler job → Pub/Sub (05:00 America/Chicago)"
  gcloud scheduler jobs describe publish-daily >/dev/null 2>&1 || \
  gcloud scheduler jobs create pubsub publish-daily \
    --schedule="0 5 * * *" \
    --time-zone="America/Chicago" \
    --topic="$TOPIC" \
    --message-body='{"type":"publish.execute"}'

  if [[ "$ENABLE_VECTORS" == "true" ]]; then
    note "Create Vertex AI index + endpoint (skeleton)"
    gcloud ai indexes create --display-name="$INDEX_NAME" --approximate-nearest-neighbor-type=tree-ah --region="$REGION" || true
    gcloud ai index-endpoints create --display-name="$INDEX_EP_NAME" --region="$REGION" || true
  fi

  note "Done (GCP)."
}

# -------------------------------
# AWS path
# -------------------------------
bootstrap_aws(){
  have aws || { echo "aws CLI not found"; exit 1; }
  [[ -n "$AWS_REGION" ]] || { echo "AWS_REGION is required"; exit 1; }

  note "Create ECR repo"
  aws ecr describe-repositories --repository-names "$AWS_REPO" --region "$AWS_REGION" >/dev/null 2>&1 || \
  aws ecr create-repository --repository-name "$AWS_REPO" --region "$AWS_REGION" >/dev/null

  note "Create S3 bucket"
  aws s3api head-bucket --bucket "$BUCKET_NAME" --region "$AWS_REGION" >/dev/null 2>&1 || \
  aws s3api create-bucket --bucket "$BUCKET_NAME" --region "$AWS_REGION" --create-bucket-configuration LocationConstraint="$AWS_REGION" >/dev/null

  note "Set basic CORS for HLS"
  cat > /tmp/cors.json <<CORS
{
  "CORSRules": [{
    "AllowedOrigins": ["*"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["*"]
  }]
}
CORS
  aws s3api put-bucket-cors --bucket "$BUCKET_NAME" --cors-configuration file:///tmp/cors.json >/dev/null

  note "Create SQS queue (DLQ included)"
  aws sqs create-queue --queue-name "$AWS_QUEUE_NAME" --region "$AWS_REGION" >/dev/null 2>&1 || true
  aws sqs create-queue --queue-name "$AWS_QUEUE_NAME-dlq" --region "$AWS_REGION" >/dev/null 2>&1 || true

  note "Create Lambda (hello placeholder)"
  TMPZIP=$(mktemp).zip
  cat > /tmp/index.js <<'NODE'
exports.handler = async (event) => ({ statusCode: 200, body: 'ok' });
NODE
  (cd /tmp && zip -q "$TMPZIP" index.js)
  ROLE_ARN=$(aws iam get-role --role-name lambda_basic_execution --query 'Role.Arn' --output text --region "$AWS_REGION" 2>/dev/null || true)
  if [[ -z "$ROLE_ARN" ]]; then
    aws iam create-role --role-name lambda_basic_execution --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}' --region "$AWS_REGION" >/dev/null
    aws iam attach-role-policy --role-name lambda_basic_execution --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole --region "$AWS_REGION" >/dev/null
    ROLE_ARN=$(aws iam get-role --role-name lambda_basic_execution --query 'Role.Arn' --output text --region "$AWS_REGION")
  fi
  aws lambda create-function \
    --function-name "$AWS_LAMBDA_NAME" \
    --runtime nodejs18.x \
    --handler index.handler \
    --zip-file fileb://"$TMPZIP" \
    --role "$ROLE_ARN" \
    --timeout "$AWS_LAMBDA_TIMEOUT" \
    --memory-size "$AWS_LAMBDA_MEMORY" \
    --region "$AWS_REGION" >/dev/null 2>&1 || true

  note "Create EventBridge rule for 05:00 America/Chicago"
  aws events put-rule --name publish-daily --schedule-expression "cron(0 10 * * ? *)" --region "$AWS_REGION" >/dev/null
  aws lambda add-permission --function-name "$AWS_LAMBDA_NAME" --statement-id evt-perm --action "lambda:InvokeFunction" --principal events.amazonaws.com --source-arn "$(aws events describe-rule --name publish-daily --query 'Arn' --output text --region "$AWS_REGION")" --region "$AWS_REGION" >/dev/null 2>&1 || true
  aws events put-targets --rule publish-daily --targets "Id"="1","Arn"="$(aws lambda get-function --function-name "$AWS_LAMBDA_NAME" --query 'Configuration.FunctionArn' --output text --region "$AWS_REGION")" --region "$AWS_REGION" >/dev/null

  note "Done (AWS)."
}

# -------------------------------
# Main
# -------------------------------
case "$CLOUD" in
  gcp) bootstrap_gcp ;;
  aws) bootstrap_aws ;;
  *) err "Unknown CLOUD: $CLOUD" ;;
 esac

note "Bootstrap finished. Remember: this script does NOT create SQL. Provision Cloud SQL (GCP) separately."
