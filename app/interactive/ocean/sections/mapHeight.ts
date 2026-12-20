/**
 * The docked panel holds the section plot, so the map is made tall enough
 * to leave the lines in view above it: on a phone, where the panel's
 * controls wrap, taller than the window.
 */
export const MAP_HEIGHT = { phone: 1000, min: 860, windowShare: 0.8 }

/** The same sizes as Tailwind classes (written out so Tailwind finds them) */
export const HEIGHT_CLASSES =
  "min-h-[1000px] max-h-[1000px] sm:min-h-[max(80vh,860px)] sm:max-h-[max(80vh,860px)]"
