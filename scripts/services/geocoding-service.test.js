import { describe, it, expect, vi, afterEach } from "vitest";
import { searchCities, fetchDefaultLocationData } from "./geocoding-service.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("geocoding-service", () => {
  it("skips unusable locations and avoids selecting a different Boston by default", async () => {
    const city = {
      name: "Boston",
      country_code: "GB",
      latitude: 52.98,
      longitude: -0.02,
      timezone: "Europe/London",
    };
    vi.stubGlobal("fetch", async () => ({
      ok: true,
      json: async () => ({
        results: [null, { ...city, latitude: 91 }, { ...city, timezone: "Bad/Zone" }, city],
      }),
    }));
    expect(await searchCities("Boston", "en")).toEqual([city]);
    expect(await fetchDefaultLocationData("en")).toBeNull();
  });

  it("searches cities and maps results", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        results: [
          {
            name: "San Jose",
            admin1: "California",
            admin2: "",
            country: "United States",
            country_code: "US",
            latitude: 37.3382,
            longitude: -121.8863,
            elevation: 0,
            timezone: "America/Los_Angeles",
          },
        ],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await searchCities("San Jose", "en");
    expect(fetchMock.mock.calls[0][0]).toContain("name=San%20Jose");
    expect(results[0]).toMatchObject({
      name: "San Jose",
      country_code: "US",
      timezone: "America/Los_Angeles",
    });
  });

  it("selects the best Boston match as default location", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        results: [
          {
            name: "Boston",
            timezone: "America/New_York",
            latitude: 42.36,
            longitude: -71.06,
            country_code: "US",
            admin1: "California",
          },
          {
            name: "Boston",
            timezone: "America/New_York",
            latitude: 42.36,
            longitude: -71.06,
            country_code: "US",
            admin1: "Massachusetts",
          },
        ],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchDefaultLocationData("en");
    expect(result?.admin1).toBe("Massachusetts");
  });
});
