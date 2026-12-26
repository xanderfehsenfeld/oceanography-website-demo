import Link from "next/link"

/**
 * What the dates are made from.
 */
export default function ModelNote() {
  return (
    <p
      role="note"
      data-testid="model-note"
      className="rounded border border-amber-600/40 bg-amber-50 px-2.5 py-1.5 text-xs text-[#4a3b12] dark:border-amber-400/30 dark:bg-amber-950/40 dark:text-amber-100"
    >
      <strong>Model caveat:</strong> these dates come from the phytoplankton the
      LiveOcean model grows, not from chlorophyll measured in the water or seen
      by satellite, and have not been checked here against observations (
      <Link href="/docs/aboutthemodel/how_we_test_it" className="underline">
        How We Test the Model
      </Link>
      ).
    </p>
  )
}
