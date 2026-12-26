import Link from "next/link"

/**
 * The known bias in the model's bottom oxygen, as recorded on the Data
 * Access page. The map's legend has the measured error (`check` on FieldMap).
 */
export default function BiasNote() {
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
