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

test("sunset and daylight can independently show or hide seconds", async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date("2026-12-15T17:00:00Z"));
  await page.goto("/");

  const sunset = page.getByRole("button", { name: /^Sunset / });
  const daylight = page.getByRole("button", { name: /^Daylight / });
  await expect(sunset).toHaveText("4:12 PM");
  await expect(daylight).toHaveText(/^\d+h \d+m$/);
  const compactDaylight = await daylight.textContent();

  if (testInfo.project.use.hasTouch) {
    await sunset.tap();
  } else {
    await sunset.click();
  }
  await expect(sunset).toHaveText("4:12:23 PM");
  await expect(sunset).toHaveAttribute("aria-pressed", "true");
  await expect(daylight).toHaveText(compactDaylight ?? "");

  await daylight.press("Space");
  await expect(daylight).toHaveText(/^\d+h \d+m \d+s$/);
  await expect(sunset).toHaveText("4:12:23 PM");

  await sunset.press("Enter");
  await expect(sunset).toHaveText("4:12 PM");
  await daylight.click();
  await expect(daylight).toHaveText(compactDaylight ?? "");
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
