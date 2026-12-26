// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  buildUpcomingMilestones,
  getUpcomingSunriseThresholdsAsync,
  getUpcomingLatestSunriseAsync,
  getUpcomingFastestGainAsync,
  calculateSunMetrics,
  calculateDeltas,
  updateStatsUI,
  updateDaylightForLocation,
  _abortDaylightUpdate,
} from "./daylight-controller.js";

const buildStatsDom = () => {
  const makeValue = () => document.createElement("span");
  const makeRow = () => document.createElement("div");
  return {
    sunsetTimeValue: makeValue(),
    sunsetEarliestDeltaValue: makeValue(),
    daylightDurationValue: makeValue(),
    daylightShortestDeltaValue: makeValue(),
    sunsetEarliestRow: makeRow(),
    daylightShortestRow: makeRow(),
    sunsetComparisonRow: makeRow(),
    daylightComparisonRow: makeRow(),
    sunsetComparisonDeltaValue: makeValue(),
    daylightComparisonDeltaValue: makeValue(),
    sunsetEarliestReference: makeValue(),
    sunsetComparisonReference: makeValue(),
    daylightShortestReference: makeValue(),
    daylightComparisonReference: makeValue(),
  };
};

const buildStatsMetrics = (overrides = {}) => ({
  todayEvents: { sunset: null },
  weekEvents: { sunset: null },
  monthEvents: { sunset: null },
  weekParts: { year: 2026, month: 1, day: 1 },
  monthParts: { year: 2026, month: 1, day: 1 },
  todayDaylight: null,
  weekDaylight: null,
  monthDaylight: null,
  referenceYear: 2026,
  yearlyExtremes: {
    earliestSunsetMinutes: null,
    earliestSunsetDateParts: null,
    shortestDayMinutes: null,
    shortestDayDateParts: null,
  },
  ...overrides,
});

const baseDeltas = {
  sunsetEarliestDelta: null,
  daylightShortestDelta: null,
  comparisonMode: "none",
  sunsetComparisonDelta: null,
  daylightComparisonDelta: null,
};

const stubFormatters = {
  formatTime: () => "5:00 PM",
  formatTimeFromMinutes: () => "5:00 PM",
  formatShortDateFromParts: () => "Jan 1",
};

const isSameDateParts = (left, right) =>
  Boolean(left && right) &&
  left.year === right.year &&
  left.month === right.month &&
  left.day === right.day;

const buildAstronomyStub = ({ sunriseDateParts = null, sunsetDateParts = null } = {}) => ({
  getPreviousSeasonDateParts: () => ({ year: 2026, month: 12, day: 1 }),
  getSunEvents: (parts) => ({
    sunrise: isSameDateParts(parts, sunriseDateParts) ? { date: new Date(0) } : null,
    sunset: isSameDateParts(parts, sunsetDateParts) ? { date: new Date(0) } : null,
  }),
  findSeasonalThresholdsAsync: async () => new Map(),
  getNextSeasonDateParts: () => null,
  findNextDaylightSavingsStartAsync: async () => null,
  getYearlySunExtremesAsync: async () => ({
    earliestSunsetDateParts: null,
    shortestDayDateParts: null,
    longestDayDateParts: null,
  }),
  getNextHalfHour: () => null,
  findNextSunsetThreshold: () => null,
  getDaylightMinutesForDateParts: () => 600,
  findFirstSunriseAsync: async () =>
    sunriseDateParts ? { dateParts: sunriseDateParts, offsetDays: 10 } : null,
  findFirstSunsetAsync: async () =>
    sunsetDateParts ? { dateParts: sunsetDateParts, offsetDays: 10 } : null,
});

describe("daylight-controller", () => {
  it("selects month comparison when deltas are positive", () => {
    const metrics = {
      todaySunsetMinutes: 1000,
      weekSunsetMinutes: 990,
      monthSunsetMinutes: 980,
      todayDaylight: 600,
      weekDaylight: 590,
      monthDaylight: 580,
      yearlyExtremes: {
        earliestSunsetMinutes: 900,
        shortestDayMinutes: 500,
        longestDayMinutes: 700,
      },
    };
    const deltas = calculateDeltas(metrics);
    expect(deltas.comparisonMode).toBe("month");
    expect(deltas.sunsetComparisonDelta).toBe(20);
    expect(deltas.daylightComparisonDelta).toBe(20);
  });

  it("falls back to week comparison when month is negative", () => {
    const metrics = {
      todaySunsetMinutes: 600,
      weekSunsetMinutes: 590,
      monthSunsetMinutes: 650,
      todayDaylight: 600,
      weekDaylight: 590,
      monthDaylight: 610,
      yearlyExtremes: {
        earliestSunsetMinutes: 500,
        shortestDayMinutes: 400,
        longestDayMinutes: 800,
      },
    };
    const deltas = calculateDeltas(metrics);
    expect(deltas.comparisonMode).toBe("week");
    expect(deltas.sunsetComparisonDelta).toBe(10);
  });

  it("disables comparison when both month and week are negative", () => {
    const metrics = {
      todaySunsetMinutes: 500,
      weekSunsetMinutes: 520,
      monthSunsetMinutes: 540,
      todayDaylight: 500,
      weekDaylight: 520,
      monthDaylight: 540,
      yearlyExtremes: {
        earliestSunsetMinutes: 480,
        shortestDayMinutes: 400,
        longestDayMinutes: 800,
      },
    };
    const deltas = calculateDeltas(metrics);
    expect(deltas.comparisonMode).toBe("none");
    expect(deltas.sunsetComparisonDelta).toBe(-40);
  });

  it("calculates fraction of loss completed", () => {
    const metrics = {
      todaySunsetMinutes: 600,
      weekSunsetMinutes: 590,
      monthSunsetMinutes: 580,
      todayDaylight: 600,
      weekDaylight: 590,
      monthDaylight: 580,
      yearlyExtremes: {
        earliestSunsetMinutes: 500,
        shortestDayMinutes: 400,
        longestDayMinutes: 800,
      },
    };
    const deltas = calculateDeltas(metrics);
    expect(deltas.fractionOfLossCompleted).toBeCloseTo(0.5, 5);
  });

  it("uses astronomy sunset minute helpers so post-midnight sunsets stay normalized", async () => {
    const sunsetMinuteValues = [1441.08, 1310.5, 1205.25, 1435.2];
    const astronomy = {
      getSunEvents: vi.fn(() => ({
        sunrise: { date: new Date(0) },
        sunset: { date: new Date(0) },
      })),
      getSunsetMinutesForDateParts: vi.fn(() => sunsetMinuteValues.shift() ?? null),
      getDaylightMinutesForDateParts: vi.fn(() => 600),
      getYearlySunExtremesAsync: vi.fn(async () => ({
        earliestSunsetMinutes: 1100,
        earliestSunsetDateParts: { year: 2026, month: 12, day: 1 },
        shortestDayMinutes: 500,
        shortestDayDateParts: { year: 2026, month: 12, day: 21 },
        longestDayMinutes: 900,
        longestDayDateParts: { year: 2026, month: 6, day: 21 },
        maxDailyGainMinutes: 2,
        maxDailyGainDateParts: { year: 2026, month: 1, day: 2 },
        daysWithLessDaylight: 0,
      })),
    };

    const metrics = await calculateSunMetrics(astronomy, { year: 2026, month: 4, day: 28 });
    expect(metrics.todaySunsetMinutes).toBe(1441.08);
    expect(metrics.weekSunsetMinutes).toBe(1310.5);
    expect(metrics.monthSunsetMinutes).toBe(1205.25);
    expect(metrics.yesterdaySunsetMinutes).toBe(1435.2);
    expect(astronomy.getSunsetMinutesForDateParts).toHaveBeenCalledTimes(4);
  });

  it("shows 24 hours of daylight during polar day", () => {
    const dom = buildStatsDom();
    const metrics = buildStatsMetrics();
    updateStatsUI(dom, metrics, baseDeltas, "UTC", stubFormatters, "polar-day");
    expect(dom.daylightDurationValue.textContent).toBe("24 hours");
  });

  it("shows 0 hours of daylight during polar night", () => {
    const dom = buildStatsDom();
    const metrics = buildStatsMetrics();
    updateStatsUI(dom, metrics, baseDeltas, "UTC", stubFormatters, "polar-night");
    expect(dom.daylightDurationValue.textContent).toBe("0 hours");
  });

  it("adds the first sunrise milestone during polar night", async () => {
    const astronomy = buildAstronomyStub({
      sunriseDateParts: { year: 2026, month: 1, day: 15 },
    });
    const metrics = {
      todaySunsetMinutes: null,
      yearlyExtremes: {
        earliestSunsetDateParts: null,
        shortestDayDateParts: null,
        longestDayDateParts: null,
      },
    };
    const { upcoming } = await buildUpcomingMilestones(
      astronomy,
      { year: 2026, month: 1, day: 1 },
      metrics,
      "north",
      "UTC",
      () => "",
      "polar-night"
    );
    expect(upcoming.some((milestone) => milestone.id === "first-sunrise")).toBe(true);
  });

  it("adds stable morning thresholds to the milestone card", async () => {
    const todayParts = { year: 2026, month: 3, day: 1 };
    const thresholdDay = { year: 2026, month: 3, day: 25 };
    const astronomy = buildAstronomyStub();
    const metrics = {
      todaySunsetMinutes: null,
      yearlyExtremes: {
        earliestSunsetDateParts: null,
        shortestDayDateParts: null,
        longestDayDateParts: null,
      },
    };
    const { upcoming } = await buildUpcomingMilestones(
      astronomy,
      todayParts,
      metrics,
      "north",
      "UTC",
      () => "",
      "normal",
      new Map([[7 * 60, thresholdDay]])
    );
    expect(upcoming.find((milestone) => milestone.id === "sunrise-before-7")?.dateParts).toEqual(
      thresholdDay
    );
  });

  it("celebrates the day after the latest winter sunrise", async () => {
    const todayParts = { year: 2026, month: 1, day: 8 };
    const astronomy = buildAstronomyStub();
    const metrics = {
      todaySunsetMinutes: null,
      yearlyExtremes: {
        earliestSunsetDateParts: null,
        shortestDayDateParts: null,
        longestDayDateParts: null,
      },
    };
    const { todayMilestone } = await buildUpcomingMilestones(
      astronomy,
      todayParts,
      metrics,
      "north",
      "UTC",
      () => "",
      "normal",
      new Map(),
      todayParts
    );
    expect(todayMilestone?.id).toBe("latest-sunrise-passed");
    expect(todayMilestone?.todayHeadline).toBe("Sunrise starts getting earlier today.");
  });

  it("uses next winter's latest-sunrise date after this year's turn", async () => {
    const previousWinter = { year: 2025, month: 12, day: 21 };
    const nextWinter = { year: 2026, month: 12, day: 21 };
    const astronomy = {
      getPreviousSeasonDateParts: () => previousWinter,
      getNextSeasonDateParts: () => nextWinter,
      findLatestSunrisePassedAsync: vi.fn(async (winter) =>
        isSameDateParts(winter, previousWinter)
          ? { year: 2026, month: 1, day: 8 }
          : { year: 2027, month: 1, day: 9 }
      ),
    };
    expect(
      await getUpcomingLatestSunriseAsync(astronomy, { year: 2026, month: 10, day: 1 }, "north")
    ).toEqual({ year: 2027, month: 1, day: 9 });
  });

  it("includes the fastest-gaining day as a milestone", async () => {
    const todayParts = { year: 2026, month: 3, day: 20 };
    const metrics = {
      todaySunsetMinutes: null,
      yearlyExtremes: {
        earliestSunsetDateParts: null,
        shortestDayDateParts: null,
        longestDayDateParts: null,
      },
    };
    const { todayMilestone } = await buildUpcomingMilestones(
      {
        ...buildAstronomyStub(),
        getDaylightMinutesForDateParts: (parts) => (isSameDateParts(parts, todayParts) ? 603 : 600),
      },
      todayParts,
      metrics,
      "north",
      "UTC",
      () => "",
      "normal",
      new Map(),
      null,
      todayParts
    );
    expect(todayMilestone?.id).toBe("fastest-daylight-gain");
  });

  it("gets next year's fastest gain after this year's has passed", async () => {
    const astronomy = {
      getYearlySunExtremesAsync: vi.fn(async () => ({
        maxDailyGainMinutes: 3,
        maxDailyGainDateParts: { year: 2027, month: 3, day: 18 },
      })),
    };
    const current = {
      maxDailyGainMinutes: 2,
      maxDailyGainDateParts: { year: 2026, month: 3, day: 19 },
    };
    expect(
      await getUpcomingFastestGainAsync(astronomy, { year: 2026, month: 10, day: 1 }, current)
    ).toEqual({ year: 2027, month: 3, day: 18 });
    expect(astronomy.getYearlySunExtremesAsync).toHaveBeenCalledWith(2027, null);
  });

  it("looks to the next brightening season after a threshold has passed", async () => {
    const previousWinter = { year: 2025, month: 12, day: 21 };
    const nextWinter = { year: 2026, month: 12, day: 21 };
    const astronomy = {
      getPreviousSeasonDateParts: () => previousWinter,
      getNextSeasonDateParts: (_dateParts, _hemisphere, season) =>
        season === "winter" ? nextWinter : { year: 2027, month: 6, day: 21 },
      findStableSunriseThresholdsAsync: vi.fn(async (winter) =>
        isSameDateParts(winter, previousWinter)
          ? new Map([[7 * 60, { year: 2026, month: 3, day: 25 }]])
          : new Map([[7 * 60, { year: 2027, month: 3, day: 24 }]])
      ),
    };
    const upcoming = await getUpcomingSunriseThresholdsAsync(
      astronomy,
      { year: 2026, month: 10, day: 1 },
      "north"
    );
    expect(upcoming.get(7 * 60)).toEqual({ year: 2027, month: 3, day: 24 });
  });

  it("adds the first sunset milestone during polar day", async () => {
    const astronomy = buildAstronomyStub({
      sunsetDateParts: { year: 2026, month: 7, day: 20 },
    });
    const metrics = {
      todaySunsetMinutes: null,
      yearlyExtremes: {
        earliestSunsetDateParts: null,
        shortestDayDateParts: null,
        longestDayDateParts: null,
      },
    };
    const { upcoming } = await buildUpcomingMilestones(
      astronomy,
      { year: 2026, month: 7, day: 1 },
      metrics,
      "north",
      "UTC",
      () => "",
      "polar-day"
    );
    expect(upcoming.some((milestone) => milestone.id === "first-sunset")).toBe(true);
  });

  it("prefers the first sunrise milestone when multiple milestones share the day", async () => {
    const todayParts = { year: 2026, month: 1, day: 15 };
    const astronomy = buildAstronomyStub({ sunriseDateParts: todayParts });
    const metrics = {
      todaySunsetMinutes: null,
      yearlyExtremes: {
        earliestSunsetDateParts: null,
        shortestDayDateParts: todayParts,
        longestDayDateParts: null,
      },
    };
    const { todayMilestone, upcoming } = await buildUpcomingMilestones(
      astronomy,
      todayParts,
      metrics,
      "north",
      "UTC",
      () => "",
      "normal"
    );
    expect(todayMilestone?.id).toBe("first-sunrise");
    expect(upcoming.some((milestone) => milestone.id === "first-sunrise")).toBe(false);
  });

  it("includes the first sunset milestone on the return day", async () => {
    const todayParts = { year: 2026, month: 7, day: 20 };
    const astronomy = buildAstronomyStub({ sunsetDateParts: todayParts });
    const metrics = {
      todaySunsetMinutes: null,
      yearlyExtremes: {
        earliestSunsetDateParts: null,
        shortestDayDateParts: null,
        longestDayDateParts: null,
      },
    };
    const { todayMilestone, upcoming } = await buildUpcomingMilestones(
      astronomy,
      todayParts,
      metrics,
      "north",
      "UTC",
      () => "",
      "normal"
    );
    expect(todayMilestone).toBeUndefined();
    expect(upcoming.find((milestone) => milestone.id === "first-sunset")?.informationalOnly).toBe(
      true
    );
  });
});

describe("sunrise details", () => {
  const rowIds = ["latest", "comparison", "countdown"];
  const render = (today, deltas = {}, extra = {}, options = {}) => {
    const dom = {
      sunriseLatestReference: document.createElement("span"),
      sunriseDeltas: document.createElement("div"),
      sunriseGainBadge: document.createElement("span"),
      sunriseCountdownText: document.createElement("span"),
      sunriseCountdownValue: document.createElement("span"),
      sunriseLatestDeltaValue: document.createElement("span"),
      sunriseComparisonDeltaValue: document.createElement("span"),
      sunriseComparisonReference: document.createElement("span"),
    };
    dom.sunriseLatestRow = document.createElement("div");
    dom.sunriseComparisonRow = document.createElement("div");
    dom.sunriseCountdownRow = document.createElement("div");
    const metrics = buildStatsMetrics({
      todayParts: today,
      todaySunriseMinutes: 438,
      earlierSunrisesDateParts: { year: 2027, month: 1, day: 5 },
      ...extra,
    });
    updateStatsUI(
      dom,
      metrics,
      { ...baseDeltas, sunriseComparisonMode: "none", ...deltas },
      "UTC",
      options.formatters ?? stubFormatters,
      options.polarState,
      options.daysUntilFirstSunrise
    );
    const visible = [
      dom.sunriseLatestRow,
      dom.sunriseComparisonRow,
      dom.sunriseCountdownRow,
    ].flatMap((row, index) => (row.classList.contains("is-hidden") ? [] : [rowIds[index]]));
    const countdown = `${dom.sunriseCountdownText.textContent} ${dom.sunriseCountdownValue.textContent}`;
    return { dom, visible, countdown };
  };
  const dec26 = { year: 2026, month: 12, day: 26 };

  it("shows only improvements, in seconds when small", () => {
    const { dom, visible } = render(dec26, {
      sunriseLatestDelta: 0.4,
      sunriseComparisonMode: "week",
      sunriseComparisonDelta: 2,
      sunriseGainToday: 1.2,
    });
    expect(visible).toEqual(["latest", "comparison"]);
    expect(dom.sunriseLatestDeltaValue.textContent).toBe("24 seconds earlier");
    expect(dom.sunriseComparisonDeltaValue.textContent).toBe("2 minutes earlier");
    expect(dom.sunriseComparisonReference.textContent).toBe("1 week ago");
    expect(dom.sunriseGainBadge.textContent).toBe("1m 12s earlier than yesterday");

    const worse = render(dec26, { sunriseLatestDelta: -5, sunriseGainToday: -1 });
    expect(worse.visible).toEqual(["countdown"]);
    expect(worse.dom.sunriseGainBadge.classList.contains("is-hidden")).toBe(true);
  });

  it("counts down to earlier sunrises only within 35 days", () => {
    expect(render(dec26, { sunriseLatestDelta: 2 }).countdown).toBe(
      "Earlier sunrises begin in 10 days"
    );
    expect(render({ year: 2027, month: 1, day: 4 }).countdown).toBe(
      "Earlier sunrises begin in 1 day"
    );
    expect(render({ year: 2027, month: 1, day: 5 }).countdown).toBe("Earlier sunrises begin today");
    expect(render({ year: 2026, month: 12, day: 1 }).visible).toEqual(["countdown"]);
    expect(render({ year: 2026, month: 11, day: 30 }).visible).toEqual([]);
    expect(render({ year: 2027, month: 1, day: 6 }).visible).toEqual([]);
    const oct31 = render({ year: 2026, month: 10, day: 31 });
    expect(oct31.visible).toEqual([]);
    expect(oct31.dom.sunriseDeltas.classList.contains("is-empty")).toBe(true);
  });

  it("lets the countdown replace the latest-sunrise row and the badge", () => {
    const gains = { sunriseLatestDelta: 2, sunriseGainToday: 1 };
    const before = render(dec26, gains);
    expect(before.visible).toEqual(["countdown"]);
    expect(before.dom.sunriseGainBadge.classList.contains("is-hidden")).toBe(true);
    const onTheDay = render({ year: 2027, month: 1, day: 5 }, gains);
    expect(onTheDay.visible).toEqual(["countdown"]);
    expect(onTheDay.dom.sunriseGainBadge.classList.contains("is-hidden")).toBe(false);
  });

  it("counts down to the sun's return in polar night", () => {
    const night = (daysUntilFirstSunrise) =>
      render(
        dec26,
        {},
        { todaySunriseMinutes: null, earlierSunrisesDateParts: null },
        { polarState: "polar-night", daysUntilFirstSunrise }
      );
    expect(night(20).countdown).toBe("Sunrise returns in 20 days");
    expect(night(1).countdown).toBe("Sunrise returns in 1 day");
    expect(night(35).visible).toEqual(["countdown"]);
    expect(night(36).visible).toEqual([]);
    expect(night(null).visible).toEqual([]);
  });

  it("puts the compared time and date in each sunrise tooltip", () => {
    const formatters = {
      formatTime: (date) => `${date.getUTCHours()}:${date.getUTCMinutes()}`,
      formatTimeFromMinutes: (minutes) => `minute ${minutes}`,
      formatShortDateFromParts: (parts) => `${parts.month}/${parts.day}`,
    };
    const extra = {
      weekEvents: { sunrise: { date: new Date("2027-02-08T07:11Z") } },
      monthEvents: { sunrise: { date: new Date("2027-01-15T07:44Z") } },
      weekParts: { year: 2027, month: 2, day: 8 },
      monthParts: { year: 2027, month: 1, day: 15 },
      latestSunrise: { dateParts: { year: 2027, month: 1, day: 4 }, minutes: 440 },
      referenceYear: 2027,
    };
    for (const [sunriseComparisonMode, expected] of [
      ["week", "7:11 on 2/8"],
      ["month", "7:44 on 1/15"],
    ]) {
      const { dom } = render(
        { year: 2027, month: 2, day: 15 },
        { sunriseLatestDelta: 30, sunriseComparisonMode, sunriseComparisonDelta: 5 },
        extra,
        { formatters }
      );
      expect(dom.sunriseLatestReference.dataset.tooltip).toBe("minute 440 on 1/4");
      expect(dom.sunriseComparisonReference.dataset.tooltip).toBe(expected);
    }
  });

  it("hides an empty box, including when there is no sunrise", () => {
    const { dom, visible } = render(dec26, {}, { todaySunriseMinutes: null });
    expect(visible).toEqual([]);
    expect(dom.sunriseDeltas.classList.contains("is-empty")).toBe(true);
  });
});

describe("sun clock comparisons", () => {
  const metrics = (overrides) => ({ yearlyExtremes: {}, ...overrides });

  it("takes the shorter way round midnight, except from the earliest sunset", () => {
    const deltas = calculateDeltas(
      metrics({
        todaySunriseMinutes: 10,
        yesterdaySunriseMinutes: 1435,
        weekSunriseMinutes: 1400,
        monthSunriseMinutes: 90,
        todaySunsetMinutes: 1445,
        yesterdaySunsetMinutes: 1,
        weekSunsetMinutes: 1430,
        monthSunsetMinutes: 1300,
        yearlyExtremes: { earliestSunsetMinutes: 600 },
      })
    );
    expect(deltas.sunriseGainToday).toBe(-15);
    expect(deltas.sunriseWeekDelta).toBe(-50);
    expect(deltas.sunriseMonthDelta).toBe(80);
    expect(deltas.sunsetGainToday).toBe(4);
    expect(deltas.sunsetWeekDelta).toBe(15);
    expect(deltas.sunsetMonthDelta).toBe(145);
    expect(deltas.sunsetEarliestDelta).toBe(845);
  });

  it("reports today's sunrise gain and needs a full minute to compare with a month ago", () => {
    const compare = (month, week) =>
      calculateDeltas(
        metrics({
          todaySunriseMinutes: 400,
          yesterdaySunriseMinutes: 401.5,
          monthSunriseMinutes: month,
          weekSunriseMinutes: week,
        })
      );
    expect(compare(401, 402).sunriseGainToday).toBe(1.5);
    expect(compare(401, 402).sunriseComparisonMode).toBe("month");
    expect(compare(400.5, 402).sunriseComparisonMode).toBe("week");
    expect(compare(400.5, 399).sunriseComparisonMode).toBe("none");
  });

  it("marks the sunset and Daylight boxes empty when they have no rows", () => {
    const dom = {
      ...buildStatsDom(),
      sunsetDeltas: document.createElement("div"),
      daylightDeltas: document.createElement("div"),
    };
    updateStatsUI(dom, buildStatsMetrics(), baseDeltas, "UTC", stubFormatters);
    expect(dom.sunsetDeltas.classList.contains("is-empty")).toBe(true);
    expect(dom.daylightDeltas.classList.contains("is-empty")).toBe(true);
    updateStatsUI(
      dom,
      buildStatsMetrics(),
      { ...baseDeltas, sunsetEarliestDelta: 5, daylightShortestDelta: 5 },
      "UTC",
      stubFormatters
    );
    expect(dom.sunsetDeltas.classList.contains("is-empty")).toBe(false);
    expect(dom.daylightDeltas.classList.contains("is-empty")).toBe(false);
  });
});

describe("updateDaylightForLocation generation counter", () => {
  beforeEach(() => {
    _abortDaylightUpdate();
  });

  it("returns early when Astronomy is unavailable", async () => {
    const updateOptimisticMessage = vi.fn();
    await updateDaylightForLocation({
      location: { latitude: 42, longitude: -71, timezone: "America/New_York" },
      dom: {},
      getActiveDateParts: () => ({ year: 2025, month: 6, day: 1 }),
      syncDatePicker: vi.fn(),
      updateOptimisticMessage,
      formatters: {},
      fallbackTimeZone: "UTC",
    });
    expect(updateOptimisticMessage).not.toHaveBeenCalled();
  });
});
