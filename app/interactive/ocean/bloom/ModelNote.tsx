import Link from "next/link"

/**
 * What the dates are made from, shown wherever the numbers are: by the
 * chart (full) and in the map's legend (short).
 */
export default function ModelNote({ short = false }: { short?: boolean }) {
  if (short) {
    return (
      <p className="mt-1 text-[11px] leading-snug opacity-90" role="note">
        Modelled phytoplankton, not observed chlorophyll.
      </p>
    )
  }
  return (
    <p
      role="note"
      data-testid="model-note"
      className="rounded border border-amber-600/40 bg-amber-50 px-2.5 py-1.5 text-xs text-[#4a3b12] dark:border-amber-400/30 dark:bg-amber-950/40 dark:text-amber-100"
    >
      <strong>Model caveat:</strong> these dates come from the phytoplankton the
      LiveOcean model grows (run <code>cas7_t0_x4b</code>), not from chlorophyll
      measured in the water or seen by satellite. The model has one kind of
      phytoplankton and its timing has not been checked here against
      observations, so read the dates as what the model does. See{" "}
      <Link href="/docs/aboutthemodel/data_access" className="underline">
        Data Access
      </Link>{" "}
      and{" "}
      <Link href="/docs/aboutthemodel/how_we_test_it" className="underline">
        How We Test the Model
      </Link>
      .
    </p>
  )
}
