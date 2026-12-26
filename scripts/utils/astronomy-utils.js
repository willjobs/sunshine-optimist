import {
  addDaysToDateParts,
  compareDateParts,
  formatDateInputValue,
  getDaysBetweenDateParts,
  getDaysInMonth,
  getDaysInYear,
  getLocalDateParts,
  getMinutesSinceMidnight,
  getTimeZoneOffsetMinutes,
  zonedTimeToUtc,
} from "./date-utils.js";

const CHUNK_SIZE = 8;
const SCAN_BUDGET_MS = 8;
const MINUTES_PER_DAY = 24 * 60;
const NOON_MINUTES = 12 * 60;

// Give rendering/input a turn without making copy wait for an idle browser.
// Several seasonal scans share cached data; idle deadlines would otherwise add
// seconds of waiting even when each calculation chunk is inexpensive.
const yieldToMain = () => new Promise((resolve) => setTimeout(resolve, 0));

const MAX_CACHED_LOCATIONS = 10;
const locationCaches = new Map();
const MIN_ATMOSPHERE_ELEVATION = -500;
const MAX_ATMOSPHERE_ELEVATION = 100000;

const createLocationCache = () => ({
  sunEvents: new Map(),
  yearSummary: new Map(),
  pendingYears: new Map(),
  seasonParts: new Map(),
  sunriseSeasons: new Map(),
  latestSunrise: new Map(),
  averageWinter: new Map(),
  winterInsights: new Map(),
  pendingWinters: new Map(),
});

const getLocationCache = (locationKey) => {
  if (locationCaches.has(locationKey)) {
    const cache = locationCaches.get(locationKey);
    locationCaches.delete(locationKey);
    locationCaches.set(locationKey, cache);
    return cache;
  }
  if (locationCaches.size >= MAX_CACHED_LOCATIONS) {
    const oldestKey = locationCaches.keys().next().value;
    locationCaches.delete(oldestKey);
  }
  const cache = createLocationCache();
  locationCaches.set(locationKey, cache);
  return cache;
};

const checkScan = (canContinue) => {
  if (!canContinue()) throw new DOMException("Astronomy scan canceled.", "AbortError");
};

// A new view can subscribe before the next chunk. Cancel shared work only when
// that chunk arrives and every consumer has abandoned it.
const readSharedScan = (pending, key, signal, scan) => {
  checkScan(() => !signal?.aborted);
  let task = pending.get(key);
  if (!task) {
    const consumers = new Set();
    task = {
      consumers,
      promise: Promise.resolve()
        .then(() => scan(() => consumers.size > 0))
        .finally(() => pending.delete(key)),
    };
    pending.set(key, task);
  }
  if (!signal) {
    task.consumers.add(null);
    return task.promise;
  }
  task.consumers.add(signal);
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      task.consumers.delete(signal);
      reject(new DOMException("Astronomy scan canceled.", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    const settle = (callback) => (value) => {
      signal.removeEventListener("abort", onAbort);
      callback(value);
    };
    task.promise.then(settle(resolve), settle(reject));
  });
};

const runDateScan = (scan) => {
  let result = scan.next();
  while (!result.done) result = scan.next();
  return result.value;
};

// The sunset that ends the daylight begun by events.sunrise. It differs from the
// date's own sunset only when the sunrise comes after that evening's sunset.
export const getSunsetAfterSunrise = (events) =>
  events && "followingSunset" in events ? events.followingSunset : events?.sunset;

const getDaylightMinutes = (events) => {
  const sunset = getSunsetAfterSunrise(events);
  if (!events?.sunrise || !sunset) {
    return null;
  }
  return (sunset.date - events.sunrise.date) / 60000;
};

export const createAstronomyContext = (
  location,
  timeZone,
  { signal, cacheLocation = true } = {}
) => {
  const isActive = () => !signal?.aborted;
  let sliceStarted = performance.now();
  const yieldForScan = async (canContinue) => {
    checkScan(canContinue);
    if (performance.now() - sliceStarted < SCAN_BUDGET_MS) return;
    await yieldToMain();
    sliceStarted = performance.now();
    checkScan(canContinue);
  };
  const runDateScanAsync = async (scan) => {
    checkScan(isActive);
    let result = scan.next();
    for (let step = 1; !result.done; step += 1) {
      if (step % CHUNK_SIZE === 0) await yieldForScan(isActive);
      result = scan.next();
    }
    return result.value;
  };
  if (!globalThis.Astronomy) {
    const nullExtremes = {
      earliestSunsetMinutes: null,
      earliestSunsetDateParts: null,
      shortestDayMinutes: null,
      shortestDayDateParts: null,
      longestDayMinutes: null,
      longestDayDateParts: null,
      maxDailyGainMinutes: null,
      maxDailyGainDateParts: null,
      daysWithLessDaylight: null,
    };
    return {
      getSunEvents: () => ({ sunrise: null, sunset: null }),
      getSunsetMinutesForDateParts: () => null,
      getSunriseMinutesForDateParts: () => null,
      getDaylightMinutesForDateParts: () => null,
      getYearlySunExtremes: () => nullExtremes,
      getYearlySunExtremesAsync: async () => nullExtremes,
      getSeasonDatePartsForYear: () => ({ spring: null, summer: null, autumn: null, winter: null }),
      getNextSeasonDateParts: () => null,
      getPreviousSeasonDateParts: () => null,
      getAverageWinterDaylight: () => null,
      getAverageWinterDaylightAsync: async () => null,
      getDaysUntilSunsetAfter: () => null,
      getWeeksWithSunsetAfter: () => null,
      getWeeksWithSunsetAfterAsync: async () => null,
      getDaylightDailyGainThisWeekMin: () => null,
      findDaylightTwinAsync: async () => null,
      findStableSunriseThresholdsAsync: async () => new Map(),
      findLatestSunrisePassedAsync: async () => null,
      findLatestSunriseAsync: async () => null,
      getWinterInsightsAsync: async () => null,
      findWinterDaylightMinimum: () => null,
      getBrightestDayDatesAsync: async () => [],
      getNextHalfHour: () => null,
      findNextSunsetThreshold: () => null,
      findNextDaylightSavingsStart: () => null,
      findNextDaylightSavingsStartAsync: async () => null,
      findFirstSunsetAfter: () => null,
      findFirstDaylightAtLeast: () => null,
      findFirstDaylightGain: () => null,
      findSeasonalThresholdsAsync: async () => new Map(),
      getPolarState: () => "normal",
      findFirstSunrise: () => null,
      findFirstSunset: () => null,
      findFirstSunriseAsync: async () => null,
      findFirstSunsetAsync: async () => null,
    };
  }

  const { latitude, longitude, elevation } = location;
  // Geocoders can return a missing-elevation sentinel such as -9999.
  const observerHeight =
    Number.isFinite(elevation) &&
    elevation >= MIN_ATMOSPHERE_ELEVATION &&
    elevation <= MAX_ATMOSPHERE_ELEVATION
      ? elevation
      : 0;
  const locationKey = `${latitude},${longitude},${observerHeight}:${timeZone}`;
  const cache = cacheLocation ? getLocationCache(locationKey) : createLocationCache();
  const observer = new Astronomy.Observer(latitude, longitude, observerHeight);

  const getSunEvents = (dateParts) => {
    const key = formatDateInputValue(dateParts);
    if (!key) {
      return { sunrise: null, sunset: null };
    }
    if (cache.sunEvents.has(key)) {
      return cache.sunEvents.get(key);
    }

    const midnightUtc = zonedTimeToUtc(
      dateParts.year,
      dateParts.month,
      dateParts.day,
      0,
      0,
      0,
      timeZone
    );

    // Search for first sunrise within the calendar day
    let sunrise = Astronomy.SearchRiseSet("Sun", observer, +1, midnightUtc, 1);

    // Validate sunrise is within this calendar day
    if (sunrise) {
      const sunriseParts = getLocalDateParts(sunrise.date, timeZone);
      if (compareDateParts(sunriseParts, dateParts) !== 0) {
        sunrise = null;
      }
    }

    let sunset = null;
    // Set only when the sunset after sunrise belongs to tomorrow.
    let followingSunset;

    if (sunrise) {
      // Normal case: search for sunset AFTER sunrise
      sunset = Astronomy.SearchRiseSet("Sun", observer, -1, sunrise.date, 1);

      // Validate sunset is within this calendar day or the next day
      // (sunset can be after midnight in polar regions during transition)
      if (sunset) {
        const sunsetParts = getLocalDateParts(sunset.date, timeZone);
        const dayOffset = getDaysBetweenDateParts(dateParts, sunsetParts);
        const belongsToTomorrow =
          dayOffset > 1 ||
          (dayOffset === 1 && getMinutesSinceMidnight(sunset.date, timeZone) >= NOON_MINUTES);
        // Accept sunset if it's today or tomorrow, reject if further out
        if (dayOffset !== 0 && dayOffset !== 1) {
          sunset = null;
        }
        // Near the midnight sun a sunrise just before midnight can follow the
        // short night, so this date's own evening sunset comes before it.
        if (belongsToTomorrow) {
          followingSunset = sunset;
          const noonUtc = zonedTimeToUtc(
            dateParts.year,
            dateParts.month,
            dateParts.day,
            12,
            0,
            0,
            timeZone
          );
          const evening = Astronomy.SearchRiseSet("Sun", observer, -1, noonUtc, 1);
          sunset = evening && evening.date < sunrise.date ? evening : null;
        }
      }
    } else {
      // No sunrise found - could be:
      // 1. Polar night (sun never rises)
      // 2. Exiting polar day (sun was up at midnight, sets during day)

      // Try finding a sunset within the day
      sunset = Astronomy.SearchRiseSet("Sun", observer, -1, midnightUtc, 1);
      if (sunset) {
        const sunsetParts = getLocalDateParts(sunset.date, timeZone);
        if (compareDateParts(sunsetParts, dateParts) !== 0) {
          sunset = null;
        }
      }

      // If we have sunset but no sunrise, sun was up at midnight (polar day exit)
      // For simplicity, treat as incomplete day with null daylight
    }

    const events = { sunrise, sunset };
    if (followingSunset !== undefined) {
      events.followingSunset = followingSunset;
    }
    cache.sunEvents.set(key, events);
    return events;
  };

  // Clock minutes relative to dateParts' midnight (over 24h if the event is tomorrow).
  const getNormalizedEventMinutes = (event, dateParts) => {
    if (!event || !dateParts) {
      return null;
    }
    const minutes =
      getMinutesSinceMidnight(event.date, timeZone) + event.date.getUTCMilliseconds() / 60000;
    if (!Number.isFinite(minutes)) {
      return null;
    }
    const eventDateParts = getLocalDateParts(event.date, timeZone);
    const dayOffset = getDaysBetweenDateParts(dateParts, eventDateParts);
    if (!Number.isFinite(dayOffset)) {
      return minutes;
    }
    return minutes + dayOffset * MINUTES_PER_DAY;
  };

  const getSunsetMinutesForDateParts = (dateParts) =>
    getNormalizedEventMinutes(getSunEvents(dateParts).sunset, dateParts);

  const getSunriseMinutesForDateParts = (dateParts) =>
    getNormalizedEventMinutes(getSunEvents(dateParts).sunrise, dateParts);

  const getDaylightMinutesForDateParts = (dateParts) => getDaylightMinutes(getSunEvents(dateParts));

  const findDaylightTwinAsync = async (todayParts, hemisphere) => {
    checkScan(isActive);
    const todayDaylight = getDaylightMinutesForDateParts(todayParts);
    if (!Number.isFinite(todayDaylight)) {
      return null;
    }

    // Fall dates match daylight on the spring side of the previous summer.
    const summer = getPreviousSeasonDateParts(todayParts, hemisphere, "summer");
    if (!summer) {
      return null;
    }

    let closest = null;
    let smallestDifference = Infinity;
    for (let offset = 1; offset <= 183; offset += 1) {
      if (offset % CHUNK_SIZE === 0) {
        await yieldForScan(isActive);
      }
      const candidate = addDaysToDateParts(summer, -offset);
      const daylight = getDaylightMinutesForDateParts(candidate);
      if (!Number.isFinite(daylight)) {
        continue;
      }
      const difference = Math.abs(daylight - todayDaylight);
      if (difference < smallestDifference) {
        closest = candidate;
        smallestDifference = difference;
      }
    }
    return smallestDifference <= 3 ? closest : null;
  };

  const findStableSunriseThresholdsAsync = async (winterParts, summerParts, targets) => {
    checkScan(isActive);
    if (!winterParts || !summerParts) {
      return new Map();
    }
    const cacheKey = `${formatDateInputValue(winterParts)}:${formatDateInputValue(summerParts)}:${targets.join(",")}`;
    if (cache.sunriseSeasons.has(cacheKey)) {
      return cache.sunriseSeasons.get(cacheKey);
    }

    const matches = new Map();
    const seenLaterSunrise = new Set();
    const days = getDaysBetweenDateParts(winterParts, summerParts);
    for (let offset = 0; offset <= days; offset += 1) {
      if (offset > 0 && offset % CHUNK_SIZE === 0) {
        await yieldForScan(isActive);
      }
      const dateParts = addDaysToDateParts(winterParts, offset);
      const sunrise = getSunEvents(dateParts).sunrise;
      if (!sunrise) {
        continue;
      }
      const minutes = getMinutesSinceMidnight(sunrise.date, timeZone);
      for (const target of targets) {
        if (minutes >= target) {
          seenLaterSunrise.add(target);
          matches.delete(target);
        } else if (seenLaterSunrise.has(target) && !matches.has(target)) {
          matches.set(target, dateParts);
        }
      }
    }
    cache.sunriseSeasons.set(cacheKey, matches);
    return matches;
  };

  const buildYearSummaryCore = (year, yieldFn) => {
    if (cache.yearSummary.has(year)) {
      return cache.yearSummary.get(year);
    }
    const yearStart = { year, month: 1, day: 1 };
    const daysInYear = getDaysInYear(year);
    let earliestSunsetMinutes = null;
    let earliestSunsetDateParts = null;
    let shortestDayMinutes = null;
    let shortestDayDateParts = null;
    let longestDayMinutes = null;
    let longestDayDateParts = null;
    let maxDailyGainMinutes = null;
    let maxDailyGainDateParts = null;
    let previousDaylightMinutes = null;
    const daylightByDay = [];

    const processDay = (offset) => {
      const dateParts = addDaysToDateParts(yearStart, offset);
      const events = getSunEvents(dateParts);

      if (events.sunset) {
        const sunsetMinutes = getNormalizedEventMinutes(events.sunset, dateParts);
        if (
          Number.isFinite(sunsetMinutes) &&
          (earliestSunsetMinutes === null || sunsetMinutes < earliestSunsetMinutes)
        ) {
          earliestSunsetMinutes = sunsetMinutes;
          earliestSunsetDateParts = dateParts;
        }
      }

      const daylightMinutes = getRankingDaylight(dateParts);
      daylightByDay.push(daylightMinutes);
      if (daylightMinutes !== null) {
        if (shortestDayMinutes === null || daylightMinutes < shortestDayMinutes) {
          shortestDayMinutes = daylightMinutes;
          shortestDayDateParts = dateParts;
        }
        if (longestDayMinutes === null || daylightMinutes > longestDayMinutes) {
          longestDayMinutes = daylightMinutes;
          longestDayDateParts = dateParts;
        }
        if (previousDaylightMinutes !== null) {
          const gain = daylightMinutes - previousDaylightMinutes;
          if (maxDailyGainMinutes === null || gain > maxDailyGainMinutes) {
            maxDailyGainMinutes = gain;
            maxDailyGainDateParts = dateParts;
          }
        }
        previousDaylightMinutes = daylightMinutes;
      } else {
        previousDaylightMinutes = null;
      }
    };

    const buildSummary = () => {
      const summary = {
        earliestSunsetMinutes,
        earliestSunsetDateParts,
        shortestDayMinutes,
        shortestDayDateParts,
        longestDayMinutes,
        longestDayDateParts,
        maxDailyGainMinutes,
        maxDailyGainDateParts,
        daylightByDay,
      };
      cache.yearSummary.set(year, summary);
      return summary;
    };

    if (yieldFn) {
      return (async () => {
        for (let offset = 0; offset < daysInYear; offset += 1) {
          if (offset > 0 && offset % CHUNK_SIZE === 0) {
            await yieldFn();
          }
          processDay(offset);
        }
        return buildSummary();
      })();
    }

    for (let offset = 0; offset < daysInYear; offset += 1) {
      processDay(offset);
    }
    return buildSummary();
  };

  const buildYearSummary = (year) => buildYearSummaryCore(year, null);
  const buildYearSummaryAsync = async (year) => {
    checkScan(isActive);
    if (cache.yearSummary.has(year)) return cache.yearSummary.get(year);
    return readSharedScan(cache.pendingYears, year, signal, (canContinue) => {
      checkScan(canContinue);
      return buildYearSummaryCore(year, () => yieldForScan(canContinue));
    });
  };

  const extractExtremes = (summary, todayDaylight) => {
    const { daylightByDay, ...extremes } = summary;
    let daysWithLessDaylight = null;
    if (todayDaylight !== null && Number.isFinite(todayDaylight)) {
      daysWithLessDaylight = daylightByDay.reduce((count, value) => {
        if (value === null || Number.isNaN(value)) {
          return count;
        }
        return value < todayDaylight ? count + 1 : count;
      }, 0);
    }
    return { ...extremes, daysWithLessDaylight };
  };

  const getYearlySunExtremes = (year, todayDaylight) =>
    extractExtremes(buildYearSummary(year), todayDaylight);

  const getYearlySunExtremesAsync = async (year, todayDaylight) =>
    extractExtremes(await buildYearSummaryAsync(year), todayDaylight);

  // Aggregates include full polar days/nights, but leave incomplete transition
  // days unknown. The raw event-duration API keeps its null model.
  const getRankingDaylight = (parts) => {
    const daylight = getDaylightMinutesForDateParts(parts);
    if (Number.isFinite(daylight)) return daylight;
    const events = getSunEvents(parts);
    if (events.sunrise || events.sunset) return null;
    return getPolarState(parts) === "polar-day" ? MINUTES_PER_DAY : 0;
  };

  // A local descent finds the winter duration minimum without a year scan.
  // Useful for the many-city explorer; daylight duration is unaffected by DST.
  const findWinterDaylightMinimum = (winterParts) => {
    if (!winterParts) return null;
    let dateParts = winterParts;
    let minutes = getRankingDaylight(dateParts);
    if (!Number.isFinite(minutes)) return null;
    for (let step = 0; step < 80; step += 1) {
      const neighbors = [-1, 1]
        .map((offset) => {
          const date = addDaysToDateParts(dateParts, offset);
          return { dateParts: date, minutes: getRankingDaylight(date) };
        })
        .filter((item) => Number.isFinite(item.minutes) && item.minutes < minutes);
      if (!neighbors.length) return { dateParts, minutes };
      const next = neighbors.sort((a, b) => a.minutes - b.minutes)[0];
      dateParts = next.dateParts;
      minutes = next.minutes;
    }
    return null;
  };

  const getBrightestDayDatesAsync = async (year) => {
    const summary = await buildYearSummaryAsync(year);
    checkScan(isActive);
    if (!summary.brightestDates) {
      const ranked = [];
      for (let offset = 0; offset < getDaysInYear(year); offset += 1) {
        if (offset > 0 && offset % CHUNK_SIZE === 0) await yieldForScan(isActive);
        const dateParts = addDaysToDateParts({ year, month: 1, day: 1 }, offset);
        const daylight = summary.daylightByDay[offset] ?? getRankingDaylight(dateParts);
        if (Number.isFinite(daylight)) ranked.push({ dateParts, daylight });
      }
      ranked.sort((a, b) => b.daylight - a.daylight || compareDateParts(a.dateParts, b.dateParts));
      summary.brightestDates = ranked
        .slice(0, 70)
        .map(({ dateParts }) => formatDateInputValue(dateParts));
    }
    return summary.brightestDates;
  };

  const getWinterInsightsAsync = async (winterParts, hemisphere) => {
    checkScan(isActive);
    if (!winterParts) return null;
    const key = `${formatDateInputValue(winterParts)}:${hemisphere}`;
    if (cache.winterInsights.has(key)) return cache.winterInsights.get(key);
    return readSharedScan(cache.pendingWinters, key, signal, async (canContinue) => {
      checkScan(canContinue);
      const start = getPreviousSeasonDateParts(winterParts, hemisphere, "summer");
      const end = getNextSeasonDateParts(winterParts, hemisphere, "summer");
      const count = getDaysBetweenDateParts(start, end);
      if (!(count > 0)) return null;
      const days = [];
      const winterOffset = getOffsetMinutesForDateParts(winterParts);
      for (let offset = 0; offset < count; offset += 1) {
        if (offset > 0 && offset % CHUNK_SIZE === 0) await yieldForScan(canContinue);
        const dateParts = addDaysToDateParts(start, offset);
        const events = getSunEvents(dateParts);
        const sunset = getSunsetMinutesForDateParts(dateParts);
        const clockOffset = events.sunset
          ? getTimeZoneOffsetMinutes(events.sunset.date, timeZone)
          : null;
        days.push({
          dateParts,
          daylight: getRankingDaylight(dateParts),
          sunset,
          // A clock change must not create the winter turning point.
          standardSunset: Number.isFinite(sunset) ? sunset - (clockOffset - winterOffset) : null,
        });
      }
      const ranked = days
        .filter((day) => Number.isFinite(day.daylight))
        .sort((a, b) => a.daylight - b.daylight || compareDateParts(b.dateParts, a.dateParts));
      const darkestDates = ranked.slice(0, 70).map((day) => day.dateParts);
      const lastDarkest = darkestDates.reduce(
        (latest, date) => (!latest || compareDateParts(date, latest) > 0 ? date : latest),
        null
      );
      // Winter's solar turning points occur near its solstice. Restrict sunset
      // extrema to this window so tropical secondary minima cannot replace winter.
      const winterDays = days.filter(
        (day) => Math.abs(getDaysBetweenDateParts(winterParts, day.dateParts)) <= 80
      );
      const findTurn = (field) => {
        const valid = (field === "daylight" ? days : winterDays).filter((day) =>
          Number.isFinite(day[field])
        );
        if (!valid.length) return { minimum: null, turn: null };
        const minimum = valid.reduce((best, day) => (day[field] <= best[field] ? day : best));
        const index = days.indexOf(minimum);
        const next = days[index + 1];
        // Require adjacent observed values: missing polar events aren't a turn.
        const turn =
          next && Number.isFinite(next[field]) && next[field] > minimum[field] ? next : null;
        return { minimum, turn };
      };
      const daylight = findTurn("daylight");
      const sunset = findTurn("standardSunset");
      const insights = {
        winterParts,
        shortestDayDateParts: daylight.minimum?.dateParts || null,
        shortestDayMinutes: daylight.minimum?.daylight ?? null,
        longerDaysDateParts: daylight.turn?.dateParts || null,
        earliestSunsetDateParts: sunset.minimum?.dateParts || null,
        earliestSunsetMinutes: sunset.minimum?.sunset ?? null,
        laterSunsetsDateParts: sunset.turn?.dateParts || null,
        darkestDates,
        darkestWeeksFinishedDateParts:
          darkestDates.length === 70 ? addDaysToDateParts(lastDarkest, 1) : null,
      };
      cache.winterInsights.set(key, insights);
      return insights;
    });
  };

  const getSeasonDatePartsForYear = (year, hemisphere) => {
    const cacheKey = `${year}-${hemisphere}`;
    if (cache.seasonParts.has(cacheKey)) {
      return cache.seasonParts.get(cacheKey);
    }
    const seasons = Astronomy.Seasons(year);
    const mapping =
      hemisphere === "south"
        ? {
            spring: seasons.sep_equinox,
            summer: seasons.dec_solstice,
            autumn: seasons.mar_equinox,
            winter: seasons.jun_solstice,
          }
        : {
            spring: seasons.mar_equinox,
            summer: seasons.jun_solstice,
            autumn: seasons.sep_equinox,
            winter: seasons.dec_solstice,
          };
    const parts = {
      spring: getLocalDateParts(mapping.spring.date, timeZone),
      summer: getLocalDateParts(mapping.summer.date, timeZone),
      autumn: getLocalDateParts(mapping.autumn.date, timeZone),
      winter: getLocalDateParts(mapping.winter.date, timeZone),
    };
    cache.seasonParts.set(cacheKey, parts);
    return parts;
  };

  const getNextSeasonDateParts = (todayParts, hemisphere, season) => {
    const currentYear = getSeasonDatePartsForYear(todayParts.year, hemisphere);
    let target = currentYear[season];
    if (compareDateParts(target, todayParts) < 0) {
      const nextYear = getSeasonDatePartsForYear(todayParts.year + 1, hemisphere);
      target = nextYear[season];
    }
    return target;
  };

  const getPreviousSeasonDateParts = (todayParts, hemisphere, season) => {
    const currentYear = getSeasonDatePartsForYear(todayParts.year, hemisphere);
    let target = currentYear[season];
    if (compareDateParts(target, todayParts) > 0) {
      const previousYear = getSeasonDatePartsForYear(todayParts.year - 1, hemisphere);
      target = previousYear[season];
    }
    return target;
  };

  const getAverageDaylightForMonthsCore = (months, yieldFn) => {
    let total = 0;
    let count = 0;

    const processDay = (year, month, day) => {
      const daylight = getRankingDaylight({ year, month, day });
      if (daylight !== null) {
        total += daylight;
        count += 1;
      }
    };

    if (yieldFn) {
      return (async () => {
        let processed = 0;
        for (const { year, month } of months) {
          const days = getDaysInMonth(year, month);
          for (let day = 1; day <= days; day += 1) {
            processed += 1;
            if (processed % CHUNK_SIZE === 0) {
              await yieldFn();
            }
            processDay(year, month, day);
          }
        }
        return count ? total / count : null;
      })();
    }

    months.forEach(({ year, month }) => {
      const days = getDaysInMonth(year, month);
      for (let day = 1; day <= days; day += 1) {
        processDay(year, month, day);
      }
    });
    return count ? total / count : null;
  };

  const getAverageDaylightForMonths = (months) => getAverageDaylightForMonthsCore(months, null);
  const getAverageDaylightForMonthsAsync = (months) =>
    getAverageDaylightForMonthsCore(months, () => yieldForScan(isActive));

  const getAverageWinterDaylightCore = (winterSolsticeParts, hemisphere, avgFn) => {
    if (!winterSolsticeParts) {
      return null;
    }
    const cacheKey = `${winterSolsticeParts.year}-${hemisphere}`;
    if (cache.averageWinter.has(cacheKey)) {
      return cache.averageWinter.get(cacheKey);
    }
    const months =
      hemisphere === "south"
        ? [
            { year: winterSolsticeParts.year, month: 6 },
            { year: winterSolsticeParts.year, month: 7 },
            { year: winterSolsticeParts.year, month: 8 },
          ]
        : [
            { year: winterSolsticeParts.year, month: 12 },
            { year: winterSolsticeParts.year + 1, month: 1 },
            { year: winterSolsticeParts.year + 1, month: 2 },
          ];
    const result = avgFn(months);
    if (result && typeof result.then === "function") {
      return result.then((average) => {
        cache.averageWinter.set(cacheKey, average);
        return average;
      });
    }
    cache.averageWinter.set(cacheKey, result);
    return result;
  };

  const getAverageWinterDaylight = (winterSolsticeParts, hemisphere) =>
    getAverageWinterDaylightCore(winterSolsticeParts, hemisphere, getAverageDaylightForMonths);
  const getAverageWinterDaylightAsync = async (winterSolsticeParts, hemisphere) => {
    checkScan(isActive);
    return getAverageWinterDaylightCore(
      winterSolsticeParts,
      hemisphere,
      getAverageDaylightForMonthsAsync
    );
  };

  const findNextSunsetThreshold = (startDateParts, targetMinutes, limitDays = 370) => {
    for (let offset = 1; offset <= limitDays; offset += 1) {
      const dateParts = addDaysToDateParts(startDateParts, offset);
      const sunsetMinutes = getSunsetMinutesForDateParts(dateParts);
      if (sunsetMinutes === null) {
        continue;
      }
      if (sunsetMinutes >= targetMinutes) {
        return { dateParts, offsetDays: offset };
      }
    }
    return null;
  };

  const getDaysUntilSunsetAfter = (todayParts, todaySunsetMinutes, targetMinutes) => {
    if (todaySunsetMinutes === null) {
      return null;
    }
    if (todaySunsetMinutes >= targetMinutes) {
      return 0;
    }
    const match = findNextSunsetThreshold(todayParts, targetMinutes);
    return match ? match.offsetDays : null;
  };

  const scanWeeksWithSunsetAfter = function* (startDateParts, targetMinutes, limitDays = 370) {
    let days = 0;
    for (let offset = 0; offset <= limitDays; offset += 1) {
      const dateParts = addDaysToDateParts(startDateParts, offset);
      const sunsetMinutes = getSunsetMinutesForDateParts(dateParts);
      if (sunsetMinutes === null) {
        return null;
      }
      if (sunsetMinutes >= targetMinutes) {
        days += 1;
      } else {
        break;
      }
      yield;
    }
    return days ? Math.floor(days / 7) : 0;
  };

  const getDaylightDailyGainThisWeekMin = (todayParts) => {
    let minGain = null;
    let previousDaylight = null;
    for (let offset = 7; offset >= 0; offset -= 1) {
      const dateParts = addDaysToDateParts(todayParts, -offset);
      const daylight = getDaylightMinutesForDateParts(dateParts);
      if (daylight === null) {
        return null;
      }
      if (previousDaylight !== null) {
        const gain = daylight - previousDaylight;
        if (minGain === null || gain < minGain) {
          minGain = gain;
        }
      }
      previousDaylight = daylight;
    }
    return minGain;
  };

  const getNextHalfHour = (minutes) => {
    const next = Math.floor((minutes + 30) / 30) * 30;
    return next % (24 * 60);
  };

  const getOffsetMinutesForDateParts = (dateParts) => {
    if (!dateParts) {
      return null;
    }
    const date = zonedTimeToUtc(dateParts.year, dateParts.month, dateParts.day, 12, 0, 0, timeZone);
    return getTimeZoneOffsetMinutes(date, timeZone);
  };

  const scanLatestSunriseAsync = async (winterParts) => {
    checkScan(isActive);
    if (!winterParts) {
      return null;
    }
    const cacheKey = formatDateInputValue(winterParts);
    if (cache.latestSunrise.has(cacheKey)) {
      return cache.latestSunrise.get(cacheKey);
    }
    const winterOffset = getOffsetMinutesForDateParts(winterParts);
    let latestMinutes = -Infinity;
    let latestDate = null;
    let finalMinutes = null;
    const windowStart = addDaysToDateParts(winterParts, -30);
    for (let offset = 0; offset <= 120; offset += 1) {
      if (offset > 0 && offset % CHUNK_SIZE === 0) {
        await yieldForScan(isActive);
      }
      const dateParts = addDaysToDateParts(windowStart, offset);
      const sunrise = getSunEvents(dateParts).sunrise;
      if (!sunrise) {
        cache.latestSunrise.set(cacheKey, null);
        return null;
      }
      // Put every sunrise on the winter clock so a DST jump cannot create a false peak.
      const clockMinutes = getMinutesSinceMidnight(sunrise.date, timeZone);
      const clockOffset = getTimeZoneOffsetMinutes(sunrise.date, timeZone);
      const standardMinutes = clockMinutes - (clockOffset - winterOffset);
      finalMinutes = standardMinutes;
      if (standardMinutes >= latestMinutes) {
        latestMinutes = standardMinutes;
        latestDate = dateParts;
      }
    }
    const scan =
      finalMinutes < latestMinutes - 0.1
        ? {
            passedDateParts: addDaysToDateParts(latestDate, 1),
            latest: { dateParts: latestDate, minutes: getSunriseMinutesForDateParts(latestDate) },
          }
        : null;
    cache.latestSunrise.set(cacheKey, scan);
    return scan;
  };

  const findLatestSunrisePassedAsync = async (winterParts) =>
    (await scanLatestSunriseAsync(winterParts))?.passedDateParts ?? null;

  const findLatestSunriseAsync = async (winterParts) =>
    (await scanLatestSunriseAsync(winterParts))?.latest ?? null;

  const scanNextDaylightSavingsStart = function* (startParts, limitDays = 370) {
    if (!timeZone || !startParts) {
      return null;
    }
    const previousDay = addDaysToDateParts(startParts, -1);
    let previousOffset = getOffsetMinutesForDateParts(previousDay);
    if (!Number.isFinite(previousOffset)) {
      return null;
    }
    for (let offset = 0; offset <= limitDays; offset += 1) {
      const dateParts = addDaysToDateParts(startParts, offset);
      const offsetMinutes = getOffsetMinutesForDateParts(dateParts);
      if (!Number.isFinite(offsetMinutes)) {
        return null;
      }
      if (offsetMinutes > previousOffset) {
        return dateParts;
      }
      previousOffset = offsetMinutes;
      yield;
    }
    return null;
  };

  const findFirstSunsetAfter = (startParts, targetMinutes, limitDays = 370) => {
    const startSunset = getSunsetMinutesForDateParts(startParts);
    if (startSunset !== null && startSunset >= targetMinutes) {
      return null;
    }
    for (let offset = 1; offset <= limitDays; offset += 1) {
      const dateParts = addDaysToDateParts(startParts, offset);
      const sunsetMinutes = getSunsetMinutesForDateParts(dateParts);
      if (sunsetMinutes === null) {
        continue;
      }
      if (sunsetMinutes >= targetMinutes) {
        return { dateParts, offsetDays: offset };
      }
    }
    return null;
  };

  const findFirstDaylightAtLeast = (startParts, targetMinutes, limitDays = 370) => {
    const startDaylight = getDaylightMinutesForDateParts(startParts);
    if (startDaylight !== null && startDaylight >= targetMinutes) {
      return null;
    }
    for (let offset = 1; offset <= limitDays; offset += 1) {
      const dateParts = addDaysToDateParts(startParts, offset);
      const daylight = getDaylightMinutesForDateParts(dateParts);
      if (daylight === null) {
        continue;
      }
      if (daylight >= targetMinutes) {
        return { dateParts, offsetDays: offset };
      }
    }
    return null;
  };

  const findFirstDaylightGain = (startParts, gainMinutes, limitDays = 370) => {
    let startDaylight = getDaylightMinutesForDateParts(startParts);
    if (!Number.isFinite(startDaylight)) {
      startDaylight = 0;
    }
    for (let offset = 1; offset <= limitDays; offset += 1) {
      const dateParts = addDaysToDateParts(startParts, offset);
      const daylight = getDaylightMinutesForDateParts(dateParts);
      if (daylight === null) {
        continue;
      }
      if (daylight - startDaylight >= gainMinutes) {
        return { dateParts, offsetDays: offset };
      }
    }
    return null;
  };

  // Each target uses the first upward crossing after its seasonal baseline.
  // Keep first crossings in the past so a later recrossing is not counted.
  const scanSeasonalThresholds = function* (startParts, limitDays, targets, getMinutes) {
    const baseline = getMinutes(startParts);
    const gainBaseline = Number.isFinite(baseline) ? baseline : 0;
    const remaining = new Set(
      targets.filter(
        ({ relativeToStart, minutes }) =>
          relativeToStart || baseline === null || !(baseline >= minutes)
      )
    );
    const matches = new Map();
    for (let offset = 1; offset <= limitDays && remaining.size; offset += 1) {
      const date = addDaysToDateParts(startParts, offset);
      const value = getMinutes(date);
      if (value !== null) {
        for (const target of remaining) {
          const thresholdValue = target.relativeToStart ? value - gainBaseline : value;
          if (thresholdValue >= target.minutes) {
            matches.set(target.id, date);
            remaining.delete(target);
          }
        }
      }
      yield;
    }
    return matches;
  };

  /**
   * Get the polar state for a given date.
   * Returns "polar-day" if sun is up all day (midnight sun),
   * "polar-night" if sun is down all day,
   * or "normal" if there's a regular sunrise/sunset cycle.
   */
  const getPolarState = (dateParts) => {
    const events = getSunEvents(dateParts);
    if (events.sunrise || events.sunset) {
      return "normal";
    }
    // No sunrise and no sunset - check sun altitude at noon
    const noonUtc = zonedTimeToUtc(
      dateParts.year,
      dateParts.month,
      dateParts.day,
      12,
      0,
      0,
      timeZone
    );
    const noonAstro = Astronomy.MakeTime(noonUtc);
    const equator = Astronomy.Equator("Sun", noonAstro, observer, true, false);
    const horizon = Astronomy.Horizon(noonAstro, observer, equator.ra, equator.dec, "normal");
    return horizon.altitude > 0 ? "polar-day" : "polar-night";
  };

  /**
   * Find the first day with a sunrise, searching forward from startParts.
   * Used during polar night to find when sunlight returns.
   */
  const scanFirstSunEvent = function* (startParts, event, limitDays = 200) {
    for (let offset = 1; offset <= limitDays; offset += 1) {
      const dateParts = addDaysToDateParts(startParts, offset);
      const events = getSunEvents(dateParts);
      if (events[event]) {
        return { dateParts, offsetDays: offset };
      }
      yield;
    }
    return null;
  };

  return {
    getSunEvents,
    getSunsetMinutesForDateParts,
    getSunriseMinutesForDateParts,
    getDaylightMinutesForDateParts,
    getYearlySunExtremes,
    getYearlySunExtremesAsync,
    getSeasonDatePartsForYear,
    getNextSeasonDateParts,
    getPreviousSeasonDateParts,
    getAverageWinterDaylight,
    getAverageWinterDaylightAsync,
    getDaysUntilSunsetAfter,
    getWeeksWithSunsetAfter: (...args) => runDateScan(scanWeeksWithSunsetAfter(...args)),
    getWeeksWithSunsetAfterAsync: (...args) => runDateScanAsync(scanWeeksWithSunsetAfter(...args)),
    getDaylightDailyGainThisWeekMin,
    findDaylightTwinAsync,
    findStableSunriseThresholdsAsync,
    findLatestSunrisePassedAsync,
    findLatestSunriseAsync,
    getWinterInsightsAsync,
    findWinterDaylightMinimum,
    getBrightestDayDatesAsync,
    getNextHalfHour,
    findNextSunsetThreshold,
    findNextDaylightSavingsStart: (...args) => runDateScan(scanNextDaylightSavingsStart(...args)),
    findNextDaylightSavingsStartAsync: (...args) =>
      runDateScanAsync(scanNextDaylightSavingsStart(...args)),
    findFirstSunsetAfter,
    findFirstDaylightAtLeast,
    findFirstDaylightGain,
    findSeasonalThresholdsAsync: (...args) => runDateScanAsync(scanSeasonalThresholds(...args)),
    getPolarState,
    findFirstSunrise: (parts, limit) => runDateScan(scanFirstSunEvent(parts, "sunrise", limit)),
    findFirstSunset: (parts, limit) => runDateScan(scanFirstSunEvent(parts, "sunset", limit)),
    findFirstSunriseAsync: (parts, limit) =>
      runDateScanAsync(scanFirstSunEvent(parts, "sunrise", limit)),
    findFirstSunsetAsync: (parts, limit) =>
      runDateScanAsync(scanFirstSunEvent(parts, "sunset", limit)),
  };
};
