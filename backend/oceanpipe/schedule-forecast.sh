#!/usr/bin/env bash
# Sets up the daily forecast copy in Google Cloud (project oceanography-gis):
#
#   * the Cloud Run job `ocean-forecast`: `python -m oceanpipe.forecast` on
#     the data service's image, writing to the ocean data bucket like the
#     `ocean-pipeline` job does (see README.md, "The daily forecast");
#   * two Cloud Scheduler triggers that run it every afternoon, 18:30 and
#     22:00 UTC. LiveOcean uploads its forecast between about 14:30 and
#     17:30 UTC; the second run catches a late one, and does nothing when the
#     first has already copied it.
#
# Safe to run again: it updates what exists. Run it once before deploying a
# backend that has the "Update ocean-forecast job" step in cloudmigrate.yaml.
#
#   bash backend/oceanpipe/schedule-forecast.sh
set -euo pipefail

PROJECT=oceanography-gis
REGION=us-west1
JOB=ocean-forecast
BUCKET=oceanography-gis-ocean-data
IMAGE="${REGION}-docker.pkg.dev/${PROJECT}/cloud-run-source-deploy/liveocean-data-service:latest"
# The account the other jobs run as; it can also start jobs
ACCOUNT="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')-compute@developer.gserviceaccount.com"

# Cloud Scheduler is not otherwise used in the project
gcloud services enable cloudscheduler.googleapis.com --project "$PROJECT"

if gcloud run jobs describe "$JOB" --region "$REGION" --project "$PROJECT" >/dev/null 2>&1; then
  verb=update
else
  verb=create
fi
gcloud run jobs "$verb" "$JOB" \
  --project "$PROJECT" --region "$REGION" \
  --image "$IMAGE" \
  --command uv \
  --args run,--group,pipeline,python,-m,oceanpipe.forecast \
  --set-env-vars OCEAN_DATA_OUT=/mnt/ocean-data/ocean \
  --add-volume name=ocean-data,type=cloud-storage,bucket="$BUCKET" \
  --add-volume-mount volume=ocean-data,mount-path=/mnt/ocean-data \
  --execution-environment gen2 \
  --cpu 2 --memory 4Gi \
  --task-timeout 1800 --max-retries 1 \
  --service-account "$ACCOUNT"

RUN_URL="https://run.googleapis.com/v2/projects/${PROJECT}/locations/${REGION}/jobs/${JOB}:run"
for when in "30 18 * * *" "0 22 * * *"; do
  name="${JOB}-$(echo "$when" | awk '{printf "%02d%02d", $2, $1}')utc"
  if gcloud scheduler jobs describe "$name" --location "$REGION" --project "$PROJECT" >/dev/null 2>&1; then
    verb=update
  else
    verb=create
  fi
  gcloud scheduler jobs "$verb" http "$name" \
    --project "$PROJECT" --location "$REGION" \
    --schedule "$when" --time-zone Etc/UTC \
    --uri "$RUN_URL" --http-method POST \
    --oauth-service-account-email "$ACCOUNT"
done

echo "Done. Run it now with:"
echo "  gcloud run jobs execute $JOB --region $REGION --project $PROJECT"
