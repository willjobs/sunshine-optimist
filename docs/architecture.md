# Architecture

Sunshine Optimist is a static, single-page web app that runs entirely in the browser. It uses ES modules with no build step.

## Directory Structure

```
scripts/
├── app.js                      # Orchestrator: event wiring, controller coordination
├── controllers/
│   ├── date-controller.js      # Date picker state and commit handling
│   ├── location-controller.js  # City search, geolocation, results
│   ├── milestone-explorer-controller.js # In-place city milestone discovery
│   ├── daylight-controller.js  # Sun calculations, milestones, stats
│   └── optimistic-controller.js # Message selection and rotation
├── data/
│   └── major-cities.js         # 100 major world cities for milestone scanning
├── state/
│   └── app-state.js            # Centralized state management
├── ui/
│   ├── confetti-ui.js          # Confetti animation for milestones
│   ├── message-ui.js           # Optimistic message rotation
│   ├── milestone-ui.js         # Milestone card rendering
│   ├── share-modal-ui.js       # Share modal functionality
│   ├── story-image-ui.js       # Instagram story image generation (Canvas)
│   ├── sun-switch-ui.js        # Sunrise/Sunset switch: selection, seconds, persistence
│   └── tooltip-ui.js           # Delta tooltip behavior
├── services/
│   ├── geocoding-service.js    # Open-Meteo API for city search
│   ├── milestone-scanner-service.js # Scans major cities for today's milestones
│   ├── seasonal-insights-service.js # Winter context, daylight intervals, comparable rates
│   ├── reverse-geocode-service.js # BigDataCloud API for coords to place name
│   └── storage-service.js      # localStorage abstraction
├── formatters/
│   └── formatters.js           # All formatting functions
├── utils/
│   ├── astronomy-utils.js      # Astronomy Engine wrapper with caching
│   ├── date-utils.js           # Date/time utilities with cached formatters
│   ├── location-utils.js       # Location formatting and filtering
│   ├── dom-utils.js            # Basic DOM helpers
│   └── utils.js                # General utilities
├── messages.js                 # Optimistic message templates
└── milestones.js               # Milestone definitions

sw.js                           # Service worker for offline support
manifest.webmanifest            # PWA manifest
```

## State Management

All application state is centralized in `scripts/state/app-state.js`:

- **Location state**: Search results, active location, user coordinates, recent locations
- **Date state**: Live vs custom date, commit timeout
- **Milestone state**: Upcoming milestones, current index, timezone
- **Optimistic message state**: Rotation interval, current index
- **Sunrise/Sunset switch state**: Selected side, whether it shows seconds
- **Share state**: Snapshot, modal snapshot, privacy preference, share mode, last generated canvas
- **Reverse geocode state**: Cache, in-flight promise

State is accessed through exported getter/setter functions.

## Key Flows

### Location Selection

1. Typing in the search field triggers Open-Meteo geocoding
2. Results are grouped into matches and nearby results, with optional region token filtering
3. If geolocation is allowed, results are biased by distance
4. Recent and last-active locations are stored in localStorage
5. For "Current Location", the app reverse-geocodes via BigDataCloud to display a real place name
6. Geolocated selections retain their origin so stored coordinates can refresh when permission is granted
7. Saved locations are validated before use; malformed entries cannot reach date or daylight calculations

### Date and Timezone Handling

- The date picker defaults to today in the selected location's timezone
- All dates are evaluated in the location's timezone, not the user's
- Today mode refreshes at the selected location's midnight and rechecks when the tab becomes visible
- Helpers in `date-utils.js` convert between UTC and local date parts

### Daylight Calculations

- `daylight-controller.js` uses Astronomy Engine to compute sunrise/sunset
- It scans the year to find extremes (earliest sunset, shortest/longest day)
- Sunrise comparisons count "earlier" as positive and pick their own month/week period. Sunrise and sunset day, week and month differences are wrapped to within 12 hours, in the card and in message data. Winter's latest sunrise and the date earlier sunrises begin come from one cached scan
- Day-over-day deltas (sunset gain and daylight gain vs yesterday) are computed in `calculateDeltas` and displayed as subline gain badges beneath the stat values
- Heavy calculations use async APIs (`getYearlySunExtremesAsync`, `getWinterInsightsAsync`) that yield to the main thread
- Winter insights are cached per location/timezone and winter, including in-progress scans. Summer-to-summer scans rank the actual darkest 70 dates and locate winter turning points across calendar-year boundaries
- Rankings include full polar 0/24h days while incomplete transition statistics stay unknown
- Annual ranking identifies exactly 70 dates with the most daylight; ties are chronological. Darkest-day ties favor later dates so equally dark polar-night days are behind the completion milestone
- After-5pm daylight intersects sunrise/sunset with the selected local day's 5pm-to-midnight interval using actual instants
- City discovery uses today's upward crossings and a short descent to the winter daylight minimum rather than scanning an entire season for every city

### Optimistic Messaging

- `messages.js` defines templates with `id`, `months`, `data_needs`, raw-value `min`/`max`, and optional `when` predicates
- Placeholders like `{## minutes}` are filled via `getValue` when needed
- `getOptimisticMessageOptions` returns valid messages; `message-ui.js` rotates them; raw thresholds are applied before formatting
- Dot indicators below the message are interactive buttons; clicking/tapping a dot navigates to that message and resets the auto-rotation timer
- Messages with the same non-null `group` are de-duplicated by best `getValue` (highest value, except `milestone_countdown` uses the lowest; explicit priority keeps measured acceleration ahead of generic weekly gain), and the list is capped
- Dedicated milestone countdown sentences are shared with fallback ledes and text sharing; compact card titles are never spliced into sentences
- Positive generic countdowns are limited to 35 days. Informational events are excluded and “almost there” is reserved for the last seven days
- If a celebratory milestone is today, milestone copy overrides the rotating message; sunrise return and winter turnarounds have priority

### Milestones

- `milestones.js` contains sunset and sunrise thresholds, daylight durations and daylight-gain milestones
- `daylight-controller.js` adds computed milestones (earliest/shortest/longest day, equinoxes, DST, first 12hr day, finished 10 darkest weeks)
- The milestone card cycles through upcoming entries; confetti fires on celebratory milestone days
- Later sunsets and longer days celebrate the first observed daily improvement, with positive 14-day outlooks
- Sunset thresholds start at the relevant earliest sunset; duration/gain thresholds start at the actual shortest day. Dynamic half-hours include today's upward crossing as well as the next future threshold
- First sunset after midnight sun is informational only, never an optimistic countdown or celebration. Polar summer's longest-day celebration uses the solstice instead of incorrectly treating the first normal day as the longest
- Easter egg: clearing the location input shows a "Find cities with milestones" button that scans 100 major world cities to find up to 5 with a milestone today
- A persistent action below the milestone card uses the same city scan and shows matching cities with their milestone names in place

### Sharing

- **Text mode**: Formatted text with daylight data, progress bars, and milestone info
- **Image mode (default)**: 1080x1920px Instagram Story image generated via Canvas API
- Privacy mode displays "My Location" instead of actual city name

## Controller Communication

Controllers communicate via callback registration (e.g., `setLocationChangeCallback`, `setDateChangeCallback`) to avoid circular dependencies. When a location or date changes, the registered callback triggers daylight recalculation.

## Progressive Web App

### Service Worker Strategy

**Static assets** (cache-first): HTML, CSS, and JavaScript are fetched with release-versioned URLs and `cache: "reload"` during installation, then served from that release's cache. A failed precache leaves the previous worker active. Bare and matching-version URLs use the active release cache. A request for another versioned asset looks up the exact URL in that release's cache and fetches from the network if it misses. The HTML import map versions every JavaScript module in the app's import graph, so a new entry script cannot load a module left in the browser's HTTP cache from a previous release.

GitHub Pages supplies the site's HTTP cache headers. Release URLs and service worker cache names provide invalidation without depending on custom `_headers` rules.

**Lifecycle**: The first service worker claims the current page without reloading it. The app checks for updates on startup, on returning to a visible tab, and on reconnection. Once a new worker has cached the complete release, it offers **Update now**. Choosing it activates the worker and reloads that tab with its selected date. Other open tabs keep their state and offer the same button. Exact URLs can still use an older release cache while those tabs remain open. At activation, the worker asks open tabs which release they are displaying and removes unused older caches once every tab answers.

**Release verification**: The public `version.json` is fetched from the network, outside the offline cache. CI checks that it agrees with the deployed HTML and service worker.

**API requests** (network-only): Location search, reverse geocoding, and coordinate timezone requests require a connection. Each request has a bounded timeout, and stored location data lets the app continue to calculate daylight offline.

**Google Fonts** (network-first with cache fallback): Font CSS and font files from `fonts.googleapis.com` and `fonts.gstatic.com` are cached in a dedicated font cache. On subsequent loads, the service worker tries the network first and updates the cache; offline, it falls back to the cached version.

### Offline Support

- Complete app functionality available offline with last-used data
- New location searches and coordinate lookups require a connection
- Location calculations work entirely client-side

## Performance Optimizations

### Caching Layers

- **Astronomy calculations**: Active-location caches hold daily events, annual rankings and seasonal facts. City discovery uses temporary per-city caches so it cannot evict active calculations
- **Reverse geocoding**: Cached by coordinate key with in-flight request deduplication
- **Formatters**: `Intl.DateTimeFormat` objects created once and reused

### Async Operations

- Astronomy scans check a short time budget every eight dates and yield to the main thread as needed
- Updating the location or date cancels superseded scans. Consumers of the same annual or winter summary can reuse a running scan until every consumer has canceled
- Evening and daylight thresholds are grouped by baseline and scan only through the following summer solstice

### Debouncing

- Search input: 250ms
- Date input: 300ms (immediate on blur/Enter)
- `AbortController` cancels previous geocoding requests

## Browser Compatibility

**Minimum requirements**: ES Modules, ES2020 features (optional chaining, nullish coalescing), Fetch, Geolocation, Canvas, Clipboard, Service Worker.

**Supported browsers**: Chrome 80+, Firefox 74+, Safari 13.1+, Edge 80+.

**Graceful degradation**: No geolocation falls back to the Boston default location. Copying text requires the Clipboard API. No Service Worker means no offline support.
