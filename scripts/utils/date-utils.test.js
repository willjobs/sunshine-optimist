import { describe, it, expect } from "vitest";
import {
  formatDateInputValue,
  parseDateInputValue,
  addDaysToDateParts,
  addMonthsToDateParts,
  getDaysBetweenDateParts,
  getDaysInYear,
  compareDateParts,
  createDateFormatter,
  getMinutesSinceMidnight,
  getTimeZoneOffsetMinutes,
  shiftMonth,
  getAdjustedMonth,
} from "./date-utils.js";

describe("date-utils", () => {
  it("keeps local midnight and fractional seconds out of timezone offsets", () => {
    const midnight = new Date("2026-12-12T05:00:00.950Z");
    expect(getMinutesSinceMidnight(midnight, "America/New_York")).toBe(0);
    expect(getTimeZoneOffsetMinutes(midnight, "America/New_York")).toBe(-300);
    expect(getTimeZoneOffsetMinutes(midnight, "Asia/Kathmandu")).toBe(345);
  });

  it("keeps timezone offsets independent of milliseconds", () => {
    expect(getTimeZoneOffsetMinutes(new Date("2026-12-08T21:11:29.456Z"), "America/New_York")).toBe(
      -300
    );
    expect(getTimeZoneOffsetMinutes(new Date("2026-06-08T21:11:29.456Z"), "America/New_York")).toBe(
      -240
    );
  });
  it("formats and parses date input values", () => {
    expect(formatDateInputValue(null)).toBe("");
    expect(formatDateInputValue({ year: 2024, month: 5, day: 9 })).toBe("2024-05-09");

    expect(parseDateInputValue("")).toBe(null);
    expect(parseDateInputValue("2024-05-09")).toEqual({ year: 2024, month: 5, day: 9 });
  });

  it("adds days across month boundaries", () => {
    const result = addDaysToDateParts({ year: 2024, month: 3, day: 1 }, -1);
    expect(result).toEqual({ year: 2024, month: 2, day: 29 });
  });

  it("adds months and clamps to valid day", () => {
    const result = addMonthsToDateParts({ year: 2024, month: 1, day: 31 }, 1);
    expect(result).toEqual({ year: 2024, month: 2, day: 29 });
  });

  it("compares date parts and calculates day counts", () => {
    expect(
      compareDateParts({ year: 2024, month: 1, day: 1 }, { year: 2024, month: 1, day: 2 })
    ).toBe(-1);
    expect(
      compareDateParts({ year: 2024, month: 1, day: 2 }, { year: 2024, month: 1, day: 1 })
    ).toBe(1);
    expect(
      compareDateParts({ year: 2024, month: 1, day: 1 }, { year: 2024, month: 1, day: 1 })
    ).toBe(0);
    expect(compareDateParts(null, { year: 2024, month: 1, day: 1 })).toBeNaN();
    expect(compareDateParts({ year: 2024, month: 1, day: 1 }, null)).toBeNaN();
    expect(compareDateParts(null, null)).toBeNaN();
    expect(
      getDaysBetweenDateParts({ year: 2024, month: 1, day: 1 }, { year: 2024, month: 1, day: 10 })
    ).toBe(9);
    expect(getDaysInYear(2024)).toBe(366);
  });

  it("gets minutes since midnight in a timezone", () => {
    const date = new Date(Date.UTC(2024, 0, 1, 12, 30, 0));
    expect(getMinutesSinceMidnight(date, "UTC")).toBe(750);
  });

  it("displays the same whole minute for timestamps and local minutes", () => {
    const { formatTime, formatTimeFromMinutes } = createDateFormatter("en-US");
    const timeZone = "America/New_York";
    const dateParts = { year: 2026, month: 12, day: 12 };

    for (const [timestamp, expected] of [
      ["2026-12-12T21:11:29Z", "4:11 PM"],
      ["2026-12-12T21:11:30Z", "4:11 PM"],
      ["2026-12-12T21:11:59.999Z", "4:11 PM"],
      ["2026-12-12T21:12:00Z", "4:12 PM"],
      ["2026-12-13T04:59:59.999Z", "11:59 PM"],
      ["2026-12-13T05:00:00Z", "12:00 AM"],
    ]) {
      const date = new Date(timestamp);
      const minutes = getMinutesSinceMidnight(date, timeZone) + date.getUTCMilliseconds() / 60000;
      expect(formatTime(date, timeZone)).toBe(expected);
      expect(formatTimeFromMinutes(minutes, dateParts, timeZone)).toBe(expected);
    }
  });

  it("shifts months and adjusts for hemisphere", () => {
    expect(shiftMonth(1, -1)).toBe(12);
    expect(shiftMonth(1, -2)).toBe(11);
    expect(shiftMonth(3, -3)).toBe(12);
    expect(shiftMonth(7, -12)).toBe(7);
    expect(shiftMonth(12, 1)).toBe(1);
    expect(shiftMonth(6, 6)).toBe(12);
    expect(getAdjustedMonth(1, "south")).toBe(7);
    expect(getAdjustedMonth(1, "north")).toBe(1);
  });
});
