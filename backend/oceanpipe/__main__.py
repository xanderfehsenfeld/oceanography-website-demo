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
    ["oceanpipe.hypoxia"],
    ["oceanpipe.sections"],
    ["oceanpipe.currents"],
    # after `surface index`, which finds the days it reads
    ["oceanpipe.bloom"],
]


def main() -> None:
    for step in STEPS:
        t0 = time.time()
        print(f"=== {' '.join(step)}", flush=True)
        subprocess.run([sys.executable, "-m", *step], check=True)
        print(f"=== {' '.join(step)} done in {time.time() - t0:.0f}s", flush=True)


if __name__ == "__main__":
    main()
