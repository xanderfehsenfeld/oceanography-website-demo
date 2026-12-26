#!/usr/bin/env bash
# Sets up the daily drifter archive in Google Cloud (project oceanography-gis):
#
#   * the existing Cloud Run job `process-upstream-data` runs
#     `manage.py archive_drifters` (it already has the database connection,
#     and every deploy keeps it on the current image);
#   * two Cloud Scheduler triggers, 18:45 and 23:45 UTC. LiveOcean uploads
#     its drifters between about 15:30 and 18:15 UTC, and only keeps the
#     latest: a day that is missed is lost. The second run does nothing when
#     the first has already archived both forecasts.
#
# Safe to run again. Run it after deploying a backend with archive_drifters.
#
#   bash backend/schedule-archive.sh
set -euo pipefail

PROJECT=oceanography-gis
REGION=us-west1
JOB=process-upstream-data
ACCOUNT="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')-compute@developer.gserviceaccount.com"

gcloud run jobs update "$JOB" --project "$PROJECT" --region "$REGION" \
  --command uv --args run,python,manage.py,archive_drifters \
  --task-timeout 600 --max-retries 2

RUN_URL="https://run.googleapis.com/v2/projects/${PROJECT}/locations/${REGION}/jobs/${JOB}:run"
for when in "45 18 * * *" "45 23 * * *"; do
  name="archive-drifters-$(echo "$when" | awk '{printf "%02d%02d", $2, $1}')utc"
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

echo "Done. Archive today's forecasts now with:"
echo "  gcloud run jobs execute $JOB --region $REGION --project $PROJECT"
echo "and, once, the past ones still in the website's cache with:"
echo "  gcloud run jobs execute $JOB --region $REGION --project $PROJECT \\"
echo "    --args run,python,manage.py,archive_drifters,--from-cache"
