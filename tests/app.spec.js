// @ts-check
import { test, expect } from "@playwright/test";
import { BOSTON } from "./helpers/fixtures.js";
import {
  installApiMocks,
  installFontMocks,
  installPermissionsMock,
  setStoredLocation,
} from "./helpers/mock-network.js";

test.beforeEach(async ({ page }) => {
  await installFontMocks(page);
  await installApiMocks(page);
  await installPermissionsMock(page, "denied");
  await setStoredLocation(page, BOSTON);
});

test("app loads with baseline content and stats", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#headline")).not.toHaveAttribute("data-loading", "true", {
    timeout: 15000,
  });

  await expect(page).toHaveTitle("Sunshine Optimist");
  await expect(page.getByText("Sunshine Optimist", { exact: true })).toBeVisible();

  const cityInput = page.getByRole("combobox", { name: "City" });
  await expect(cityInput).toBeVisible();
  await expect(cityInput).toHaveAttribute("placeholder", "Enter your city");
  await expect(page.locator("#date-input")).toBeVisible();
  await expect(page.getByRole("button", { name: "Today" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Share Your Sunlight/i })).toBeVisible();

  await expect(page.locator("#headline")).toHaveText(/.+/);
  await expect(page.locator("#lede")).toHaveText(/.+/);
  await expect(page.locator("#sunset-time")).not.toHaveText("—");
  await expect(page.locator("#daylight-duration")).not.toHaveText("—");
  await expect(page.locator("#next-headline")).toHaveText(/.+/);

  const hasDebugApi = await page.evaluate(
    () => typeof window.SunshineOptimistDebug?.getOptimisticMessages === "function"
  );
  expect(hasDebugApi).toBe(true);
});

const tapOrClick = (locator, testInfo) =>
  testInfo.project.use.hasTouch ? locator.tap() : locator.click();

test("sunset and daylight can independently show or hide seconds", async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date("2026-12-15T17:00:00Z"));
  await page.goto("/");

  const sunset = page.getByRole("button", { name: /^Sunset / });
  const daylight = page.getByRole("button", { name: /^Daylight / });
  const sunsetTime = page.locator("#sunset-time");
  await expect(sunsetTime).toHaveText("4:12 PM");
  await expect(daylight).toHaveText(/^\d+h \d+m$/);
  const compactDaylight = await daylight.textContent();

  await tapOrClick(sunset, testInfo);
  await expect(sunsetTime).toHaveText("4:12:23 PM");
  await expect(sunset).toHaveAccessibleName("Sunset 4:12:23 PM");
  await expect(daylight).toHaveText(compactDaylight ?? "");

  await daylight.press("Space");
  await expect(daylight).toHaveText(/^\d+h \d+m \d+s$/);
  await expect(sunsetTime).toHaveText("4:12:23 PM");

  await sunset.press("Enter");
  await expect(sunsetTime).toHaveText("4:12 PM");
  await daylight.click();
  await expect(daylight).toHaveText(compactDaylight ?? "");
});

test("switching between sunrise and sunset keeps seconds on the selected side only", async ({
  page,
}, testInfo) => {
  await page.clock.setFixedTime(new Date("2026-12-15T17:00:00Z"));
  await page.goto("/");

  const sunrise = page.getByRole("button", { name: /^Sunrise / });
  const sunset = page.getByRole("button", { name: /^Sunset / });
  const sunriseTime = page.locator("#sunrise-time");
  const sunsetTime = page.locator("#sunset-time");
  const expectState = async (selected, riseText, setText) => {
    await expect(sunrise).toHaveAttribute("aria-pressed", String(selected === "sunrise"));
    await expect(sunset).toHaveAttribute("aria-pressed", String(selected === "sunset"));
    await expect(sunriseTime).toHaveText(riseText);
    await expect(sunsetTime).toHaveText(setText);
    await expect(page.locator(`#${selected}-deltas`)).toBeVisible();
    await expect(
      page.locator(`#${selected === "sunset" ? "sunrise" : "sunset"}-deltas`)
    ).toBeHidden();
  };
  const compact = /^\d{1,2}:\d{2} [AP]M$/;
  const precise = /^\d{1,2}:\d{2}:\d{2} [AP]M$/;

  await expectState("sunset", compact, compact);
  await expect(sunrise).toHaveAttribute("title", "Show sunrise details");
  await tapOrClick(sunrise, testInfo);
  await expectState("sunrise", compact, compact);
  await expect(sunrise).toHaveAttribute("title", "Show or hide seconds");
  await tapOrClick(sunrise, testInfo);
  await expectState("sunrise", precise, compact);
  await tapOrClick(sunset, testInfo);
  await expectState("sunset", compact, compact);
  await tapOrClick(sunset, testInfo);
  await expectState("sunset", compact, precise);
  await tapOrClick(sunrise, testInfo);
  await expectState("sunrise", compact, compact);
});

test("the selected side is remembered and keeps its seconds across a date change", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-12-15T17:00:00Z"));
  await page.goto("/");

  const sunrise = page.getByRole("button", { name: /^Sunrise / });
  const sunriseTime = page.locator("#sunrise-time");
  await expect(page.getByRole("button", { name: /^Sunset / })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await sunrise.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  await expect(sunriseTime).toHaveText(/:\d{2}:\d{2} AM$/);
  const before = await sunriseTime.textContent();

  await page.locator("#date-input").fill("2026-12-26");
  await page.locator("#date-input").press("Enter");
  await expect(page.locator("#sunrise-countdown-row")).toHaveText(
    /Earlier sunrises begin in\s*10 days/
  );
  await expect(sunriseTime).toHaveText(/:\d{2}:\d{2} AM$/);
  await expect(sunriseTime).not.toHaveText(before ?? "");

  await page.reload();
  await expect(sunrise).toHaveAttribute("aria-pressed", "true");
  await expect(sunriseTime).toHaveText(/^\d:\d{2} AM$/);
});

test("switching sides never moves the page, and long times fit", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-26T17:00:00Z"));
  await page.goto("/");
  await expect(page.locator("#headline")).not.toHaveAttribute("data-loading", "true", {
    timeout: 15000,
  });
  const sunrise = page.locator("#sunrise-toggle");
  const sunset = page.locator("#sunset-toggle");
  const geometry = () =>
    page.evaluate(() => [
      document.querySelector(".stat-row").getBoundingClientRect().height,
      document.querySelector(".milestone").offsetTop,
    ]);

  for (const width of [320, 375, 641, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const initial = await geometry();
    for (const side of [sunrise, sunrise, sunset, sunset]) {
      await side.click();
      expect(await geometry(), `${width}px`).toEqual(initial);
    }
    // Seconds are now showing on the selected side; try the widest possible times.
    await expect(sunset).toHaveAttribute("data-seconds", "true");
    const overflow = await page.evaluate(() => {
      document.getElementById("sunset-time").textContent = "10:34:23 PM";
      document.getElementById("sunrise-time").textContent = "10:58 AM";
      const row = document.querySelector(".sun-switch").getBoundingClientRect();
      return [...document.querySelectorAll(".sun-side")].some((button) => {
        const box = button.getBoundingClientRect();
        const time = button.querySelector(".sun-time").getBoundingClientRect();
        return (
          box.right > row.right + 0.5 || time.left < box.left - 0.5 || time.right > box.right + 0.5
        );
      });
    });
    expect(overflow, `${width}px`).toBe(false);
  }
});

test("switching sides never moves a scrolled page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await page.clock.setFixedTime(new Date("2027-03-14T17:00:00Z"));
  await page.goto("/");
  await expect(page.locator("#headline")).not.toHaveAttribute("data-loading", "true", {
    timeout: 15000,
  });

  await page.evaluate(() => window.scrollTo(0, 400));
  for (const side of ["sunrise", "sunset", "sunrise"]) {
    // A scripted click, so that Playwright does not scroll the button into view first.
    await page.locator(`#${side}-toggle`).evaluate((button) => button.click());
    await expect(page.locator(`#${side}-deltas`)).toBeVisible();
    const scrollY = await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => done(window.scrollY)))
    );
    expect(scrollY, side).toBe(400);
  }
});

test("desktop boxes start level with Daylight's, with or without badges", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.clock.setFixedTime(new Date("2026-10-31T17:00:00Z"));
  await page.goto("/");

  for (const date of ["2026-10-31", "2026-07-15", "2027-02-15"]) {
    await page.locator("#date-input").fill(date);
    await page.locator("#date-input").press("Enter");
    await expect(page.locator("#share")).toBeEnabled({ timeout: 15000 });
    const tops = await page.evaluate(() =>
      ["sunrise", "sunset", "daylight"].map((name) =>
        Math.round(document.getElementById(`${name}-deltas`).getBoundingClientRect().top)
      )
    );
    expect(new Set(tops).size, `${date}: ${tops}`).toBe(1);
  }
  await expect(page.locator("#sunrise-latest-row")).toHaveText(/earlier\s+than\s+winter's latest/);
});

test("message navigation uses keyboard-operable button semantics", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#headline")).not.toHaveAttribute("data-loading", "true", {
    timeout: 15000,
  });

  const navigation = page.getByRole("navigation", { name: "Message navigation" });
  await expect(navigation).toBeVisible();
  await expect(page.getByRole("tab")).toHaveCount(0);

  const messageButtons = navigation.getByRole("button");
  const buttonCount = await messageButtons.count();
  expect(buttonCount).toBeGreaterThan(1);
  await expect(messageButtons.first()).toHaveAttribute("aria-current", "true");

  const lastButton = messageButtons.last();
  await lastButton.focus();
  await page.keyboard.press("Enter");

  await expect(lastButton).toHaveAttribute("aria-current", "true");
  await expect(messageButtons.first()).not.toHaveAttribute("aria-current");
});
