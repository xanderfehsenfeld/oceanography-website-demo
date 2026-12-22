"""Run the whole pipeline: `python -m oceanpipe`.

This is what the `ocean-pipeline` Cloud Run job runs (see README.md). Each
step is its own process, so a failure stops the run with that step's error.
"""

import subprocess
import sys
import time

STEPS = [
    ["oceanpipe.sst_anomaly"],
    ["oceanpipe.surface", "index"],
    ["oceanpipe.surface", "series"],
    # after `surface series`, whose published tiles it reads
    ["oceanpipe.outlook", "blocks"],
    ["oceanpipe.hypoxia"],
    ["oceanpipe.sections"],
    ["oceanpipe.currents"],
    # after `surface index`, which finds the days it reads
    ["oceanpipe.bloom"],
    # after `surface index` too. Last: it is the longest step and it is
    # resumable, so a run that times out here has lost nothing (README.md).
    ["oceanpipe.surface_frames"],
]


def main() -> None:
    for step in STEPS:
        t0 = time.time()
        print(f"=== {' '.join(step)}", flush=True)
        subprocess.run([sys.executable, "-m", *step], check=True)
        print(f"=== {' '.join(step)} done in {time.time() - t0:.0f}s", flush=True)


if __name__ == "__main__":
    main()
