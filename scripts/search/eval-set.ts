/**
 * Queries and the pages that should answer them (requirement 2.6). A case
 * passes "top 1" when the first result is on one of `expect`, and "top 5"
 * when any of the first five is. Paths are without `#heading` or `?query`.
 *
 * The meaning cases are written the way a visitor might ask, not with the
 * pages' own words: do not add the query's words to a page's keywords to
 * make a case pass, or the numbers stop saying anything about new queries.
 */
export type EvalKind = "keyword" | "typo" | "prefix" | "synonym" | "meaning"

export interface EvalCase {
  query: string
  kind: EvalKind
  expect: string[]
}

// The forecast page shows all of these variables, for the next three days
const FORECAST = "/interactive/ocean/forecast"

const drifters = [
  "/interactive/drifters/pugetsound",
  "/interactive/drifters/pugetsoundpathways",
  "/interactive/drifters/willapaandgrays",
  "/interactive/drifters/custom",
]
const oxygen = [
  "/docs/forecastmovies/p5_full_oxygen_bot",
  "/docs/forecastmovies/p5_nshelf_oxygen_bot",
  "/docs/gallery/oxygen_year",
  // The Hypoxia Tracker is the page about low oxygen at the sea floor
  "/interactive/ocean/hypoxia",
  FORECAST,
]
const acidification = [
  "/docs/highresolutionsubmodels/p5_willapa_ARAG_top",
  "/docs/highresolutionsubmodels/p5_willapa_ARAG_bot",
  FORECAST,
]
const salinity = [
  "/docs/gallery/salinity_year",
  "/docs/highresolutionsubmodels/p5_oly_salt_top",
  "/docs/highresolutionsubmodels/p5_willapa_salt_top",
  "/docs/forecastmovies/p5_Phab_full_salt_top",
  "/interactive/ocean/surface",
  FORECAST,
]
const temperature = [
  "/interactive/ocean/heatwaves",
  "/interactive/ocean/surface",
  "/docs/forecastmovies/p5_PS_temp_top",
  "/docs/highresolutionsubmodels/p5_willapa_temp_top",
  "/docs/highresolutionsubmodels/p5_oly_temp_top",
  FORECAST,
]
const phytoplankton = [
  "/docs/gallery/phytoplankton_year",
  "/interactive/ocean/surface",
  // Spring Bloom Timing is the page about when blooms start
  "/interactive/ocean/bloom",
  FORECAST,
]

const DATA_ACCESS = "/docs/aboutthemodel/data_access"
const HOW_IT_WORKS = "/docs/aboutthemodel/how_it_works"
const HOW_WE_TEST = "/docs/aboutthemodel/how_we_test_it"
const REFERENCES = "/docs/aboutthemodel/references"
const TIDES = "/docs/background/tides_background"
const TRENDS = "/docs/background/long_term_trends"
const EXCHANGE = "/docs/background/exchange_flow"
const HAB_MOVIE = "/docs/forecastmovies/p5_Phab_full_salt_top"
const HEATWAVES = "/interactive/ocean/heatwaves"
const SURFACE = "/interactive/ocean/surface"
const HYPOXIA = "/interactive/ocean/hypoxia"
const SECTIONS = "/interactive/ocean/sections"
const CURRENTS = "/interactive/ocean/currents"
const BLOOM = "/interactive/ocean/bloom"
const OBSERVATIONS = "/interactive/observationsviewer"
const STATIONS = "/interactive/stations"

export const evalSet: EvalCase[] = [
  // The page's own words
  { query: "data access", kind: "keyword", expect: [DATA_ACCESS] },
  { query: "stations", kind: "keyword", expect: [STATIONS] },
  {
    query: "drifters puget sound",
    kind: "keyword",
    expect: drifters.slice(0, 2),
  },
  { query: "marine heatwaves", kind: "keyword", expect: [HEATWAVES] },
  { query: "exchange flow", kind: "keyword", expect: [EXCHANGE] },
  { query: "spring neap cycle", kind: "keyword", expect: [TIDES] },
  { query: "references", kind: "keyword", expect: [REFERENCES] },
  {
    query: "willapa bay ocean acidification",
    kind: "keyword",
    expect: acidification,
  },
  { query: "observation viewer", kind: "keyword", expect: [OBSERVATIONS] },
  { query: "how the model works", kind: "keyword", expect: [HOW_IT_WORKS] },
  {
    query: "columbia river plume",
    kind: "keyword",
    expect: ["/docs/gallery/salinity_year", SURFACE, HAB_MOVIE, HEATWAVES],
  },
  { query: "phytoplankton", kind: "keyword", expect: phytoplankton },
  { query: "bathymetry", kind: "keyword", expect: [HOW_IT_WORKS] },
  { query: "long term trends", kind: "keyword", expect: [TRENDS] },
  { query: "ADM001", kind: "keyword", expect: [STATIONS] },
  { query: "hood canal lynch cove", kind: "keyword", expect: [STATIONS] },
  {
    query: "surface currents puget sound",
    kind: "keyword",
    // Surface Currents maps the monthly mean flow, Puget Sound included
    expect: ["/docs/forecastmovies/p5_PS_speed_top", CURRENTS],
  },
  { query: "hypoxia tracker", kind: "keyword", expect: [HYPOXIA] },
  { query: "cross-sections", kind: "keyword", expect: [SECTIONS] },
  { query: "monthly mean flow", kind: "keyword", expect: [CURRENTS] },
  { query: "spring bloom timing", kind: "keyword", expect: [BLOOM] },
  {
    query: "parker maccready",
    kind: "keyword",
    expect: ["/", HOW_IT_WORKS, REFERENCES],
  },
  { query: "the blob", kind: "keyword", expect: [HEATWAVES, SURFACE] },
  { query: "ocean forecast", kind: "keyword", expect: [FORECAST] },

  // Misspelt
  {
    query: "salinty puget sound",
    kind: "typo",
    expect: [
      "/docs/highresolutionsubmodels/p5_oly_salt_top",
      "/docs/gallery/salinity_year",
    ],
  },
  { query: "driffters", kind: "typo", expect: drifters },
  {
    query: "Juan de Fucca",
    kind: "typo",
    expect: [HOW_IT_WORKS, HAB_MOVIE, HEATWAVES, REFERENCES, STATIONS],
  },
  { query: "hypoxai", kind: "typo", expect: oxygen },
  { query: "obsevation viewer", kind: "typo", expect: [OBSERVATIONS] },
  { query: "heatwavs", kind: "typo", expect: [HEATWAVES] },
  { query: "phytoplanton bloom", kind: "typo", expect: phytoplankton },
  { query: "tempreature anomaly", kind: "typo", expect: [HEATWAVES] },
  { query: "esturine exchange", kind: "typo", expect: [EXCHANGE] },
  { query: "willapa drfters", kind: "typo", expect: drifters.slice(2) },

  // While still typing
  { query: "hyp", kind: "prefix", expect: oxygen },
  { query: "forec", kind: "prefix", expect: [FORECAST, HAB_MOVIE] },
  { query: "drif", kind: "prefix", expect: drifters },
  { query: "heatw", kind: "prefix", expect: [HEATWAVES] },
  { query: "stat", kind: "prefix", expect: [STATIONS] },
  { query: "salin", kind: "prefix", expect: salinity },

  // Abbreviations and variable names (requirement 2.5)
  { query: "DO", kind: "synonym", expect: oxygen },
  { query: "SST", kind: "synonym", expect: temperature },
  { query: "chl", kind: "synonym", expect: phytoplankton },
  { query: "HAB forecast", kind: "synonym", expect: [HAB_MOVIE, "/"] },
  { query: "NO3", kind: "synonym", expect: [SURFACE, DATA_ACCESS] },
  { query: "bottom DO", kind: "synonym", expect: oxygen },

  // Same meaning, other words
  {
    query: "where does the water go",
    kind: "meaning",
    // Surface Currents shows which way the surface water moves on average
    expect: [...drifters, CURRENTS],
  },
  { query: "low oxygen", kind: "meaning", expect: oxygen },
  {
    query: "how do I download the data",
    kind: "meaning",
    expect: [DATA_ACCESS],
  },
  { query: "why are there two high tides", kind: "meaning", expect: [TIDES] },
  {
    query: "how accurate is the forecast",
    kind: "meaning",
    expect: [HOW_WE_TEST, STATIONS],
  },
  {
    query: "when was the sea hotter than normal",
    kind: "meaning",
    expect: [HEATWAVES],
  },
  {
    query: "does an inlet flush out to sea",
    kind: "meaning",
    expect: [...drifters, EXCHANGE],
  },
  {
    query: "is the sound getting warmer over the decades",
    kind: "meaning",
    expect: [TRENDS],
  },
  {
    query: "moon and sun pulling on the ocean",
    kind: "meaning",
    expect: [TIDES],
  },
  {
    query: "who runs this project",
    kind: "meaning",
    expect: ["/", HOW_IT_WORKS],
  },
  {
    query: "compare the model with measurements",
    kind: "meaning",
    expect: [HOW_WE_TEST, STATIONS],
  },
  {
    query: "river water mixing with seawater",
    kind: "meaning",
    // Cross-sections shows the fresh layer over the salt one along a line
    expect: [EXCHANGE, "/docs/gallery/salinity_year", SECTIONS],
  },
  {
    query: "corrosive water harming oysters",
    kind: "meaning",
    expect: acidification,
  },
  { query: "toxic algae", kind: "meaning", expect: [HAB_MOVIE] },
  { query: "get the raw model files", kind: "meaning", expect: [DATA_ACCESS] },
  {
    query: "how is the simulation built",
    kind: "meaning",
    expect: [HOW_IT_WORKS],
  },
  { query: "papers to cite", kind: "meaning", expect: [REFERENCES] },
  { query: "crabs suffocating", kind: "meaning", expect: oxygen },
  {
    query: "water samples taken at depth",
    kind: "meaning",
    expect: [OBSERVATIONS, HOW_WE_TEST, STATIONS],
  },
  { query: "when do plankton bloom", kind: "meaning", expect: phytoplankton },
  {
    query: "what is the water like deep down",
    kind: "meaning",
    expect: [SECTIONS, OBSERVATIONS, HYPOXIA],
  },
  {
    query: "which direction does the sea move in summer",
    kind: "meaning",
    expect: [CURRENTS],
  },
  {
    query: "is the algae season starting sooner",
    kind: "meaning",
    expect: [BLOOM],
  },
  {
    query: "dead zones on the sea floor",
    kind: "meaning",
    expect: oxygen,
  },
  {
    query: "what will the water be like tomorrow",
    kind: "meaning",
    expect: [FORECAST],
  },
]
