# Visualizations: requirements

New interactive pages, drawn from the "Ideas for future visualizations" comment on
PR #102 and from the goal of replacing the site's embedded movies with interactive
maps. The two pages in PR #102 itself (Marine Heatwaves, Daily Ocean Surface
Explorer) are not covered here.

## 0. Requirements common to every page

Interaction:

1. **Scrubbing is immediate.** Once a page has loaded its time range, dragging the
   time slider updates the map on the next animation frame (16 ms at 60 Hz), with no
   network request in the path.
2. **Playback is smooth.** Playback blends between stored time steps, so motion is
   continuous at the display's refresh rate. It never looks like a stepped slideshow.
   Target 60 fps on a mid-range laptop and 30 fps on a recent phone.
3. **Controls answer at once.** Changing variable, colour range, depth, or theme
   shows the result within 100 ms when the data is in memory, and shows a loading
   state on the affected element only (not the whole page) when it is not.
4. **One clock.** A page has one current time. The map, the chart's time cursor and
   all readouts follow it. Clicking the chart sets the time.
5. **Hover reads values.** Hovering (or tapping) water shows the value, unit, place
   and time at that point.
6. **Keyboard.** Left/right step time, space toggles play, and every control is
   reachable by tab.

Content:

7. **Linkable.** Variable, time, depth, pins, selected site and camera are in the
   URL. Opening the link restores the view.
8. **Legend always visible.** Variable name, unit and colour scale are on screen with
   the map at all times, in both themes.
9. **Colour.** Sequential ramps for magnitudes, diverging for anomalies; ramps are
   colour-blind safe; nothing is told apart by hue alone.
10. **Caveats beside the numbers.** Where the Data Access page records a model bias
    (bottom oxygen low, TIC high), the same note appears next to the affected values.
11. **Forecast time is explicit.** Pages showing a forecast state when it was made
    and which hours are forecast versus hindcast. A stale forecast (older than 36 h)
    is flagged.
12. **Fails softly.** If data is missing, the page says what is missing and keeps the
    rest working.

Delivery:

13. First meaningful map within 2 s on a 20 Mbit/s connection; the full time range
    usable within 6 s.
14. Layout follows the map-page layout in the `design-system` spec: map, time
    controls, linked chart, short explanation.
15. Land is drawn above the data and place labels are available (see `map-layers`).

## 1. Forecast explorer (replaces the forecast movies)

**Story.** As a visitor, I want to explore today's forecast by dragging through time,
zooming in on my bay and reading values, instead of watching a fixed movie.

Today, 12 pages embed `P1_*.mp4` movies from `s3.kopah.uw.edu/liveocean-web`:

| Region | Variables shown today |
| --- | --- |
| Full domain | bottom oxygen; surface salinity with HAB/"Phab" overlay |
| North shelf | bottom oxygen |
| Puget Sound | surface speed, surface temperature |
| South Puget Sound | surface temperature, surface salinity |
| Willapa & Grays | surface temperature, salinity, speed; aragonite saturation top and bottom |

Acceptance criteria:

1. One explorer component serves every region and variable above. Each existing docs
   page keeps its URL and text and shows the explorer preset to its region and
   variable in place of the movie.
2. The viewer can switch variable and region within the explorer without leaving the
   page; the URL updates.
3. The time range matches the movie it replaces (the full forecast, hourly), and the
   slider shows local date and time, with "now" marked.
4. All of section 0 applies. In particular the whole forecast for the selected
   variable is in memory after load, so scrubbing never fetches.
5. The viewer can pin up to three points and see their forecast as a time series,
   with the time cursor linked to the map. Preset sites (for example shellfish
   growing areas, NANOOS stations, the existing `/interactive/stations` list) can be
   picked from a list.
6. For current speed, direction is shown (see section 2), not only magnitude.
7. For variables with a meaningful threshold (oxygen 2 mg/L, aragonite saturation 1),
   the threshold is drawn as a contour and marked on the legend and chart.
8. The explorer can show drifters from the existing drifter pages as an optional
   layer on the same clock.
9. Until a region/variable pair reaches parity, its page keeps the movie. After
   parity, the movie stays available as a "Download movie" link.
10. Download size for one variable over the full forecast is under 8 MB.

## 2. Animated currents

**Story.** As a visitor, I want to see which way the water is moving and how fast, as
flowing particles I can zoom into, so tidal exchange and plumes are visible at a
glance.

Acceptance criteria:

1. Surface currents are drawn as moving particles with short trails; colour or
   brightness encodes speed, with a legend.
2. Particles move at 60 fps and keep moving while the viewer pans and zooms; density
   stays even at every zoom (particles respawn within the visible water).
3. Particle count adapts to the device so criterion 0.2 holds; a "reduce motion"
   system setting replaces particles with static arrows.
4. Particles never cross land.
5. Hover shows speed and compass direction.
6. Version 1 uses monthly mean and monthly climatology surface currents with a month
   slider. Version 2 uses the hourly forecast on the forecast explorer's clock, where
   particle speed follows the time step shown.
7. Can be layered over a coloured field (for example salinity) at reduced particle
   contrast.
8. Later: a depth selector.

## 3. Cross-sections and depth

**Story.** As a student, I want to slice the water along a line and see depth versus
distance, so I can see deep salty water flowing in under fresher water flowing out.

Acceptance criteria:

1. Preset section lines: Juan de Fuca → Admiralty Inlet → Main Basin → South Sound;
   Hood Canal; a shelf line off the Columbia River. Each is drawn on the map and
   selectable.
2. The section panel shows depth (y) against distance along the line (x), coloured by
   temperature, salinity or oxygen, with the seabed drawn as solid ground and place
   names along the top axis.
3. Hovering the section shows value, depth and distance, and marks the matching
   point on the map; hovering the line on the map marks the matching column in the
   section.
4. A month slider steps through the monthly means; a toggle switches between a
   specific year-month and the climatological month, and shows the difference.
5. Along-section velocity can be overlaid as arrows or contours to show the exchange
   flow, and the page links to the *Estuarine Exchange Flow* background page.
6. Depth slider (separate control on map pages using monthly 3-D data): choose a
   depth from the surface to the bottom; the map shows the variable at that depth,
   with areas shallower than the chosen depth shown as no data.
7. Later: the viewer draws their own line by clicking two or more points.

## 4. Hypoxia tracker

**Story.** As a visitor, I want to see where and when bottom water runs low on
oxygen, so I can understand seasonal hypoxia in Hood Canal and on the shelf.

Acceptance criteria:

1. Map of bottom oxygen by month, with the area below 2 mg/L outlined and optionally
   hatched. The threshold can be switched among 2, 3 and 5 mg/L.
2. A chart of low-oxygen area (km²) by month for a chosen region, 2013–2024, with the
   time cursor linked to the map. Years can be overlaid to compare seasons.
3. Region picker: whole domain, WA/OR shelf, Hood Canal, Puget Sound, Strait of
   Georgia.
4. The low-bias caveat from the Data Access page is shown beside the chart and the
   legend at all times.
5. Monthly data for all years is loaded up front (section 0.1).

## 5. Spring bloom timing

**Story.** As a visitor, I want to see when the spring phytoplankton bloom starts each
year and whether it is getting earlier.

Acceptance criteria:

1. Map of bloom start date (day of year) per cell for a chosen year, on a cyclic or
   sequential date colour scale, with a year selector.
2. A chart of start date by year for each region, with a trend line and its
   uncertainty stated in words.
3. The definition of "bloom start" is stated on the page (for example first day
   surface phytoplankton exceeds 5% above the annual median for 3 consecutive days)
   and is the same in the map and the chart.
4. Clicking a cell shows that cell's daily phytoplankton series for the year with
   the detected start date marked.
5. Cells with no detectable bloom are shown as no data, not as day 0.

## Later candidates (not specified yet)

- Gallery movies (`superplot_salt/oxygen/chl.mp4`): year-long map + time series; the
  Daily Ocean Surface Explorer in PR #102 largely replaces these.
- Tides page movies (tractive force, M2, sea surface height): small interactive
  diagrams; each is its own design problem.
- Compare two times (swipe or difference), model versus observations, ocean
  acidification (held until the TIC bias is handled).

## Open questions

1. **Who produces forecast frames each day?** The movies come from the LiveOcean
   post-processing on the UW side. The explorer needs the same forecast as data
   frames. Options are in `design.md`; this needs a conversation with the model
   maintainers and is the main blocker for section 1.
2. Which preset sites matter most for the forecast explorer's point forecasts?
3. Is hourly forecast data available for currents (u, v) at the surface in the same
   files as the other variables?
4. Is the "Phab" HAB overlay data available, or only the rendered movie?
5. Which threshold definitions should be used for bloom start?
