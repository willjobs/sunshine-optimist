// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from "vitest";
import csv from "./sunrise-sunset-2026-2027.csv?raw";
import { toggleStatSeconds, updateStatsUI } from "../scripts/controllers/daylight-controller.js";
import { createAstronomyContext } from "../scripts/utils/astronomy-utils.js";
import {
  addDaysToDateParts,
  createDateFormatter,
  formatDateInputValue,
  getMinutesSinceMidnight,
  parseDateInputValue,
} from "../scripts/utils/date-utils.js";

// Pin the Open-Meteo city-search inputs. The export doesn't identify its exact coordinates
// or elevation. Day-length limits reflect the measured differences with our observer model.
const locations = {
  Boston: {
    latitude: 42.35843,
    longitude: -71.05977,
    elevation: 14,
    timezone: "America/New_York",
    maxDayLengthError: 2,
  },
  "Los Angeles": {
    latitude: 34.05223,
    longitude: -118.24368,
    elevation: 89,
    timezone: "America/Los_Angeles",
    maxDayLengthError: 5,
  },
  Chicago: {
    latitude: 41.85003,
    longitude: -87.65005,
    elevation: 179,
    timezone: "America/Chicago",
    maxDayLengthError: 25,
  },
  Bogota: {
    latitude: 4.60971,
    longitude: -74.08175,
    elevation: 2582,
    timezone: "America/Bogota",
    maxDayLengthError: 70,
  },
  Kinshasa: {
    latitude: -4.32758,
    longitude: 15.31357,
    elevation: 281,
    timezone: "Africa/Kinshasa",
    maxDayLengthError: 10,
  },
};

const [header, ...lines] = csv.trimEnd().split(/\r?\n/);
const formatters = createDateFormatter("en-GB");

const clockPattern = /^(?:[01]?\d|2[0-3]):[0-5]\d$/;
const durationPattern = /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;
const clockNumber = (time) => time.split(":").reduce((value, part) => value * 60 + Number(part), 0);
const displayedDuration = (text) => {
  const match = /^(?:(\d+)h )?(\d+)m(?: (\d+)s)?$/.exec(text);
  if (!match) throw new Error(`Invalid day length display: ${text}`);
  return Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3] ?? 0);
};

const compare = (dates, errors) => {
  const worst = Math.max(...errors.map(Math.abs));
  return {
    exact: errors.filter((error) => error === 0).length,
    worst,
    worstDate: dates[errors.findIndex((error) => Math.abs(error) === worst)],
  };
};

const renderStats = (dom, events, daylight, timeZone) => {
  updateStatsUI(
    dom,
    {
      todayEvents: events,
      todayDaylight: daylight,
      weekEvents: {},
      monthEvents: {},
      weekDaylight: null,
      monthDaylight: null,
      yearlyExtremes: { earliestSunsetMinutes: null, shortestDayMinutes: null },
    },
    { comparisonMode: "none", sunsetEarliestDelta: null, daylightShortestDelta: null },
    timeZone,
    formatters
  );
};

const dates = Array.from({ length: 730 }, (_, offset) =>
  formatDateInputValue(addDaysToDateParts({ year: 2026, month: 1, day: 1 }, offset))
);

let rowsByCity;
beforeAll(async () => {
  const module = await import("../astronomy-engine/astronomy.browser.js");
  globalThis.Astronomy ??= module.default;
  expect(header).toBe("year,date,city,state,country,sunrise,sunset,day_length,source_url");
  rowsByCity = new Map(Object.keys(locations).map((city) => [city, []]));
  for (const line of lines) {
    const fields = line.split(",");
    const [year, date, city, state, country, sunrise, sunset, dayLength, source] = fields;
    if (
      fields.length !== 9 ||
      !rowsByCity.has(city) ||
      !date.startsWith(`${year}-`) ||
      !state ||
      !country ||
      !clockPattern.test(sunrise) ||
      !clockPattern.test(sunset) ||
      !durationPattern.test(dayLength) ||
      !source.startsWith("https://www.timeanddate.com/sun/")
    ) {
      throw new Error(`Malformed reference row: ${line}`);
    }
    rowsByCity.get(city).push({ date, sunrise, sunset, dayLength });
  }
});

describe("Sunrise, sunset and daylight against the 2026–2027 TimeAndDate export", () => {
  for (const [city, location] of Object.entries(locations)) {
    it(`${city} covers both years and reports exact matches and maximum errors`, () => {
      const rows = rowsByCity.get(city).toSorted((a, b) => a.date.localeCompare(b.date));
      expect(rows.map((row) => row.date)).toEqual(dates);

      const { timezone: timeZone, maxDayLengthError } = location;
      const astronomy = createAstronomyContext(location, timeZone);
      const dom = {
        sunsetTimeValue: document.createElement("button"),
        daylightDurationValue: document.createElement("button"),
      };
      dom.daylightDurationValue.addEventListener("click", toggleStatSeconds);

      const sunriseErrors = [];
      const sunsetErrors = [];
      const dayLengthErrors = [];
      const compactDayLengthErrors = [];
      for (const row of rows) {
        const dateParts = parseDateInputValue(row.date);
        const events = astronomy.getSunEvents(dateParts);
        if (!events.sunrise || !events.sunset) throw new Error(`Missing sun event on ${row.date}`);

        const daylight = astronomy.getDaylightMinutesForDateParts(dateParts);
        renderStats(dom, events, daylight, timeZone);
        const sunset = clockNumber(dom.sunsetTimeValue.textContent);
        const compactDayLength = displayedDuration(dom.daylightDurationValue.textContent);
        dom.daylightDurationValue.click();
        const preciseDayLength = displayedDuration(dom.daylightDurationValue.textContent);
        dom.daylightDurationValue.click();

        const referenceDayLength = clockNumber(row.dayLength);
        const context = `${city} on ${row.date}`;
        expect(sunset, context).toBe(
          Math.floor(getMinutesSinceMidnight(events.sunset.date, timeZone))
        );
        expect(preciseDayLength, context).toBe(Math.round(daylight * 60));
        expect(compactDayLength, context).toBe(Math.round(daylight) * 60);
        sunriseErrors.push(
          clockNumber(formatters.formatTime(events.sunrise.date, timeZone)) -
            clockNumber(row.sunrise)
        );
        sunsetErrors.push(sunset - clockNumber(row.sunset));
        dayLengthErrors.push(preciseDayLength - referenceDayLength);
        compactDayLengthErrors.push(compactDayLength / 60 - Math.round(referenceDayLength / 60));
      }

      const results = {
        "Sunrise (minutes)": compare(dates, sunriseErrors),
        "Displayed sunset (minutes)": compare(dates, sunsetErrors),
        "Displayed day length (seconds)": compare(dates, dayLengthErrors),
        "Displayed day length (minutes)": compare(dates, compactDayLengthErrors),
      };
      console.table(results);
      expect(results["Sunrise (minutes)"].worst).toBeLessThanOrEqual(1);
      expect(results["Displayed sunset (minutes)"].worst).toBeLessThanOrEqual(1);
      expect(results["Displayed day length (seconds)"].worst).toBeLessThanOrEqual(
        maxDayLengthError
      );
    });
  }
});
