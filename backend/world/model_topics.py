"""What there is to explain about the numbers on the pages: one note for each
topic (models.ModelNote), written by `manage.py explain_model` from the code
and looked up by the assistant (ask/how.py)."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Topic:
    # For the assistant, to choose by
    about: str
    # What the note has to answer
    questions: str
    # Where to begin reading, in the cloned repositories
    start: tuple[str, ...]
    # The map's layers (ask/scenes.py) and the assistant's tools it explains
    covers: tuple[str, ...] = ()


BIO = ("LO_roms_user/x11b/fennel.h", "LO_roms_user/x4b/fennel.h",
       "LO/dot_in/cas7_t2_x11b/bio_Fennel_BLANK.in", "LO/dot_in/cas7_t0_x4b/bio_Fennel_BLANK.in")
SITE = "oceanography-website-demo/backend/"

TOPICS = {
    "overview": Topic(
        "the model as a whole: grid, layers, time step, what drives it, the daily run",
        "What is solved, on what grid (horizontal cell sizes, number of layers and how they are "
        "spread), with what time step. What forces it. How a day's three-day forecast is started "
        "and run. The nested finer models and which water each covers.",
        ("LO/README.md", "LO/dot_in/README.md", "LO/dot_in/cas7_t2_x11b", "LO_roms_user/x11b/x11b.h",
         "LO/driver/crontabs", "LO/pgrid/gfun_user.py"),
        ("grid", "water_report", "notable_now", "list_data")),
    "places": Topic(
        "how the model treats different places: inlets, the Sound, the coast, the bays, the ocean",
        "What the same model does differently from one kind of place to another, and why: narrow "
        "inlets and tidal flats, Puget Sound and Hood Canal, the wider Salish Sea, the shelf and "
        "canyons, the Columbia, Willapa Bay and Grays Harbor, the open ocean and the model's edge. "
        "How large its cells are in each, which have a finer model of their own and what that "
        "adds, where tidal flats fall dry, where settings differ by area, where things are pulled "
        "toward another model, and what is the same everywhere.",
        ("LO/pgrid/gfun_user.py", "LO_roms_user/x11b/fennel.h", "LO_roms_user/x4b/fennel.h",
         "LO_roms_user/xn11b", "LO/dot_in/wgh2_t2_xn11b", "LO/dot_in/oly2_t2_xn11b",
         "LO/forcing/ocnG01", "LO/forcing/ocnN", "LO/forcing/trapsN00"),
        ("place", "find_place")),
    "temperature": Topic(
        "water temperature",
        "How temperature is stepped forward: movement and mixing, and the heat through the surface "
        "(sun, long wave, evaporation, sensible heat: which are computed by the model's bulk "
        "formulas and which come from the weather model). How deep sunlight warms. What rivers and "
        "the open boundary bring.",
        ("LO_roms_user/x11b/x11b.h", "LO/dot_in/cas7_t2_x11b/BLANK.in", "LO/forcing/atm02",
         "LO/forcing/ocnG01", "LO/forcing/trapsN00"),
        ("temp", "forecast_conditions", "rank_waters_now")),
    "salinity": Topic(
        "salinity",
        "How salinity is stepped forward: rivers and where their fresh water enters, rain and "
        "evaporation, the open boundary, the tides' mixing, and which advection scheme is used.",
        ("LO_roms_user/x11b/x11b.h", "LO/dot_in/cas7_t2_x11b/BLANK.in", "LO/forcing/trapsN00",
         "LO/forcing/ocnG01"),
        ("salt",)),
    "oxygen": Topic(
        "dissolved oxygen, also at the sea floor",
        "Every source and sink of oxygen in the biology code: photosynthesis (on nitrate and on "
        "ammonium), nitrification, respiration and remineralisation, the sediment, and exchange "
        "with the air (the formulas for saturation and transfer). What sets it at the open "
        "boundary and in rivers.",
        (*BIO, "LO/forcing/ocnG01", "LO/forcing/trapsN00"),
        ("oxygen",)),
    "phytoplankton": Topic(
        "phytoplankton, zooplankton and detritus",
        "The growth of phytoplankton (light, nitrate, ammonium, with the formulas and the values "
        "used), its losses (grazing, mortality, sinking, clumping), how zooplankton and detritus "
        "follow, how light fades with depth and where it fades faster, and the unit (nitrogen, not "
        "chlorophyll).",
        BIO, ("phytoplankton",)),
    "nitrate": Topic(
        "nitrate and ammonium",
        "What takes nitrate up and what makes it: uptake, nitrification, remineralisation, loss in "
        "the sediment and burial, and what rivers, wastewater plants and the open boundary bring. "
        "How ammonium takes part.",
        (*BIO, "LO/forcing/trapsN00", "LO/forcing/ocnG01"),
        ("NO3",)),
    "acidity": Topic(
        "pH and aragonite saturation (ocean acidification), DIC and alkalinity",
        "How the model carries dissolved inorganic carbon and alkalinity (sources, sinks, exchange "
        "with the air and the carbon dioxide in it), and how pH and aragonite saturation are "
        "worked out from them after the run, with which library and which inputs.",
        (*BIO, "LO/post/layers1/make_layers.py", "LO/lo_tools/lo_tools", "LO/forcing/ocnG01"),
        ("PH", "ARAG")),
    "tide": Topic(
        "the height of the water: tide and sea level",
        "How the tide gets in at the open boundary (constituents, their source, nodal corrections), "
        "whether the tidal pull on the water itself is included, how wind, rivers and the ocean's "
        "own level add to it, whether air pressure does, how sea level is found in the fast time "
        "step, and what zero is.",
        ("LO/forcing/tide01", "LO/forcing/tide00", "LO/forcing/ocnG01",
         "LO/dot_in/cas7_t2_x11b/BLANK.in", "LO_roms_user/x11b/x11b.h", "LO/post/surface1",
         SITE + "oceanpipe/moorings.py"),
        ("tide", "tide_forecast")),
    "currents": Topic(
        "currents, water speed and mixing",
        "The equations for momentum in short, what drives the flow, friction at the sea floor, the "
        "turbulence closure and advection schemes with their settings, and flooding and drying of "
        "tidal flats: in which of the models.",
        ("LO_roms_user/x11b/x11b.h", "LO_roms_user/x4b/x4b.h", "LO_roms_user/xn11b/xn11b.h",
         "LO/dot_in/cas7_t2_x11b/BLANK.in", "LO/dot_in/cas7_t0_x4b/BLANK.in"),
        ("water_speed",)),
    "drifters": Topic(
        "simulated drifters: where they are released and how they are moved",
        "How the particle tracker moves a drifter (which velocities, interpolation, time step, "
        "scheme, whether it stays at the surface, whether wind pushes it, whether there is random "
        "motion), what happens at the shore, and where, when and how many are released for Puget "
        "Sound and for Willapa Bay with Grays Harbor.",
        ("LO/tracker2", "LO/post/drifters2", "LO/post/drifters_wgh", SITE + "world/archive.py"),
        ("drifters", "arriving", "drifter", "drifters_released_near", "drifters_released_in",
         "drifters_arriving_in", "drifters_arriving_near", "drift_from_now", "find_drifters",
         "compare_waters")),
    "rivers": Topic(
        "rivers and wastewater plants in the model",
        "Follow a river from the land to the map. Where its flow, temperature, nutrients, oxygen "
        "and carbon come from in a forecast (gauges, river forecasts, averages of past years) and "
        "what happens when a source is missing. How large rivers, small rivers and wastewater "
        "plants are treated differently. In which cells and at which depths each enters, how its "
        "channel is made in the grid, and whether its water can be told apart afterwards. How "
        "many there are, if the code says so.",
        ("LO/forcing/trapsN00", "LO/forcing/trapsF00", "LO/pre", "LO/traps_notes",
         "LO/pgrid")),
    "weather": Topic(
        "wind and the other weather that drives the model",
        "Which weather model, its grids and how they are combined, which fields are taken, how "
        "often, any corrections, and how wind becomes stress on the water.",
        ("LO/forcing/atm02", "LO/forcing/atm00", "LO_roms_user/x11b/x11b.h",
         SITE + "oceanpipe/moorings.py")),
    "open_ocean": Topic(
        "what comes in from the open Pacific at the model's edge",
        "Which global ocean model gives temperature, salinity, currents and sea level, how it is "
        "filtered and interpolated, how nitrate, oxygen, carbon and alkalinity are made for it, "
        "and how strongly and how far in the model is pulled toward it.",
        ("LO/forcing/ocnG01", "LO/forcing/ocn03", "LO/dot_in/cas7_t2_x11b/BLANK.in", "LO/pgrid")),
    "sea_floor": Topic(
        "depth, the sea floor and the shape of the coast in the model",
        "Which depth surveys go into the grid and in what order, how it is smoothed and why, the "
        "least depth, what was changed by hand, and how the website draws it.",
        ("LO/pgrid", "LO/pre", SITE + "oceanpipe/hypoxia.py", SITE + "world/ask/fields.py"),
        ("depth", "sea_floor")),
    "levels": Topic(
        "how the maps are made from the model's output: surface, depths, bottom, hours, days",
        "How the surface, the fixed depths and the bottom are taken from the model's layers, how "
        "often, how this website stores them (rounding), how an average over a named water is "
        "made, and what differs between the forecast's hours and the record's daily and monthly "
        "values.",
        ("LO/post/layers1", "LO/post/surface1", SITE + "oceanpipe/forecast.py",
         SITE + "oceanpipe/common.py", SITE + "oceanpipe/surface.py", SITE + "world/ask/fields.py"),
        ("ocean_history",)),
    "plumes": Topic(
        "river plumes as marked on the map",
        "How this website finds a plume in the surface salinity, the limits it uses, how it is put "
        "down to a river, and why that is an estimate.",
        (SITE + "world/ask/plumes.py", SITE + "world/ask/rivers.py", SITE + "world/ask/outlines.py"),
        ("plumes", "river_plumes")),
    "usual": Topic(
        "how usual something is: comparison with 2013-2024, normals, marine heatwaves",
        "How this website ranks the forecast against the same season of the record, which days "
        "count, what is not compared and why, how the normal temperature and the monthly anomaly "
        "are made.",
        (SITE + "oceanpipe/digest.py", SITE + "oceanpipe/outlook.py", SITE + "oceanpipe/README.md",
         SITE + "oceanpipe/sst_anomaly.py", SITE + "world/ask/tools.py"),
        ("how_usual", "monthly_history", "normal_temperature")),
    "low_oxygen_area": Topic(
        "the area of sea floor low in oxygen",
        "How this website works out the area below each limit, from which layer and which means, "
        "and in which region.",
        (SITE + "oceanpipe/hypoxia.py",), ("low_oxygen_area",)),
    "bloom": Topic(
        "the date of the spring bloom",
        "How this website finds the day the bloom begins in a water and when it gives none.",
        (SITE + "oceanpipe/bloom.py", SITE + "world/ask/tools.py"), ("bloom_start",)),
    "sections": Topic(
        "cross-sections through the water, and the monthly mean currents",
        "How this website makes the cross-sections (stations, layers, their depths from the "
        "model's formula) and the monthly mean surface currents, and what a monthly mean hides.",
        (SITE + "oceanpipe/sections.py", SITE + "oceanpipe/currents.py"),
        ("depth_profile", "section", "cross_section")),
    "samples": Topic(
        "real samples beside the model, and how far off the model is",
        "How LiveOcean gathers bottle and CTD casts and takes the model's value at the same place, "
        "depth and time, from which run, and how this website shows them and sums up the error.",
        ("LO/obs", "LO/obsmod", "LO/extract/cast", "oceanography-website-demo/scripts/samples",
         "oceanography-website-demo/scripts/model-check", SITE + "world/ask/samples.py"),
        ("samples", "sample", "real_samples", "samples_against_model", "model_accuracy",
         "live_buoys")),
}
