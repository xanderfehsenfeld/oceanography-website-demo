/**
 * Abbreviations and variable names that mean the same as a plain name
 * (requirement 2.5). Search expands a query with these before looking words
 * up, so "SST" also finds "sea surface temperature" and the other way round.
 *
 * - `terms` all stand for each other.
 * - `from` are expanded into `terms` but never the other way: use it for an
 *   abbreviation that is also an ordinary word ("do"), which would otherwise
 *   turn a search for "dissolved oxygen" into a search for the verb.
 *
 * Lower case; a term may be several words.
 */
export interface SynonymGroup {
  terms: string[]
  from?: string[]
}

export const searchSynonyms: SynonymGroup[] = [
  { terms: ["dissolved oxygen"], from: ["do", "o2"] },
  { terms: ["sst", "sea surface temperature", "surface temperature"] },
  {
    terms: ["chl", "chlorophyll", "phytoplankton"],
    from: ["chla", "algae", "plankton"],
  },
  { terms: ["hab", "harmful algal bloom"], from: ["habs"] },
  { terms: ["no3", "nitrate"] },
  {
    terms: [
      "tic",
      "dic",
      "dissolved inorganic carbon",
      "total inorganic carbon",
    ],
  },
  { terms: ["hypoxia", "low oxygen"], from: ["hypoxic"] },
  { terms: ["salinity", "salt"], from: ["salty"] },
  {
    terms: ["ocean acidification", "aragonite"],
    from: ["arag", "oa", "acidity", "ph"],
  },
]
