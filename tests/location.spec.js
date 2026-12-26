// @ts-check
import { test, expect } from "@playwright/test";
import {
  BOSTON,
  PARIS_FR,
  PARIS_TX,
  SAN_FRANCISCO,
  SAN_JOSE,
  SEATTLE,
} from "./helpers/fixtures.js";
import {
  installApiMocks,
  installFontMocks,
  installPermissionsMock,
  setStoredLocation,
} from "./helpers/mock-network.js";

// Run location tests serially to avoid Firefox race conditions
test.describe.configure({ mode: "serial" });

const waitForLocationResults = async (page, expectedCount = 1, timeout = 10000) => {
  await page.waitForFunction(
    (count) => document.querySelectorAll(".location-option").length >= count,
    expectedCount,
    { timeout }
  );
};

const setupPage = async (page, { geocodeFixtures, timezoneResponse } = {}) => {
  await installFontMocks(page);
  await installPermissionsMock(page, "denied");
  await installApiMocks(page, { geocodeFixtures, timezoneResponse });
  await setStoredLocation(page, BOSTON);
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.clear();
  });
});

test.afterEach(async ({ page }) => {
  await page.evaluate(() => {
    window.localStorage.clear();
  });
});

test("city search renders results and selection updates input", async ({ page }) => {
  await setupPage(page);
  await page.goto("/");

  const cityInput = page.getByRole("combobox", { name: "City" });
  await cityInput.fill("Paris");
  await waitForLocationResults(page, 1);

  const parisTexas = page.getByRole("option", {
    name: "Paris, TX",
  });
  await expect(parisTexas).toBeVisible();

  await parisTexas.click();
  await expect(cityInput).toHaveValue("Paris, TX");
  await expect(cityInput).toHaveAttribute("aria-expanded", "false");
});

test("keyboard navigation updates active option", async ({ page }) => {
  await setupPage(page, {
    geocodeFixtures: {
      san: [SAN_FRANCISCO, SAN_JOSE],
      boston: [BOSTON],
    },
  });
  await page.goto("/");

  const cityInput = page.getByRole("combobox", { name: "City" });
  await cityInput.fill("San");
  await waitForLocationResults(page, 2);

  const options = page.locator(".location-option");
  await expect(options).toHaveCount(2);

  await expect(options.first()).toHaveClass(/is-active/);
  await page.keyboard.press("ArrowDown");

  const activeOption = page.locator(".location-option.is-active");
  await expect(activeOption).toHaveText("San Jose, CA");
  await expect(cityInput).toHaveAttribute("aria-activedescendant", /location-option-/);
});

test("dismissed edits restore the selected city and keyboard selection commits it", async ({
  page,
}) => {
  await setupPage(page);
  await page.goto("/");
  const cityInput = page.getByRole("combobox", { name: "City" });
  await expect(cityInput).toHaveValue("Boston, MA");
  await cityInput.fill("Paris");
  await expect(page.getByRole("option", { name: "Paris, TX" })).toBeVisible();
  await cityInput.press("Escape");
  await expect(cityInput).toHaveValue("Boston, MA");
  await expect(cityInput).toHaveAttribute("aria-expanded", "false");

  await page.getByRole("button", { name: "Clear location" }).click();
  await page.locator("#date-input").focus();
  await expect(cityInput).toHaveValue("Boston, MA");
  await expect(cityInput).toHaveAttribute("aria-expanded", "false");

  await cityInput.fill("Paris");
  await expect(page.getByRole("option", { name: "Paris, TX" })).toBeVisible();
  await page.locator(".masthead .brand-title").click();
  await expect(cityInput).toHaveValue("Boston, MA");
  await expect(cityInput).toHaveAttribute("aria-expanded", "false");

  await cityInput.fill("Paris");
  await expect(page.getByRole("option", { name: "Paris, TX" })).toBeVisible();
  await cityInput.press("Enter");
  await expect(cityInput).toHaveValue("Paris, TX");
});

test("enter never selects suggestions from the previous query", async ({ page }) => {
  await setupPage(page, {
    geocodeFixtures: { paris: [PARIS_TX], seattle: [SEATTLE] },
  });
  await page.goto("/");

  const cityInput = page.getByRole("combobox", { name: "City" });
  await cityInput.fill("Paris");
  await expect(page.getByRole("option", { name: "Paris, TX" })).toBeVisible();

  await cityInput.fill("Seattle");
  await cityInput.press("Enter");
  await expect(cityInput).toHaveValue("Seattle");
  await expect(page.getByRole("option", { name: "Paris, TX" })).toHaveCount(0);
  await expect(page.getByRole("option", { name: "Seattle, WA" })).toBeVisible();
});

test("clear button shows recent locations", async ({ page }) => {
  await setupPage(page);
  await page.goto("/");

  const cityInput = page.getByRole("combobox", { name: "City" });
  await cityInput.fill("Paris");
  await waitForLocationResults(page, 1);

  const parisTexas = page.getByRole("option", {
    name: "Paris, TX",
  });
  await expect(parisTexas).toBeVisible();
  await parisTexas.click();

  // Wait for selection to complete and dropdown to close
  await expect(cityInput).toHaveValue("Paris, TX");
  await expect(cityInput).toHaveAttribute("aria-expanded", "false");

  await page.getByRole("button", { name: "Clear location" }).click();
  await expect(page.locator("#location-results-meta")).toHaveText(/Recent locations/);
  await expect(page.getByRole("option", { name: "Paris, TX" })).toBeVisible();
});

test("toggle shows worldwide results when local is preferred", async ({ page }) => {
  await setupPage(page, {
    geocodeFixtures: {
      paris: [PARIS_TX, PARIS_FR],
      boston: [BOSTON],
    },
  });
  await page.goto("/");

  const cityInput = page.getByRole("combobox", { name: "City" });
  await cityInput.fill("Paris");
  await waitForLocationResults(page, 1);

  await expect(page.getByRole("option", { name: "Paris, TX" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Show worldwide results" })).toBeVisible();

  await page.getByRole("button", { name: "Show worldwide results" }).click();

  // Wait for the France option to appear after toggle
  const parisFrance = page.getByRole("option", { name: "Paris, France" });
  await expect(parisFrance).toBeVisible({ timeout: 10000 });

  await expect(page.getByRole("option", { name: "Paris, TX" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Prefer local results" })).toBeVisible();

  // Screenshot: search results showing "Paris, France" and "Paris, TX"
  await page.screenshot({ path: "test-results/search-worldwide-results.png" });
});

test("find cities with milestones button appears after clearing", async ({ page }) => {
  await setupPage(page);
  await page.goto("/");

  const cityInput = page.getByRole("combobox", { name: "City" });
  await cityInput.fill("Paris");
  await waitForLocationResults(page, 1);

  const parisTexas = page.getByRole("option", { name: "Paris, TX" });
  await parisTexas.click();
  await expect(cityInput).toHaveValue("Paris, TX");

  await page.getByRole("button", { name: "Clear location" }).click();
  await expect(page.locator("#location-results-meta")).toHaveText(/Recent locations/);

  const milestoneButton = page.getByRole("button", {
    name: "Find cities with milestones",
  });
  await expect(milestoneButton).toBeVisible();
});

test("milestone scan shows results or empty message", async ({ page }) => {
  await setupPage(page);
  await page.goto("/");

  const cityInput = page.getByRole("combobox", { name: "City" });
  await cityInput.fill("Paris");
  await waitForLocationResults(page, 1);

  const parisTexas = page.getByRole("option", { name: "Paris, TX" });
  await parisTexas.click();
  await expect(cityInput).toHaveValue("Paris, TX");

  await page.getByRole("button", { name: "Clear location" }).click();

  const milestoneButton = page.getByRole("button", {
    name: "Find cities with milestones",
  });
  await milestoneButton.click();

  // Should show either milestone city results or "No cities found" message
  await expect(
    page
      .locator("#location-results-meta, #location-results-list")
      .filter({
        has: page.locator(
          ':text("Cities with Milestones"), :text("No cities found with milestones today")'
        ),
      })
      .first()
  ).toBeVisible({ timeout: 30000 });
});

test("geolocation resolves once and sharing keeps the place name if lookups are blocked", async ({
  page,
}) => {
  await setupPage(page);
  await page.addInitScript(
    (coords) => {
      Object.defineProperty(navigator, "geolocation", {
        value: {
          getCurrentPosition: (success) => {
            success({ coords });
          },
        },
        configurable: true,
      });
    },
    {
      latitude: SEATTLE.latitude,
      longitude: SEATTLE.longitude,
    }
  );

  await page.goto("/");

  const geolocateButton = page.getByRole("button", { name: "Use my location" });
  await geolocateButton.click();

  const cityInput = page.getByRole("combobox", { name: "City" });
  await expect(cityInput).toHaveValue("Seattle, WA");
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const stored = window.localStorage.getItem("sunshine-optimist:active-location");
        return stored ? JSON.parse(stored).timezone : null;
      })
    )
    .toBe(SEATTLE.timezone);

  await page.route("https://api.bigdatacloud.net/**", (route) => route.abort());
  await page.locator("#share").click();
  await expect(page.locator("#share-story-image")).toHaveAttribute("src", /^data:image/);
  await page.locator("[data-share-mode='text']").click();
  await expect(page.locator("#share-preview")).toContainText("Seattle, WA");
});

test("unverified GPS time zone keeps the saved city and lets the user retry", async ({ page }) => {
  await setupPage(page, { timezoneResponse: "Invalid/Zone" });
  await page.addInitScript(
    (coords) => {
      Object.defineProperty(navigator, "geolocation", {
        value: { getCurrentPosition: (success) => success({ coords }) },
        configurable: true,
      });
    },
    { latitude: SEATTLE.latitude, longitude: SEATTLE.longitude }
  );
  await page.goto("/");
  const cityInput = page.getByRole("combobox", { name: "City" });
  const geolocate = page.getByRole("button", { name: "Use my location" });
  await geolocate.click();
  await expect(cityInput).toHaveValue("Boston, MA");
  await expect(page.locator("#location-results-meta")).toContainText(
    "Could not verify the time zone"
  );
  await expect(geolocate).toBeEnabled();
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem("sunshine-optimist:active-location") || "null")
    )
  ).toMatchObject({ name: "Boston", timezone: BOSTON.timezone });

  await page.route("https://api.open-meteo.com/v1/forecast**", (route) =>
    route.fulfill({ json: { timezone: SEATTLE.timezone } })
  );
  await geolocate.click();
  await expect(cityInput).toHaveValue("Seattle, WA");
  await expect(cityInput).toHaveAttribute("aria-expanded", "false");
});

test("stored current location refreshes coordinates when permission is granted", async ({
  page,
}) => {
  await installFontMocks(page);
  await installPermissionsMock(page, "granted");
  await installApiMocks(page);
  await setStoredLocation(page, {
    name: "Current Location",
    latitude: BOSTON.latitude,
    longitude: BOSTON.longitude,
    timezone: BOSTON.timezone,
    isCurrent: true,
  });
  await page.addInitScript(
    (coords) => {
      window.__geolocationCalls = 0;
      Object.defineProperty(navigator, "geolocation", {
        value: {
          getCurrentPosition: (success) => {
            window.__geolocationCalls += 1;
            success({ coords });
          },
        },
        configurable: true,
      });
    },
    { latitude: SEATTLE.latitude, longitude: SEATTLE.longitude }
  );

  await page.goto("/");
  await expect.poll(() => page.evaluate(() => window.__geolocationCalls)).toBe(1);
  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.parse(window.localStorage.getItem("sunshine-optimist:active-location") || "null")
      )
    )
    .toMatchObject({
      name: "Seattle",
      latitude: SEATTLE.latitude,
      longitude: SEATTLE.longitude,
      timezone: SEATTLE.timezone,
      isCurrent: true,
    });
});
