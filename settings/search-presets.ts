/**
 * Shortcuts that search offers as their own results, for a view inside a tool
 * that has its own link (for example "bottom oxygen forecast" opening a
 * forecast explorer on that variable).
 *
 * Empty for now: no tool reads its variable or date from the URL yet. Add an
 * entry when one does.
 */
export interface SearchPreset {
  title: string
  /** Deep link, including the query string that selects the view. */
  url: string
  description: string
  keywords?: string[]
  breadcrumb?: string[]
}

export const searchPresets: SearchPreset[] = []
