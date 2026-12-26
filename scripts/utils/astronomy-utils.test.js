import { afterEach, beforeAll, describe, it, expect, vi } from "vitest";
import { createAstronomyContext } from "./astronomy-utils.js";
import { MAJOR_CITIES } from "../data/major-cities.js";
import { hasMilestoneToday } from "../services/milestone-scanner-service.js";
import {
  addDaysToDateParts,
  compareDateParts,
  getDaysBetweenDateParts,
  getDaysInYear,
  getLocalDateParts,
  getMinutesSinceMidnight,
} from "./date-utils.js";

beforeAll(async () => {
  if (globalThis.Astronomy) {
    return;
  }
  const module = await import("../../astronomy-engine/astronomy.browser.js");
  if (!globalThis.Astronomy && module?.default) {
    globalThis.Astronomy = module.default;
  }
});

afterEach(() => vi.restoreAllMocks());

describe("astronomy-utils", () => {
  it("reuses an in-flight annual scan when a date change cancels its earlier consumer", async () => {
    const city = { latitude: 42.31, longitude: -71.08 };
    const timeZone = "America/New_York";
    const oldView = new AbortController();
    const oldContext = createAstronomyContext(city, timeZone, { signal: oldView.signal });
    const nextContext = createAstronomyContext(city, timeZone);
    const searches = vi.spyOn(Astronomy, "SearchRiseSet");
    const superseded = oldContext.getYearlySunExtremesAsync(2042, null);
    const rejection = expect(superseded).rejects.toMatchObject({ name: "AbortError" });
    await Promise.resolve();
    expect(searches).toHaveBeenCalled();

    oldView.abort();
    const latest = nextContext.getYearlySunExtremesAsync(2042, 720);
    await rejection;
    expect((await latest).daysWithLessDaylight).toBeGreaterThan(0);
    expect(new Set(searches.mock.calls.map(([, observer]) => observer)).size).toBe(1);
    expect(searches).toHaveBeenCalledTimes(730);
  });

  it("stops unobserved annual work and leaves the year available to retry", async () => {
    const city = { latitude: 42.32, longitude: -71.08 };
    const timeZone = "America/New_York";
    const view = new AbortController();
    const context = createAstronomyContext(city, timeZone, { signal: view.signal });
    const searches = vi.spyOn(Astronomy, "SearchRiseSet");
    const scan = context.getYearlySunExtremesAsync(2041, null);
    const rejection = expect(scan).rejects.toMatchObject({ name: "AbortError" });
    await Promise.resolve();
    view.abort();
    await rejection;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(searches.mock.calls.length).toBeLessThan(40);

    const retry = createAstronomyContext(city, timeZone);
    const summary = await retry.getYearlySunExtremesAsync(2041, null);
    expect(summary.longestDayDateParts?.month).toBe(6);
    expect(searches).toHaveBeenCalledTimes(730);
  });

  it("keeps the annual cache warm while scanning other cities for milestones", async () => {
    const boston = { latitude: 42.35, longitude: -71.09 };
    const timeZone = "America/New_York";
    const initial = createAstronomyContext(boston, timeZone);
    const summary = await initial.getYearlySunExtremesAsync(2040, null);
    for (const city of MAJOR_CITIES.slice(0, 12)) {
      hasMilestoneToday(city, () => ({ year: 2040, month: 1, day: 10 }));
    }

    const searches = vi.spyOn(Astronomy, "SearchRiseSet");
    const current = createAstronomyContext(boston, timeZone);
    expect(await current.getYearlySunExtremesAsync(2040, null)).toEqual(summary);
    expect(searches).not.toHaveBeenCalled();
  });

  it("uses sea level when the geocoder marks elevation unavailable", () => {
    const location = { latitude: 69.6489, longitude: 18.9551 };
    const timeZone = "Europe/Oslo";
    const dateParts = { year: 2026, month: 3, day: 15 };
    const astronomy = createAstronomyContext({ ...location, elevation: -9999 }, timeZone);
    const seaLevel = createAstronomyContext({ ...location, elevation: 0 }, timeZone);

    const { sunset } = astronomy.getSunEvents(dateParts);
    expect(sunset.date).toEqual(seaLevel.getSunEvents(dateParts).sunset.date);
  });

  it("includes the first day's gain in the seven-day minimum", () => {
    const context = createAstronomyContext(
      { latitude: 42.36, longitude: -71.06 },
      "America/New_York"
    );
    const today = { year: 2026, month: 2, day: 10 };
    const first = context.getDaylightMinutesForDateParts(addDaysToDateParts(today, -6));
    const previous = context.getDaylightMinutesForDateParts(addDaysToDateParts(today, -7));
    expect(context.getDaylightDailyGainThisWeekMin(today)).toBeCloseTo(first - previous, 8);
  });

  it("bases peak daylight gain on duration rather than DST clock jumps", async () => {
    for (const { location, timeZone, hemisphere } of [
      {
        location: { latitude: 40.71, longitude: -74.01 },
        timeZone: "America/New_York",
        hemisphere: "north",
      },
      {
        location: { latitude: -33.87, longitude: 151.21 },
        timeZone: "Australia/Sydney",
        hemisphere: "south",
      },
    ]) {
      const context = createAstronomyContext(location, timeZone);
      const peak = await context.getYearlySunExtremesAsync(2026, null);
      const dst = context.findNextDaylightSavingsStart(
        context.getPreviousSeasonDateParts(peak.maxDailyGainDateParts, hemisphere, "winter")
      );
      expect(peak.maxDailyGainMinutes).toBeGreaterThan(0);
      expect(compareDateParts(peak.maxDailyGainDateParts, dst)).not.toBe(0);
    }
  });
  it("finds the winter latest-sunrise turning point across hemispheres", async () => {
    const cases = [
      {
        location: { latitude: 40.71, longitude: -74.01 },
        timeZone: "America/New_York",
        today: { year: 2026, month: 1, day: 1 },
        hemisphere: "north",
        expectedMonth: 1,
      },
      {
        location: { latitude: 25.76, longitude: -80.19 },
        timeZone: "America/New_York",
        today: { year: 2026, month: 1, day: 1 },
        hemisphere: "north",
        expectedMonth: 1,
      },
      {
        location: { latitude: -33.87, longitude: 151.21 },
        timeZone: "Australia/Sydney",
        today: { year: 2026, month: 7, day: 1 },
        hemisphere: "south",
        expectedMonth: 7,
      },
    ];
    for (const { location, timeZone, today, hemisphere, expectedMonth } of cases) {
      const context = createAstronomyContext(location, timeZone);
      const winter = context.getPreviousSeasonDateParts(today, hemisphere, "winter");
      const passed = await context.findLatestSunrisePassedAsync(winter);
      expect(passed?.month).toBe(expectedMonth);
      expect(context.getSunEvents(passed).sunrise).not.toBe(null);
    }
  });

  it("reports the latest sunrise the day before earlier sunrises begin", async () => {
    const context = createAstronomyContext(
      { latitude: 40.7128, longitude: -74.006 },
      "America/New_York"
    );
    const winter = { year: 2026, month: 12, day: 21 };
    const latest = await context.findLatestSunriseAsync(winter);
    expect(latest.dateParts).toEqual({ year: 2027, month: 1, day: 4 });
    expect(latest.minutes).toBeCloseTo(440.2, 0);
    expect(latest.minutes).toBe(context.getSunriseMinutesForDateParts(latest.dateParts));
    expect(await context.findLatestSunrisePassedAsync(winter)).toEqual({
      year: 2027,
      month: 1,
      day: 5,
    });
  });

  it("omits the latest-sunrise peak when polar night interrupts the winter window", async () => {
    const context = createAstronomyContext(
      { latitude: 71.29058, longitude: -156.78873 },
      "America/Anchorage"
    );
    const winter = context.getPreviousSeasonDateParts(
      { year: 2026, month: 12, day: 21 },
      "north",
      "winter"
    );
    expect(await context.findLatestSunrisePassedAsync(winter)).toBe(null);
    expect(await context.findLatestSunriseAsync(winter)).toBe(null);
  });
  it("finds sustained sunrise thresholds after spring clock changes", async () => {
    const cases = [
      {
        location: { latitude: 40.71, longitude: -74.01 },
        timeZone: "America/New_York",
        today: { year: 2026, month: 3, day: 1 },
        hemisphere: "north",
        target: 7 * 60,
      },
      {
        location: { latitude: -33.87, longitude: 151.21 },
        timeZone: "Australia/Sydney",
        today: { year: 2026, month: 9, day: 1 },
        hemisphere: "south",
        target: 6 * 60,
      },
    ];
    for (const { location, timeZone, today, hemisphere, target } of cases) {
      const context = createAstronomyContext(location, timeZone);
      const winter = context.getPreviousSeasonDateParts(today, hemisphere, "winter");
      const summer = context.getNextSeasonDateParts(winter, hemisphere, "summer");
      const matches = await context.findStableSunriseThresholdsAsync(winter, summer, [target]);
      const match = matches.get(target);
      expect(match).toBeDefined();
      const clockChange = context.findNextDaylightSavingsStart(winter);
      expect(compareDateParts(match, clockChange)).toBe(1);
      const sunrise = context.getSunEvents(match).sunrise;
      expect(getMinutesSinceMidnight(sunrise.date, timeZone)).toBeLessThan(target);
    }
  });

  it("omits sunrise thresholds already met all winter and works without DST", async () => {
    const location = { latitude: 33.45, longitude: -112.07 };
    const context = createAstronomyContext(location, "America/Phoenix");
    const winter = context.getPreviousSeasonDateParts(
      { year: 2026, month: 2, day: 1 },
      "north",
      "winter"
    );
    const summer = context.getNextSeasonDateParts(winter, "north", "summer");
    const matches = await context.findStableSunriseThresholdsAsync(winter, summer, [
      8 * 60,
      7 * 60,
    ]);
    expect(matches.has(8 * 60)).toBe(false);
    expect(matches.get(7 * 60)).toBeDefined();
  });

  it("only picks actual sunrise days around polar night and midnight sun", async () => {
    const context = createAstronomyContext(
      { latitude: 71.29058, longitude: -156.78873 },
      "America/Anchorage"
    );
    const today = { year: 2026, month: 2, day: 1 };
    const winter = context.getPreviousSeasonDateParts(today, "north", "winter");
    const summer = context.getNextSeasonDateParts(winter, "north", "summer");
    const matches = await context.findStableSunriseThresholdsAsync(winter, summer, [
      8 * 60,
      7 * 60,
      6 * 60,
    ]);
    for (const dateParts of matches.values()) {
      expect(context.getSunEvents(dateParts).sunrise).not.toBe(null);
    }
  });
  it("finds a close daylight twin on the other side of summer in both hemispheres", async () => {
    const cases = [
      {
        location: { latitude: 42.36, longitude: -71.06 },
        timeZone: "America/New_York",
        today: { year: 2026, month: 9, day: 15 },
        hemisphere: "north",
        expectedSide: "before",
      },
      {
        location: { latitude: -33.87, longitude: 151.21 },
        timeZone: "Australia/Sydney",
        today: { year: 2026, month: 3, day: 15 },
        hemisphere: "south",
        expectedSide: "before",
      },
    ];
    for (const { location, timeZone, today, hemisphere, expectedSide } of cases) {
      const context = createAstronomyContext(location, timeZone);
      const twin = await context.findDaylightTwinAsync(today, hemisphere);
      const summer =
        expectedSide === "before"
          ? context.getPreviousSeasonDateParts(today, hemisphere, "summer")
          : context.getNextSeasonDateParts(today, hemisphere, "summer");
      expect(twin).not.toBe(null);
      expect(compareDateParts(twin, summer)).toBe(expectedSide === "before" ? -1 : 1);
      expect(
        Math.abs(
          context.getDaylightMinutesForDateParts(today) -
            context.getDaylightMinutesForDateParts(twin)
        )
      ).toBeLessThanOrEqual(3);
    }
  });

  it("omits a daylight twin during polar day or night", async () => {
    const context = createAstronomyContext(
      { latitude: 71.29058, longitude: -156.78873 },
      "America/Anchorage"
    );
    expect(await context.findDaylightTwinAsync({ year: 2026, month: 6, day: 21 }, "north")).toBe(
      null
    );
  });
  it("returns fallback values when Astronomy is unavailable", async () => {
    const original = globalThis.Astronomy;
    try {
      delete globalThis.Astronomy;
      const context = createAstronomyContext({ latitude: 0, longitude: 0 }, "UTC");
      const events = context.getSunEvents({ year: 2024, month: 1, day: 1 });
      expect(events.sunrise).toBe(null);
      expect(events.sunset).toBe(null);

      const extremes = context.getYearlySunExtremes(2024, null);
      expect(extremes.earliestSunsetMinutes).toBe(null);

      const asyncExtremes = await context.getYearlySunExtremesAsync(2024, null);
      expect(asyncExtremes.shortestDayMinutes).toBe(null);
    } finally {
      if (original) {
        globalThis.Astronomy = original;
      }
    }
  });
});

describe("polar region daylight calculations", () => {
  const barrow = { latitude: 71.29058, longitude: -156.78873 };
  const timeZone = "America/Anchorage";
  const findNextDaySunset = (context, year) => {
    const yearStart = { year, month: 1, day: 1 };
    const daysInYear = getDaysInYear(year);
    for (let offset = 0; offset < daysInYear; offset += 1) {
      const dateParts = addDaysToDateParts(yearStart, offset);
      const events = context.getSunEvents(dateParts);
      if (!events.sunset) {
        continue;
      }
      const sunsetDateParts = getLocalDateParts(events.sunset.date, timeZone);
      if (getDaysBetweenDateParts(dateParts, sunsetDateParts) === 1) {
        return { dateParts, sunsetDate: events.sunset.date };
      }
    }
    return null;
  };

  it("does not produce spuriously short daylight on polar transition days", () => {
    const context = createAstronomyContext(barrow, timeZone);
    const daylight = context.getDaylightMinutesForDateParts({
      year: 2026,
      month: 8,
      day: 14,
    });

    // The bug produced ~296 minutes (4h 56m) - which is incorrect
    // Expect null (transition day) or a reasonable value (> 10 hours)
    expect(daylight === null || daylight > 600).toBe(true);
  });

  it("finds correct shortest day in year 2026 (not in August)", async () => {
    const context = createAstronomyContext(barrow, timeZone);
    const extremes = await context.getYearlySunExtremesAsync(2026, null);

    // Shortest day should land in deep winter (not August)
    // The bug incorrectly picked August 14
    if (extremes.shortestDayDateParts) {
      expect([11, 12, 1, 2]).toContain(extremes.shortestDayDateParts.month);
    }
  });

  it("returns null for both sunrise and sunset during polar night", () => {
    const context = createAstronomyContext(barrow, timeZone);
    const events = context.getSunEvents({ year: 2026, month: 12, day: 21 });

    // During polar night (winter solstice), expect null sunrise and sunset
    expect(events.sunrise).toBe(null);
    expect(events.sunset).toBe(null);
  });

  it("returns null for both sunrise and sunset during polar day", () => {
    const context = createAstronomyContext(barrow, timeZone);
    const events = context.getSunEvents({ year: 2026, month: 6, day: 21 });

    // During polar day (summer solstice), expect null sunrise and sunset
    expect(events.sunrise).toBe(null);
    expect(events.sunset).toBe(null);
  });

  it("calculates reasonable daylight for November 18 (actual short day)", () => {
    const context = createAstronomyContext(barrow, timeZone);
    const daylight = context.getDaylightMinutesForDateParts({
      year: 2026,
      month: 11,
      day: 18,
    });

    // November 18 should have very short daylight (around 1 hour = 60 mins)
    // or null if it's already polar night
    expect(daylight === null || daylight < 120).toBe(true);
  });

  it("calculates reasonable daylight for August 15", () => {
    const context = createAstronomyContext(barrow, timeZone);
    const daylight = context.getDaylightMinutesForDateParts({
      year: 2026,
      month: 8,
      day: 15,
    });

    // August 15 should have long daylight (reported as 18h 44m = 1124 mins)
    // or null if it's a transition day
    expect(daylight === null || daylight > 600).toBe(true);
  });

  it("finds sunset threshold milestones after polar night", () => {
    const context = createAstronomyContext(barrow, timeZone);
    const winterSolstice = context.getPreviousSeasonDateParts(
      { year: 2026, month: 1, day: 30 },
      "north",
      "winter"
    );
    const match = context.findFirstSunsetAfter(winterSolstice, 16 * 60);
    expect(match).not.toBe(null);
    const sunsetMinutes = context.getSunsetMinutesForDateParts(match?.dateParts);
    expect(sunsetMinutes).not.toBe(null);
    expect(sunsetMinutes).toBeGreaterThanOrEqual(16 * 60);
  });

  it("finds daylight duration milestones after polar night", () => {
    const context = createAstronomyContext(barrow, timeZone);
    const winterSolstice = context.getPreviousSeasonDateParts(
      { year: 2026, month: 1, day: 30 },
      "north",
      "winter"
    );
    const match = context.findFirstDaylightAtLeast(winterSolstice, 10 * 60);
    expect(match).not.toBe(null);
    const daylight = context.getDaylightMinutesForDateParts(match?.dateParts);
    expect(daylight).not.toBe(null);
    expect(daylight).toBeGreaterThanOrEqual(10 * 60);
  });

  it("finds daylight gain milestones after polar night", () => {
    const context = createAstronomyContext(barrow, timeZone);
    const winterSolstice = context.getPreviousSeasonDateParts(
      { year: 2026, month: 1, day: 30 },
      "north",
      "winter"
    );
    const match = context.findFirstDaylightGain(winterSolstice, 30);
    expect(match).not.toBe(null);
    const daylight = context.getDaylightMinutesForDateParts(match?.dateParts);
    expect(daylight).not.toBe(null);
    expect(daylight).toBeGreaterThanOrEqual(30);
  });

  it("normalizes next-day sunsets beyond 24h for threshold and extremes logic", () => {
    const context = createAstronomyContext(barrow, timeZone);
    const nextDaySunset = findNextDaySunset(context, 2026);
    expect(nextDaySunset).not.toBe(null);
    if (!nextDaySunset) {
      return;
    }

    const rawMinutes = getMinutesSinceMidnight(nextDaySunset.sunsetDate, timeZone);
    const normalizedMinutes = context.getSunsetMinutesForDateParts(nextDaySunset.dateParts);
    expect(rawMinutes).toBeLessThan(24 * 60);
    expect(normalizedMinutes).toBeGreaterThanOrEqual(24 * 60);
    expect(normalizedMinutes - rawMinutes).toBeCloseTo(
      24 * 60 + nextDaySunset.sunsetDate.getUTCMilliseconds() / 60000,
      5
    );
  });
});

describe("polar aggregate daylight", () => {
  it("includes 0/1440 minute days in extrema, percentile and winter means", async () => {
    const context = createAstronomyContext(
      { latitude: 78.2232, longitude: 15.6469 },
      "Arctic/Longyearbyen"
    );
    const today = { year: 2026, month: 9, day: 1 };
    const duration = context.getDaylightMinutesForDateParts(today);
    const extrema = await context.getYearlySunExtremesAsync(2026, duration);
    expect(extrema.shortestDayMinutes).toBe(0);
    expect(extrema.longestDayMinutes).toBe(1440);
    // Independent sum of complete normal days and event-free polar days/nights.
    const measured = (parts) => {
      const value = context.getDaylightMinutesForDateParts(parts);
      if (value !== null) return value;
      const events = context.getSunEvents(parts);
      if (events.sunrise || events.sunset) return null;
      return context.getPolarState(parts) === "polar-day" ? 1440 : 0;
    };
    let lower = 0;
    for (let day = 0; day < 365; day += 1) {
      const value = measured(addDaysToDateParts({ year: 2026, month: 1, day: 1 }, day));
      if (value !== null && value < duration) lower += 1;
    }
    expect(extrema.daysWithLessDaylight).toBe(lower);
    expect(lower).toBeGreaterThan(200);
    let total = 0;
    let count = 0;
    for (let day = 0; day < 90; day += 1) {
      const value = measured(addDaysToDateParts({ year: 2026, month: 12, day: 1 }, day));
      if (value !== null) {
        total += value;
        count += 1;
      }
    }
    const average = await context.getAverageWinterDaylightAsync(
      { year: 2026, month: 12, day: 21 },
      "north"
    );
    expect(count).toBe(90);
    expect(average).toBeCloseTo(total / count, 8);
    expect(average).toBeLessThan(50);
    // Raw event API still distinguishes a polar night from a normal measured day.
    expect(context.getDaylightMinutesForDateParts({ year: 2026, month: 12, day: 21 })).toBe(null);
  });
});

// Near the midnight sun a sunrise can fall just before midnight, after that
// evening's sunset; the next sunset is then tomorrow evening's.
describe("sunrise after the evening sunset", () => {
  const moscow = "Europe/Moscow";
  const vorkuta = { latitude: 67.5, longitude: 64.03 };
  const day = (month, date) => ({ year: 2026, month, day: date });
  const clock = (context, parts) => Math.floor(context.getSunsetMinutesForDateParts(parts));
  const utc = (event) => event.date.toISOString().slice(0, 16);

  it("shows Vorkuta's own sunset and keeps the day length", async () => {
    const context = createAstronomyContext(vorkuta, moscow);
    const parts = day(5, 23);
    const { sunrise, sunset } = context.getSunEvents(parts);
    expect(utc(sunrise)).toBe("2026-05-23T20:51");
    expect(utc(sunset)).toBe("2026-05-23T18:29");
    expect(getLocalDateParts(sunset.date, moscow)).toEqual(parts);
    expect(context.getDaylightMinutesForDateParts(parts)).toBeCloseTo(1305.196, 2);
    const extremes = await context.getYearlySunExtremesAsync(2026, null);
    const delta = context.getSunsetMinutesForDateParts(parts) - extremes.earliestSunsetMinutes;
    expect(Math.floor(delta)).toBe(640);
  });

  it("gives each July date its own sunset", () => {
    const context = createAstronomyContext(vorkuta, moscow);
    expect([14, 18, 19].map((date) => clock(context, day(7, date)))).toEqual([1347, 1307, 1300]);
    expect(context.getDaylightMinutesForDateParts(day(7, 14))).toBeCloseTo(1381.81, 2);
  });

  it("does not repeat Naryan-Mar's July 16 sunset on July 15", () => {
    const context = createAstronomyContext({ latitude: 67.64, longitude: 53 }, moscow);
    expect(utc(context.getSunEvents(day(7, 15)).sunset)).toBe("2026-07-15T20:09");
    expect(utc(context.getSunEvents(day(7, 16)).sunset)).toBe("2026-07-16T19:56");
  });

  it("applies in the southern hemisphere at Vostok station", () => {
    const zone = "Antarctica/Vostok";
    const context = createAstronomyContext({ latitude: -78.46, longitude: 106.84 }, zone);
    for (const parts of [day(2, 21), day(2, 23), day(10, 16), day(10, 19)]) {
      const { sunrise, sunset } = context.getSunEvents(parts);
      expect(sunset.date < sunrise.date).toBe(true);
      expect(getLocalDateParts(sunset.date, zone)).toEqual(parts);
      expect(context.getDaylightMinutesForDateParts(parts)).toBeGreaterThan(20 * 60);
    }
  });

  it("has no sunset when the date has no evening sunset of its own", () => {
    // A clock far from solar time puts the short night across local noon.
    const context = createAstronomyContext(vorkuta, "Etc/GMT+7");
    const parts = day(5, 26);
    const { sunrise, sunset } = context.getSunEvents(parts);
    expect(sunrise).not.toBe(null);
    expect(sunset).toBe(null);
    expect(context.getSunsetMinutesForDateParts(parts)).toBe(null);
    expect(context.getDaylightMinutesForDateParts(parts)).toBeCloseTo(1354.828, 2);
    expect(context.getPolarState(parts)).toBe("normal");
  });

  it("leaves real after-midnight sunsets on the following day", () => {
    const cases = [
      [{ latitude: 69.65, longitude: 18.96 }, "Europe/Oslo", day(7, 26), "2026-07-26T22:12"],
      [{ latitude: 71.29, longitude: -156.79 }, "America/Anchorage", day(8, 2), "2026-08-03T09:42"],
    ];
    for (const [location, zone, parts, expected] of cases) {
      const context = createAstronomyContext(location, zone);
      const events = context.getSunEvents(parts);
      expect(utc(events.sunset)).toBe(expected);
      expect(events).not.toHaveProperty("followingSunset");
      expect(context.getSunsetMinutesForDateParts(parts)).toBeGreaterThan(24 * 60);
    }
  });
});
