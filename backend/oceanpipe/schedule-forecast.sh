#!/usr/bin/env bash
# Sets up the daily forecast copy in Google Cloud (project oceanography-gis):
#
#   * the Cloud Run job `ocean-forecast`: `python -m oceanpipe.forecast` on
#     the data service's image, writing to the ocean data bucket like the
#     `ocean-pipeline` job does (see README.md, "The daily forecast");
#   * a Cloud Scheduler trigger that runs it every half hour from 5:00 to
#     15:30 Pacific time. LiveOcean uploads its forecast between about 5:30
#     and 9:40 in the morning there, the last file at a time of its own, so
#     the job looks often: a run that finds nothing new ends within a minute,
#     and the forecast is on the site within about 40 minutes of its upload.
#     (Until issue #259 it ran at 18:30 and 22:00 UTC, up to two hours after
#     the upload; those two triggers are deleted here.)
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
name="${JOB}-mornings"
if gcloud scheduler jobs describe "$name" --location "$REGION" --project "$PROJECT" >/dev/null 2>&1; then
  verb=update
else
  verb=create
fi
gcloud scheduler jobs "$verb" http "$name" \
  --project "$PROJECT" --location "$REGION" \
  --schedule "*/30 5-15 * * *" --time-zone America/Los_Angeles \
  --uri "$RUN_URL" --http-method POST \
  --oauth-service-account-email "$ACCOUNT"

# The triggers of before
for old in "${JOB}-1830utc" "${JOB}-2200utc"; do
  if gcloud scheduler jobs describe "$old" --location "$REGION" --project "$PROJECT" >/dev/null 2>&1; then
    gcloud scheduler jobs delete "$old" --location "$REGION" --project "$PROJECT" --quiet
  fi
done

echo "Done. Run it now with:"
echo "  gcloud run jobs execute $JOB --region $REGION --project $PROJECT"
