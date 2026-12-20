import Link from "next/link"

/**
 * The known bias in the model's bottom oxygen, as recorded on the Data
 * Access page. Shown wherever the numbers are: by the chart (full) and in
 * the map's legend (short).
 */
export default function BiasNote({ short = false }: { short?: boolean }) {
  if (short) {
    return (
      <p className="mt-1 text-[11px] leading-snug opacity-90" role="note">
        Caution: the model&rsquo;s bottom oxygen is sometimes biased low.
      </p>
    )
  }
  return (
    <p
      role="note"
      data-testid="bias-note"
      className="rounded border border-amber-600/40 bg-amber-50 px-2.5 py-1.5 text-xs text-[#4a3b12] dark:border-amber-400/30 dark:bg-amber-950/40 dark:text-amber-100"
    >
      <strong>Model caveat:</strong> in this model run (<code>cas7_t0_x4b</code>
      ) bottom oxygen is sometimes biased low, so low-oxygen areas here may be
      larger than in the real ocean. The seasonal and year-to-year changes are
      the useful part. See{" "}
      <Link href="/docs/aboutthemodel/data_access" className="underline">
        Data Access
      </Link>
      .
    </p>
  )
}
