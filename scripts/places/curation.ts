/**
 * The hand-kept list of places the maps name: which features, how
 * prominent each is, and where its label sits. `build-places.ts` joins it
 * with the gazetteers and writes `public/data/places.json`.
 *
 * This list is the source of truth. A gazetteer has thousands of names in
 * the area and puts its point wherever the feature was first described (a
 * bay's mouth, a strait's far end); what makes the labels read like an atlas
 * is choosing few names and placing each in the middle of its water.
 *
 * To tune a label: edit its row, run `pnpm run places:build`, look at a map.
 *
 * Not in this version: Indigenous place names (the specs' "Decisions": that
 * needs consultation first). `aliases` holds alternative English names for
 * search only.
 */

export type PlaceKind =
  | "ocean"
  | "sea"
  | "strait"
  | "sound"
  | "basin"
  | "canal"
  | "inlet"
  | "passage"
  | "channel"
  | "bay"
  | "harbor"
  | "river-mouth"
  | "lake"
  | "bank"
  | "canyon"
  // land, for orientation only: very few, and drawn differently
  | "land"
  | "city"

/**
 * How prominent a place is: 1 is on every map at every zoom, each rank
 * after that appears about one and a half zoom levels later (the zooms are
 * in components/map/deck/place-labels.ts). 0 is never labelled: the place
 * is only there to be found by search.
 */
export type PlaceRank = 0 | 1 | 2 | 3 | 4 | 5

type LngLat = [number, number]

export interface CuratedPlace {
  /** The name on the map. Defaults to the gazetteer's. */
  name: string
  kind: PlaceKind
  rank: PlaceRank
  /**
   * `gnis:<feature id>` (USGS), `cgndb:<id>` (Canada) or `hand` for names
   * no gazetteer has: informal basins, undersea features.
   */
  source: string
  /**
   * Where the label sits, [longitude, latitude]. Without it (and without
   * `axis`) the gazetteer's point is used. Either way the build moves the
   * point to mid-channel if that is close by, and fails if it is on land.
   */
  at?: LngLat
  /**
   * For long, narrow water: two points along its middle. The label lies
   * along the line between them, centred on its midpoint unless `at` is
   * given.
   */
  axis?: [LngLat, LngLat]
  /**
   * The label's angle when there is no `axis`: degrees anticlockwise from
   * east on a north-up map, between -90 and 90 so the text reads left to
   * right.
   */
  angle?: number
  /**
   * `any` where the basemap draws the feature as river or lake water, not
   * as sea (an estuary), so that the build looks for water of any kind.
   */
  water?: "any"
  /** Site zoom a search result opens the map at; by rank when left out */
  zoom?: number
  /** Other names people search for */
  aliases?: string[]
}

const p = (
  name: string,
  kind: PlaceKind,
  rank: PlaceRank,
  source: string,
  rest: Omit<CuratedPlace, "name" | "kind" | "rank" | "source"> = {}
): CuratedPlace => ({ name, kind, rank, source, ...rest })

export const PLACES: CuratedPlace[] = [
  // ── the whole region ──────────────────────────────────────────────────────
  p("Pacific Ocean", "ocean", 1, "gnis:247074", { at: [-125.0, 46.9] }),
  p("Salish Sea", "sea", 0, "gnis:2573411", { at: [-123.0, 48.4], zoom: 8 }),
  p("Strait of Juan de Fuca", "strait", 1, "gnis:1526614", {
    axis: [
      [-124.4, 48.39],
      [-123.4, 48.22],
    ],
    aliases: ["Juan de Fuca Strait"],
  }),
  p("Strait of Georgia", "strait", 1, "cgndb:JAKVY", {
    axis: [
      [-124.25, 49.55],
      [-123.3, 49.03],
    ],
    aliases: ["Georgia Strait", "Gulf of Georgia"],
  }),
  p("Puget Sound", "sound", 1, "gnis:1507653", { at: [-122.46, 47.76] }),
  p("Hood Canal", "canal", 1, "gnis:1520890", {
    axis: [
      [-123.08, 47.47],
      [-122.8, 47.76],
    ],
    aliases: ["Hoods Canal"],
  }),
  p("Vancouver Island", "land", 1, "cgndb:JBRIN", {
    axis: [
      [-125.75, 49.72],
      [-124.35, 48.87],
    ],
  }),
  p("Olympic Peninsula", "land", 1, "gnis:1529903", { at: [-123.75, 47.78] }),

  // ── orientation: a few cities ─────────────────────────────────────────────
  p("Seattle", "city", 2, "gnis:1512650", { at: [-122.325, 47.6] }),
  p("Vancouver", "city", 2, "cgndb:JBRIK", { at: [-123.09, 49.25] }),
  p("Victoria", "city", 2, "cgndb:JBOBQ", { at: [-123.37, 48.45] }),
  p("Tacoma", "city", 3, "gnis:1512713", { at: [-122.44, 47.235] }),
  p("Olympia", "city", 3, "gnis:1533353", { at: [-122.89, 47.02] }),

  // ── Puget Sound: the oceanographic basins (informal, added by hand) ───────
  p("Main Basin", "basin", 2, "hand", {
    at: [-122.44, 47.56],
    aliases: ["Central Basin", "Central Puget Sound"],
  }),
  p("Whidbey Basin", "basin", 2, "hand", { at: [-122.44, 48.08] }),
  p("South Sound", "basin", 2, "hand", {
    at: [-122.69, 47.135],
    aliases: ["South Puget Sound", "Southern Puget Sound"],
  }),

  // ── Admiralty Inlet and the Whidbey Basin ─────────────────────────────────
  p("Admiralty Inlet", "inlet", 2, "gnis:1515733", {
    axis: [
      [-122.675, 48.14],
      [-122.6, 47.98],
    ],
  }),
  p("Possession Sound", "sound", 3, "gnis:1507596", { at: [-122.32, 47.95] }),
  p("Saratoga Passage", "passage", 3, "gnis:1508120", {
    axis: [
      [-122.64, 48.26],
      [-122.5, 48.12],
    ],
  }),
  p("Skagit Bay", "bay", 3, "gnis:1508376"),
  p("Port Susan", "bay", 3, "gnis:1507576", { at: [-122.4, 48.13] }),
  p("Deception Pass", "passage", 4, "gnis:1504381", { at: [-122.645, 48.4065] }),
  p("Holmes Harbor", "harbor", 4, "gnis:1505567", {
    axis: [
      [-122.535, 48.11],
      [-122.53, 48.04],
    ],
  }),
  p("Penn Cove", "bay", 4, "gnis:1507366", { at: [-122.68, 48.228] }),
  p("Crescent Harbor", "harbor", 5, "gnis:1504268"),
  p("Port Gardner", "bay", 4, "gnis:1507568", { at: [-122.25, 47.985] }),
  p("Useless Bay", "bay", 4, "gnis:1509198", { at: [-122.48, 47.975] }),
  p("Mutiny Bay", "bay", 5, "gnis:1506911"),
  p("Port Townsend", "bay", 4, "gnis:1524588", {
    at: [-122.74, 48.09],
    aliases: ["Port Townsend Bay"],
  }),
  p("Kilisut Harbor", "harbor", 5, "gnis:1505975"),
  p("Port Ludlow", "bay", 5, "gnis:1507569"),

  // ── Strait of Juan de Fuca shores ─────────────────────────────────────────
  p("Discovery Bay", "bay", 3, "gnis:1524586", { at: [-122.87, 48.04] }),
  p("Sequim Bay", "bay", 4, "gnis:1531506", { at: [-123.02, 48.06] }),
  p("Dungeness Bay", "bay", 4, "gnis:1519006"),
  p("Port Angeles Harbor", "harbor", 4, "gnis:1524583", {
    at: [-123.42, 48.132],
  }),
  p("Clallam Bay", "bay", 4, "gnis:1517796"),
  p("Neah Bay", "bay", 4, "gnis:1506934"),
  p("Makah Bay", "bay", 4, "gnis:1511533"),
  p("Port San Juan", "bay", 3, "cgndb:JAZUL", { at: [-124.46, 48.545] }),
  p("Sooke Basin", "basin", 4, "cgndb:JBJCV"),
  p("Esquimalt Harbour", "harbor", 5, "cgndb:JASWU"),
  p("Victoria Harbour", "harbor", 5, "cgndb:JBTUU"),

  // ── San Juan and Gulf Islands ─────────────────────────────────────────────
  p("Haro Strait", "strait", 2, "gnis:1509728", {
    axis: [
      [-123.27, 48.66],
      [-123.2, 48.45],
    ],
  }),
  p("Rosario Strait", "strait", 2, "gnis:1507915", {
    axis: [
      [-122.76, 48.65],
      [-122.73, 48.45],
    ],
  }),
  p("Boundary Pass", "passage", 3, "gnis:1509727", {
    axis: [
      [-123.26, 48.765],
      [-122.98, 48.7],
    ],
  }),
  p("San Juan Channel", "channel", 3, "gnis:1508076", {
    axis: [
      [-123.035, 48.62],
      [-122.975, 48.5],
    ],
  }),
  p("President Channel", "channel", 4, "gnis:1507625", {
    axis: [
      [-123.07, 48.7],
      [-122.97, 48.655],
    ],
  }),
  p("Spieden Channel", "channel", 5, "gnis:1508590"),
  p("Middle Channel", "channel", 5, "gnis:1506654", {
    aliases: ["Cattle Pass"],
  }),
  p("Griffin Bay", "bay", 4, "gnis:1505299"),
  p("Friday Harbor", "harbor", 5, "gnis:1505050"),
  p("Roche Harbor", "harbor", 5, "gnis:1507839"),
  p("Upright Channel", "channel", 5, "gnis:1509196"),
  p("Lopez Sound", "sound", 4, "gnis:1506314"),
  p("East Sound", "sound", 4, "gnis:1504655", {
    axis: [
      [-122.9, 48.68],
      [-122.86, 48.61],
    ],
  }),
  p("West Sound", "sound", 5, "gnis:1509428"),
  p("Thatcher Pass", "passage", 5, "gnis:1508959"),
  p("Bellingham Channel", "channel", 4, "gnis:1503293", {
    axis: [
      [-122.69, 48.6],
      [-122.66, 48.53],
    ],
  }),
  p("Guemes Channel", "channel", 4, "gnis:1530916", {
    axis: [
      [-122.67, 48.523],
      [-122.6, 48.52],
    ],
  }),
  p("Bellingham Bay", "bay", 3, "gnis:1503292", { at: [-122.56, 48.7] }),
  p("Samish Bay", "bay", 4, "gnis:1525399", { at: [-122.52, 48.6] }),
  p("Padilla Bay", "bay", 3, "gnis:1524138", { at: [-122.53, 48.52] }),
  p("Fidalgo Bay", "bay", 5, "gnis:1504864"),
  p("Burrows Bay", "bay", 5, "gnis:1503670"),
  p("Lummi Bay", "bay", 5, "gnis:1506377"),
  p("Birch Bay", "bay", 4, "gnis:1503380"),
  p("Semiahmoo Bay", "bay", 4, "gnis:1508217", { at: [-122.83, 49.0] }),
  p("Boundary Bay", "bay", 3, "cgndb:JAAZN", { at: [-122.96, 49.02] }),
  p("Active Pass", "passage", 4, "cgndb:JAAMB"),
  p("Swanson Channel", "channel", 4, "cgndb:JBDQK"),
  p("Plumper Sound", "sound", 5, "cgndb:JDAZD"),
  p("Trincomali Channel", "channel", 4, "cgndb:JBOXA", {
    axis: [
      [-123.6, 49.0],
      [-123.45, 48.88],
    ],
  }),
  p("Stuart Channel", "channel", 4, "cgndb:JAPMZ", {
    axis: [
      [-123.74, 49.05],
      [-123.68, 48.93],
    ],
  }),
  p("Satellite Channel", "channel", 4, "cgndb:JBEPI"),
  p("Sansum Narrows", "passage", 5, "cgndb:JAZUS"),
  p("Cowichan Bay", "bay", 4, "cgndb:JAHKY"),
  p("Saanich Inlet", "inlet", 3, "cgndb:JAXMG", {
    axis: [
      [-123.52, 48.68],
      [-123.49, 48.56],
    ],
  }),

  // ── Main Basin ────────────────────────────────────────────────────────────
  p("Elliott Bay", "bay", 3, "gnis:1504730", { at: [-122.385, 47.61] }),
  p("Shilshole Bay", "bay", 5, "gnis:1508304"),
  p("Lake Washington", "lake", 3, "gnis:1531534", {
    axis: [
      [-122.26, 47.7],
      [-122.25, 47.56],
    ],
  }),
  p("Port Madison", "bay", 4, "gnis:1507570", { at: [-122.5, 47.735] }),
  p("Agate Passage", "passage", 5, "gnis:1502949"),
  p("Liberty Bay", "bay", 5, "gnis:1506146"),
  p("Port Orchard", "passage", 4, "gnis:1507575", {
    axis: [
      [-122.6, 47.69],
      [-122.59, 47.62],
    ],
  }),
  p("Dyes Inlet", "inlet", 4, "gnis:1533036", { at: [-122.69, 47.62] }),
  p("Sinclair Inlet", "inlet", 4, "gnis:1508363", {
    axis: [
      [-122.68, 47.54],
      [-122.61, 47.56],
    ],
  }),
  p("Rich Passage", "passage", 4, "gnis:1507795"),
  p("Eagle Harbor", "harbor", 5, "gnis:1504612"),
  p("Colvos Passage", "passage", 3, "gnis:1504091", {
    axis: [
      [-122.53, 47.5],
      [-122.53, 47.37],
    ],
    aliases: ["West Passage"],
  }),
  p("East Passage", "passage", 4, "gnis:1510239", {
    axis: [
      [-122.4, 47.47],
      [-122.38, 47.36],
    ],
  }),
  p("Quartermaster Harbor", "harbor", 4, "gnis:1507669"),
  p("Dalco Passage", "passage", 5, "gnis:1510396"),
  p("Commencement Bay", "bay", 3, "gnis:1504096", { at: [-122.455, 47.29] }),
  p("Gig Harbor", "harbor", 5, "gnis:1505127"),
  p("Tacoma Narrows", "passage", 3, "gnis:1514657", {
    axis: [
      [-122.553, 47.31],
      [-122.548, 47.25],
    ],
    aliases: ["The Narrows"],
  }),

  // ── South Sound ───────────────────────────────────────────────────────────
  p("Carr Inlet", "inlet", 3, "gnis:1503821", {
    axis: [
      [-122.74, 47.325],
      [-122.66, 47.245],
    ],
  }),
  p("Henderson Bay", "bay", 5, "gnis:1505463"),
  p("Wollochet Bay", "bay", 5, "gnis:1509607"),
  p("Case Inlet", "inlet", 3, "gnis:1503843", {
    axis: [
      [-122.845, 47.32],
      [-122.835, 47.2],
    ],
  }),
  p("Nisqually Reach", "passage", 4, "gnis:1506996", {
    axis: [
      [-122.8, 47.165],
      [-122.74, 47.135],
    ],
  }),
  p("Balch Passage", "passage", 5, "gnis:1503138"),
  p("Drayton Passage", "passage", 5, "gnis:1504540"),
  p("Henderson Inlet", "inlet", 4, "gnis:1505464", {
    axis: [
      [-122.84, 47.155],
      [-122.83, 47.1],
    ],
  }),
  p("Dana Passage", "passage", 5, "gnis:1504317"),
  p("Budd Inlet", "inlet", 4, "gnis:1503625", {
    axis: [
      [-122.92, 47.14],
      [-122.905, 47.07],
    ],
  }),
  p("Eld Inlet", "inlet", 4, "gnis:1513271", {
    at: [-122.972, 47.1],
    axis: [
      [-123.005, 47.075],
      [-122.955, 47.135],
    ],
  }),
  p("Totten Inlet", "inlet", 4, "gnis:1527320", {
    axis: [
      [-123.03, 47.13],
      [-122.95, 47.19],
    ],
  }),
  p("Little Skookum Inlet", "inlet", 5, "gnis:1525877"),
  p("Hammersley Inlet", "inlet", 4, "gnis:1520488", {
    axis: [
      [-123.05, 47.205],
      [-122.95, 47.205],
    ],
  }),
  p("Oakland Bay", "bay", 5, "gnis:1523960"),
  p("Pickering Passage", "passage", 4, "gnis:1507407", {
    axis: [
      [-122.905, 47.3],
      [-122.93, 47.235],
    ],
  }),
  p("Peale Passage", "passage", 5, "gnis:1507343"),
  p("Squaxin Passage", "passage", 5, "gnis:1508672"),

  // ── Hood Canal ────────────────────────────────────────────────────────────
  p("Port Gamble", "bay", 4, "gnis:1507566"),
  p("Dabob Bay", "bay", 3, "gnis:1518446", {
    axis: [
      [-122.86, 47.68],
      [-122.82, 47.8],
    ],
  }),
  p("Quilcene Bay", "bay", 4, "gnis:1524769"),
  p("The Great Bend", "passage", 4, "gnis:1527035", { at: [-123.1, 47.365] }),
  p("Annas Bay", "bay", 5, "gnis:1515910"),
  p("Lynch Cove", "bay", 3, "gnis:1522603", { at: [-122.87, 47.425] }),

  // ── outer coast: Washington and Oregon ────────────────────────────────────
  p("Grays Harbor", "harbor", 2, "gnis:1505249", { at: [-124.02, 46.95] }),
  p("North Bay", "bay", 4, "gnis:1507015"),
  p("South Bay", "bay", 4, "gnis:1508503"),
  p("Willapa Bay", "bay", 2, "gnis:1531192", {
    at: [-123.97, 46.62],
    aliases: ["Shoalwater Bay"],
  }),
  p("Nahcotta Channel", "channel", 4, "gnis:1506924", {
    axis: [
      [-124.02, 46.58],
      [-124.015, 46.48],
    ],
  }),
  p("Columbia River", "river-mouth", 2, "gnis:1140014", {
    axis: [
      [-124.02, 46.255],
      [-123.8, 46.225],
    ],
    aliases: ["Columbia River mouth", "Columbia River estuary"],
  }),
  p("Baker Bay", "bay", 3, "gnis:1533028", { at: [-123.99, 46.285] }),
  p("Youngs Bay", "bay", 4, "gnis:1129394"),
  p("Grays Bay", "bay", 4, "gnis:1505248"),
  p("Nehalem Bay", "bay", 4, "gnis:1124638", { water: "any" }),
  p("Tillamook Bay", "bay", 3, "gnis:1151221"),
  p("Netarts Bay", "bay", 4, "gnis:1146793"),

  // ── the shelf: undersea features, placed by hand from the bathymetry ──────
  p("Juan de Fuca Canyon", "canyon", 3, "hand", {
    axis: [
      [-125.3, 48.02],
      [-124.92, 48.32],
    ],
  }),
  p("Swiftsure Bank", "bank", 3, "hand", { at: [-124.95, 48.55] }),
  p("La Pérouse Bank", "bank", 3, "hand", {
    at: [-125.8, 48.75],
    aliases: ["La Perouse Bank"],
  }),
  p("Quinault Canyon", "canyon", 3, "hand", { at: [-124.95, 47.33] }),
  p("Astoria Canyon", "canyon", 3, "hand", { at: [-124.55, 46.25] }),

  // ── Strait of Georgia and the mainland inlets ─────────────────────────────
  p("Fraser River", "river-mouth", 2, "cgndb:JCLQU", {
    aliases: ["Fraser River mouth"],
  }),
  p("Burrard Inlet", "inlet", 3, "cgndb:JDATF", { at: [-123.22, 49.315] }),
  p("English Bay", "bay", 4, "cgndb:JARTH"),
  p("Vancouver Harbour", "harbor", 4, "cgndb:JBRIM"),
  p("Indian Arm", "inlet", 4, "cgndb:JACLZ"),
  p("Howe Sound", "sound", 2, "cgndb:JBANY", { at: [-123.27, 49.47] }),
  p("Sechelt Inlet", "inlet", 4, "cgndb:JBGFI"),
  p("Jervis Inlet", "inlet", 2, "cgndb:JARXV"),
  p("Malaspina Strait", "strait", 3, "cgndb:JAIKT", {
    axis: [
      [-124.45, 49.75],
      [-124.05, 49.56],
    ],
  }),
  p("Sabine Channel", "channel", 4, "cgndb:JAXMS"),
  p("Baynes Sound", "sound", 4, "cgndb:JAWHO"),
  p("Nanaimo Harbour", "harbor", 4, "cgndb:JAQAN"),
  p("Desolation Sound", "sound", 2, "cgndb:JAZZM"),
  p("Toba Inlet", "inlet", 3, "cgndb:JBJNE"),
  p("Bute Inlet", "inlet", 2, "cgndb:JCTAV"),
  p("Sutil Channel", "channel", 4, "cgndb:JAZCX"),
  p("Discovery Passage", "passage", 3, "cgndb:JBEZC"),
  p("Cordero Channel", "channel", 4, "cgndb:JAXHW"),
  p("Loughborough Inlet", "inlet", 4, "cgndb:JATDF"),
  p("Johnstone Strait", "strait", 2, "cgndb:JAVLG", { angle: -8 }),
  p("Knight Inlet", "inlet", 2, "cgndb:JAJWU"),
  p("Queen Charlotte Strait", "strait", 2, "cgndb:JBWQJ", {
    axis: [
      [-127.6, 50.95],
      [-126.85, 50.72],
    ],
  }),

  // ── west coast of Vancouver Island ────────────────────────────────────────
  p("Barkley Sound", "sound", 2, "cgndb:JATTD", { at: [-125.25, 48.9] }),
  p("Imperial Eagle Channel", "channel", 4, "cgndb:JACLI"),
  p("Trevor Channel", "channel", 4, "cgndb:JBOVU"),
  p("Loudoun Channel", "channel", 4, "cgndb:JATDE"),
  p("Alberni Inlet", "inlet", 3, "cgndb:JABKO"),
  p("Clayoquot Sound", "sound", 2, "cgndb:JADRA"),
  p("Tofino Inlet", "inlet", 4, "cgndb:JBLHK"),
  p("Sydney Inlet", "inlet", 4, "cgndb:JBDSS"),
  p("Nootka Sound", "sound", 2, "cgndb:JBEHI"),
  p("Muchalat Inlet", "inlet", 3, "cgndb:JAOPH"),
  p("Tahsis Inlet", "inlet", 4, "cgndb:JBDWS"),
  p("Esperanza Inlet", "inlet", 3, "cgndb:JDATS"),
  p("Kyuquot Sound", "sound", 2, "cgndb:JCUKU"),
  p("Quatsino Sound", "sound", 2, "cgndb:JBWQH"),
  p("Holberg Inlet", "inlet", 4, "cgndb:JBWIC"),
]
