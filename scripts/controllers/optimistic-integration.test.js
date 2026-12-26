// @vitest-environment jsdom
import { beforeAll, describe, it, expect, vi } from "vitest";
import { createAstronomyContext } from "../utils/astronomy-utils.js";
import { addDaysToDateParts, compareDateParts, createDateFormatter } from "../utils/date-utils.js";
import { getSeasonalContextAsync } from "../services/seasonal-insights-service.js";
import {
  calculateSunMetrics,
  calculateDeltas,
  buildMessageData,
  buildUpcomingMilestones,
  updateDaylightForLocation,
} from "./daylight-controller.js";
import { updateOptimisticMessage } from "./optimistic-controller.js";
import { getOptimisticMessageOptions } from "../messages.js";
import { SUNRISE_THRESHOLD_MILESTONES } from "../milestones.js";
import { getOptimisticDebugState, getUpcomingMilestones } from "../state/app-state.js";

beforeAll(async () => {
  const module = await import("../../astronomy-engine/astronomy.browser.js");
  if (!globalThis.Astronomy && module?.default) globalThis.Astronomy = module.default;
});

const location = { latitude: 42.3601, longitude: -71.0589 };
const build = async (
  today,
  loc = location,
  hemisphere = "north",
  timezone = "America/New_York"
) => {
  const astronomy = createAstronomyContext(loc, timezone);
  const metrics = await calculateSunMetrics(astronomy, today, hemisphere);
  const seasonal = await getSeasonalContextAsync(astronomy, today, hemisphere);
  const data = (
    await buildMessageData(
      astronomy,
      today,
      metrics,
      calculateDeltas(metrics),
      hemisphere,
      timezone,
      () => "",
      seasonal
    )
  ).messageData;
  const milestones = await buildUpcomingMilestones(
    astronomy,
    today,
    metrics,
    hemisphere,
    timezone,
    (x) => String(x),
    "normal",
    new Map(),
    null,
    metrics.yearlyExtremes.maxDailyGainDateParts,
    seasonal
  );
  return { astronomy, metrics, seasonal, data, ...milestones };
};

describe("messages and milestones share real seasonal calculations", () => {
  it("celebrates the improving day and keeps a positive numeric outlook", async () => {
    const before = await build({ year: 2026, month: 12, day: 8 });
    expect(before.todayMilestone?.id).not.toBe("earliest-sunset");
    const on = await build({ year: 2026, month: 12, day: 9 });
    expect(on.todayMilestone.id).toBe("earliest-sunset");
    expect(on.todayMilestone.todayHeadline).toBe("Sunsets are getting later again!");
    expect(on.todayMilestone.todayLede).toMatch(/In two weeks, sunset will be \d+ minutes later/);
  });
  it("finds a sunset threshold crossed before the winter solstice", async () => {
    const loc = { ...location, longitude: -75.5 };
    const result = await build({ year: 2026, month: 12, day: 1 }, loc);
    const threshold = result.upcoming.find((milestone) => milestone.id === "sunset-after-430");
    expect(threshold).toBeDefined();
    expect(compareDateParts(threshold.dateParts, { year: 2026, month: 12, day: 21 })).toBe(-1);
    expect(
      result.astronomy.getSunsetMinutesForDateParts(threshold.dateParts)
    ).toBeGreaterThanOrEqual(990);
    expect(
      result.astronomy.getSunsetMinutesForDateParts(addDaysToDateParts(threshold.dateParts, -1))
    ).toBeLessThan(990);
  });
  it("uses the shortest-day baseline for all four daylight gain milestones", async () => {
    const result = await build({ year: 2026, month: 12, day: 22 });
    const season = result.seasonal.pastDaylight;
    for (const minutes of [30, 60, 90, 120]) {
      const milestone = result.upcoming.find((item) => item.id === `gain-${minutes}`);
      const gain =
        result.astronomy.getDaylightMinutesForDateParts(milestone.dateParts) -
        season.shortestDayMinutes;
      const previousGain =
        result.astronomy.getDaylightMinutesForDateParts(
          addDaysToDateParts(milestone.dateParts, -1)
        ) - season.shortestDayMinutes;
      expect(gain).toBeGreaterThanOrEqual(minutes);
      expect(previousGain).toBeLessThan(minutes);
      expect(milestone.todayHeadline).toContain("since the shortest day");
    }
  });
  it("keeps the sunrise/DST copy and gives a shared-day turnaround priority", async () => {
    const result = await build({ year: 2026, month: 12, day: 9 });
    const withSunrise = await buildUpcomingMilestones(
      result.astronomy,
      { year: 2026, month: 12, day: 9 },
      result.metrics,
      "north",
      "America/New_York",
      () => "",
      "normal",
      new Map(),
      { year: 2026, month: 12, day: 9 },
      null,
      result.seasonal
    );
    expect(withSunrise.todayMilestone.id).toBe("earliest-sunset");
    const dst = result.upcoming.find((item) => item.id === "dst-start");
    expect(dst.title).toBe("Daylight saving time starts");
    expect(dst.todayHeadline).toBe("Daylight Saving Time starts today.");
    expect(dst.todayLede).toBe("Don't forget to spring forward.");
  });
  it("celebrates a crossed dynamic half-hour target instead of skipping it", async () => {
    const result = await build({ year: 2026, month: 4, day: 8 });
    const season = result.seasonal.pastSunset;
    const crossing = result.astronomy.findFirstSunsetAfter(season.earliestSunsetDateParts, 1170);
    const on = await build(crossing.dateParts);
    expect(on.todayMilestone?.id).toBe("next-sunset-1170");
    expect(on.todayMilestone.todayHeadline).toBe("Sunset is now after 1170!");
    expect(on.upcoming.some((item) => item.id === "next-sunset-1170")).toBe(false);
  });
  it("does not celebrate a fake longest day when midnight sun ends", async () => {
    const loc = { latitude: 78.2232, longitude: 15.6469 };
    const result = await build(
      { year: 2026, month: 8, day: 25 },
      loc,
      "north",
      "Arctic/Longyearbyen"
    );
    expect(result.todayMilestone).toBeUndefined();
    expect(result.upcoming.find((item) => item.id === "first-sunset")?.informationalOnly).toBe(
      true
    );
  });
  it("sets valid lengthening and equinox flags across southern winter", async () => {
    const result = await build(
      { year: 2026, month: 8, day: 10 },
      { latitude: -33.87, longitude: 151.21 },
      "south",
      "Australia/Sydney"
    );
    expect(result.data.after_winter_solstice).toBe(1);
    expect(result.data.before_spring_equinox).toBe(1);
    expect(result.data.days_are_lengthening).toBe(1);
    const options = getOptimisticMessageOptions(result.data, 8, "south");
    expect(options.find((message) => message.id === "accelerating")).toBeDefined();
  });
});

describe("sunrise facts from real astronomy", () => {
  const newYork = { latitude: 40.7128, longitude: -74.006 };
  const cities = {
    newYork: [newYork, "north", "America/New_York"],
    london: [{ latitude: 51.5074, longitude: -0.1278 }, "north", "Europe/London"],
    sydney: [{ latitude: -33.87, longitude: 151.21 }, "south", "Australia/Sydney"],
    phoenix: [{ latitude: 33.45, longitude: -112.07 }, "north", "America/Phoenix"],
    tromso: [{ latitude: 69.65, longitude: 18.96 }, "north", "Europe/Oslo"],
  };
  const on = async (city, year, month, day) => {
    const [loc, hemisphere, timeZone] = cities[city];
    const result = await build({ year, month, day }, loc, hemisphere, timeZone);
    return {
      ...result,
      deltas: calculateDeltas(result.metrics),
      sunrise: getOptimisticMessageOptions(result.data, month, hemisphere).filter((message) =>
        message.id.startsWith("sunrise-")
      ),
    };
  };

  it("measures from winter's latest sunrise, not the calendar year's", async () => {
    const { metrics, deltas } = await on("newYork", 2026, 10, 31);
    expect(metrics.latestSunrise.dateParts).toEqual({ year: 2027, month: 1, day: 4 });
    expect(metrics.latestSunrise.minutes).toBeCloseTo(440.2, 0);
    // Oct 31's DST sunrise (7:25) is later than any this winter.
    expect(metrics.todaySunriseMinutes).toBeCloseTo(445.3, 0);
    expect(deltas.sunriseLatestDelta).toBeCloseTo(-5.1, 0);
  });
  it("moves to the next winter at the summer solstice", async () => {
    const before = await on("newYork", 2026, 6, 20);
    expect(before.metrics.latestSunrise.dateParts).toEqual({ year: 2026, month: 1, day: 4 });
    const after = await on("newYork", 2026, 6, 21);
    expect(after.metrics.latestSunrise.dateParts).toEqual({ year: 2027, month: 1, day: 4 });
    expect(after.data.after_sunrise_turnaround).toBe(0);
  });
  it("leaves sunset and daylight comparisons alone while late December mornings worsen", async () => {
    const { metrics, deltas, data, sunrise } = await on("newYork", 2026, 12, 26);
    expect(metrics.earlierSunrisesDateParts).toEqual({ year: 2027, month: 1, day: 5 });
    expect(deltas.sunriseMonthDelta).toBeCloseTo(-23.2, 0);
    expect(deltas.sunriseWeekDelta).toBeCloseTo(-3.2, 0);
    expect(deltas.sunriseGainToday).toBeLessThan(0);
    expect(deltas.sunriseComparisonMode).toBe("none");
    expect(deltas.sunriseComparisonDelta).toBe(null);
    expect(deltas.comparisonMode).toBe("week");
    expect(deltas.sunsetComparisonDelta).toBeCloseTo(3.8, 0);
    expect(deltas.daylightComparisonDelta).toBeCloseTo(0.6, 0);
    expect(data.after_sunrise_turnaround).toBe(0);
    expect(sunrise).toEqual([]);
  });
  it("celebrates the clocks falling back for exactly one week", async () => {
    for (const day of [1, 7]) {
      const { deltas, data, sunrise } = await on("newYork", 2026, 11, day);
      expect(data.clocks_fell_back_this_week).toBe(1);
      expect(deltas.sunriseComparisonMode).toBe("month");
      expect(sunrise.map((message) => message.headline)).toEqual([
        "Sunrise is 52 minutes earlier than a week ago.",
      ]);
    }
    const later = await on("newYork", 2026, 11, 8);
    expect(later.data.clocks_fell_back_this_week).toBe(0);
    expect(later.sunrise).toEqual([]);
  });
  it("makes no sunrise claim when clocks spring forward", async () => {
    const { deltas, data, sunrise } = await on("newYork", 2026, 3, 8);
    expect(data.clocks_fell_back_this_week).toBe(0);
    expect(deltas.sunriseWeekDelta).toBeCloseTo(-49, 0);
    expect(deltas.sunriseMonthDelta).toBeCloseTo(-20.4, 0);
    expect(deltas.sunriseComparisonMode).toBe("none");
    expect(sunrise).toEqual([]);
  });
  it("follows the southern hemisphere's winter and autumn clock change", async () => {
    const winter = await on("sydney", 2026, 8, 10);
    expect(winter.metrics.latestSunrise.dateParts).toEqual({ year: 2026, month: 7, day: 1 });
    expect(winter.metrics.earlierSunrisesDateParts).toEqual({ year: 2027, month: 7, day: 2 });
    expect(winter.deltas.sunriseLatestDelta).toBeCloseTo(21.3, 0);
    expect(winter.sunrise.map((message) => message.headline)).toEqual([
      "Sunrise is 21 minutes earlier than winter's latest sunrise.",
    ]);
    const autumn = await on("sydney", 2026, 4, 5);
    expect(autumn.sunrise.map((message) => message.id)).toEqual(["sunrise-clock-change"]);
  });
  it("stays quiet right after the clocks spring forward in either hemisphere", async () => {
    for (const [city, year, month, day] of [
      ["newYork", 2027, 3, 14],
      ["sydney", 2026, 10, 4],
    ]) {
      const { data, sunrise } = await on(city, year, month, day);
      expect(data.after_sunrise_turnaround).toBe(1);
      expect(data.sunrise_latest - data.sunrise_today).toBeGreaterThanOrEqual(10);
      expect(sunrise).toEqual([]);
    }
  });
  it("works without DST", async () => {
    const autumn = await on("phoenix", 2026, 11, 1);
    expect(autumn.data.clocks_fell_back_this_week).toBe(0);
    expect(autumn.sunrise).toEqual([]);
    const winter = await on("phoenix", 2026, 2, 15);
    expect(winter.metrics.latestSunrise.dateParts).toEqual({ year: 2026, month: 1, day: 8 });
    expect(winter.deltas.sunriseLatestDelta).toBeCloseTo(21, 0);
    expect(winter.sunrise.map((message) => message.id)).toEqual(["sunrise-latest"]);
  });
  it("gives nulls for a polar location", async () => {
    for (const month of [6, 12]) {
      const { metrics, deltas, sunrise } = await on("tromso", 2026, month, 26);
      expect(metrics.todaySunriseMinutes).toBe(null);
      expect(metrics.latestSunrise).toBe(null);
      expect(metrics.earlierSunrisesDateParts).toBe(null);
      expect(deltas.sunriseLatestDelta).toBe(null);
      expect(deltas.sunriseComparisonMode).toBe("none");
      expect(sunrise).toEqual([]);
    }
  });
  it(
    "adds at most one message all year without displacing any other",
    { timeout: 60000 },
    async () => {
      for (const city of ["newYork", "london", "sydney"]) {
        const [, hemisphere] = cities[city];
        for (let offset = 0; offset < 365; offset += 3) {
          const date = addDaysToDateParts({ year: 2026, month: 1, day: 1 }, offset);
          const { data, upcoming, sunrise } = await on(city, date.year, date.month, date.day);
          const pool = (input) =>
            getOptimisticMessageOptions(input, date.month, hemisphere, upcoming).map((m) => m.id);
          const all = pool(data);
          expect(sunrise.length).toBeLessThanOrEqual(1);
          expect(all.filter((id) => !id.startsWith("sunrise-"))).toEqual(
            pool({ ...data, sunrise_today: null })
          );
        }
      }
    }
  );
});

describe("polar and edge days from real astronomy", () => {
  const places = {
    vorkuta: [67.5, 64.03, "Europe/Moscow"],
    newYork: [40.7128, -74.006, "America/New_York"],
    tromso: [69.6492, 18.9553, "Europe/Oslo"],
    utqiagvik: [71.2906, -156.7886, "America/Anchorage"],
    longyearbyen: [78.2232, 15.6267, "Arctic/Longyearbyen"],
    mcmurdo: [-77.8419, 166.6863, "Antarctica/McMurdo"],
    rothera: [-67.5678, -68.1258, "Antarctica/Rothera"],
  };
  const on = (place, year, month, day) => {
    const [latitude, longitude, timeZone] = places[place];
    const hemisphere = latitude < 0 ? "south" : "north";
    return build({ year, month, day }, { latitude, longitude }, hemisphere, timeZone);
  };
  const sunriseIds = (data, month) =>
    getOptimisticMessageOptions(data, month, "north")
      .map((message) => message.id)
      .filter((id) => id.startsWith("sunrise-"));
  const show = async (place, year, month, day) => {
    const [latitude, longitude, timezone] = places[place];
    let args;
    await updateDaylightForLocation({
      location: { name: place, latitude, longitude, timezone },
      dom: {},
      getActiveDateParts: () => ({ year, month, day }),
      syncDatePicker: () => {},
      updateOptimisticMessage: (value) => (args = value),
      formatters: createDateFormatter("en-US"),
      fallbackTimeZone: timezone,
    });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    updateOptimisticMessage(args);
    log.mockRestore();
    return getOptimisticDebugState().displayedOptions;
  };

  it("never reports a day-long change when a sun time crosses midnight", async () => {
    const july = calculateDeltas((await on("vorkuta", 2026, 7, 22)).metrics);
    expect(july.sunriseWeekDelta).toBeLessThan(0);
    expect(july.sunriseWeekDelta).toBeGreaterThan(-720);
    expect(july.sunriseComparisonMode).toBe("none");
    const { metrics, data } = await on("vorkuta", 2026, 5, 23);
    const may = calculateDeltas(metrics);
    expect(may.sunsetGainToday).toBeGreaterThan(0);
    expect(may.sunsetGainToday).toBeLessThan(60);
    expect(Math.abs(data.sunset_today - data.sunset_one_month_ago)).toBeLessThan(720);
    expect(may.sunsetEarliestDelta).toBe(
      metrics.todaySunsetMinutes - metrics.yearlyExtremes.earliestSunsetMinutes
    );
  });
  it("does not compare with a month ago over a few seconds", async () => {
    const deltas = calculateDeltas((await on("newYork", 2026, 6, 29)).metrics);
    expect(deltas.sunriseMonthDelta).toBeGreaterThan(0);
    expect(deltas.sunriseMonthDelta).toBeLessThan(1);
    expect(deltas.sunriseComparisonMode).toBe("none");
  });
  it("says nothing about the clock change when polar night follows", async () => {
    const { data } = await on("utqiagvik", 2026, 11, 7);
    expect(data.clocks_fell_back_this_week).toBe(1);
    expect(data.sunrise_latest).toBe(null);
    expect(sunriseIds(data, 11)).toEqual([]);
  });
  it("compares with last week after polar night", async () => {
    const { data } = await on("tromso", 2027, 2, 19);
    expect(sunriseIds(data, 2)).toEqual(["sunrise-week"]);
  });
  it("words the morning threshold so it holds after the clocks go forward", () => {
    for (const milestone of SUNRISE_THRESHOLD_MILESTONES) {
      expect(milestone.todayLede).toBe("Mornings are getting brighter.");
    }
  });
  it("lists the sun's return first on its date", async () => {
    await show("tromso", 2027, 1, 5);
    const [first, second] = getUpcomingMilestones();
    expect(first.id).toBe("first-sunrise");
    expect(second.offsetDays).toBe(first.offsetDays);
  });
  it.each([
    ["tromso", 5, 18],
    ["utqiagvik", 5, 10],
    ["longyearbyen", 4, 18],
    ["mcmurdo", 10, 23],
    ["rothera", 11, 29],
  ])("announces the midnight sun in %s on %i/%i", async (place, month, day) => {
    expect(await show(place, 2026, month, day)).toEqual([
      { headline: "The midnight sun begins today.", lede: "The sun won't set tonight." },
    ]);
  });
  it("keeps the general copy when the midnight sun ends", async () => {
    const [copy] = await show("vorkuta", 2026, 7, 19);
    expect(copy.headline).toBe("Sunlight looks different here.");
  });
});
