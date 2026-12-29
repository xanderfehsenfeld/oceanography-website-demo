#!/usr/bin/env bash
# Sets up the daily drifter archive in Google Cloud (project oceanography-gis):
#
#   * the existing Cloud Run job `process-upstream-data` runs
#     `manage.py archive_drifters` (it already has the database connection,
#     and every deploy keeps it on the current image);
#   * a Cloud Scheduler trigger, every half hour from 5:15 to 15:45 Pacific
#     time. LiveOcean uploads its drifters between about 7:00 and 10:15 in
#     the morning there, and only keeps the latest: a day that is missed is
#     lost. A run does nothing for a forecast that is already archived, and
#     the assistant has the new drifters within half an hour of their upload.
#     (Until issue #259 it ran at 18:45 and 23:45 UTC; those two triggers are
#     deleted here.)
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
name="archive-drifters-mornings"
if gcloud scheduler jobs describe "$name" --location "$REGION" --project "$PROJECT" >/dev/null 2>&1; then
  verb=update
else
  verb=create
fi
gcloud scheduler jobs "$verb" http "$name" \
  --project "$PROJECT" --location "$REGION" \
  --schedule "15,45 5-15 * * *" --time-zone America/Los_Angeles \
  --uri "$RUN_URL" --http-method POST \
  --oauth-service-account-email "$ACCOUNT"

# The triggers of before
for old in archive-drifters-1845utc archive-drifters-2345utc; do
  if gcloud scheduler jobs describe "$old" --location "$REGION" --project "$PROJECT" >/dev/null 2>&1; then
    gcloud scheduler jobs delete "$old" --location "$REGION" --project "$PROJECT" --quiet
  fi
done

echo "Done. Archive today's forecasts now with:"
echo "  gcloud run jobs execute $JOB --region $REGION --project $PROJECT"
echo "and, once, the past ones still in the website's cache with:"
echo "  gcloud run jobs execute $JOB --region $REGION --project $PROJECT \\"
echo "    --args run,python,manage.py,archive_drifters,--from-cache"
