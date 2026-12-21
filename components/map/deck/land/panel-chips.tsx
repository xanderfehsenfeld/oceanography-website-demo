import { cn } from "@/lib/utils"

/**
 * The land panels that are not on the map just now, because there is no
 * land for them or because the reader closed them: a small button for each.
 */
export default function PanelChips({
  panels,
  openId,
  onChoose,
}: {
  panels: { id: string; title: string }[]
  /** The one whose card is open over the map */
  openId: string | null
  onChoose: (id: string) => void
}) {
  if (panels.length === 0) return null
  return (
    <ul
      aria-label="More about this map"
      className="flex flex-wrap gap-1.5"
      data-testid="panel-chips"
    >
      {panels.map(({ id, title }) => (
        <li key={id}>
          <button
            type="button"
            data-land-chip={id}
            aria-expanded={id === openId}
            onClick={() => onChoose(id)}
            onPointerMove={(e) => e.stopPropagation()}
            className={cn(
              "map-surface pointer-events-auto h-7 cursor-pointer rounded-full border px-3 text-xs font-medium whitespace-nowrap",
              "hover:bg-map-panel-hover focus-visible:ring-2 focus-visible:ring-map-panel-ring focus-visible:outline-none",
              id === openId && "bg-map-panel-hover"
            )}
          >
            {title}
          </button>
        </li>
      ))}
    </ul>
  )
}
