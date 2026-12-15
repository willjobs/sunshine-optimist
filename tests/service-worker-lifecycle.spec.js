// @ts-check
import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { BOSTON } from "./helpers/fixtures.js";
import { installFontMocks, setStoredLocation } from "./helpers/mock-network.js";

test.use({ serviceWorkers: "allow" });

test("offline installation and release updates preserve the running page", async ({
  page,
  context,
}) => {
  // Serve two real releases without changing the checkout. Delay the first worker
  // until the app displays its messages to reproduce the reported startup timing.
  const root = resolve(import.meta.dirname, "..");
  const originalWorker = await readFile(resolve(root, "sw.js"), "utf8");
  const originalVersion = originalWorker.match(/const CACHE_VERSION = "([^"]+)"/)[1];
  let version = originalVersion;
  let releaseWorker;
  const workerGate = new Promise((resolve) => {
    releaseWorker = resolve;
  });
  const contentTypes = {
    html: "text/html",
    js: "application/javascript",
    css: "text/css",
    svg: "image/svg+xml",
    json: "application/json",
    webmanifest: "application/manifest+json",
  };
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname;
    const path = resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!path.startsWith(`${root}${sep}`)) {
      response.writeHead(403).end();
      return;
    }
    try {
      if (pathname === "/sw.js") {
        await workerGate;
      }
      const source = await readFile(path);
      let body = /\/(index\.html|sw\.js|version\.json)$/.test(path)
        ? source.toString().replaceAll(originalVersion, version)
        : source;
      if (pathname === "/styles.css") body = `${body}\n/* release ${version} */`;
      response.writeHead(200, {
        "Content-Type": contentTypes[path.split(".").pop()] || "application/octet-stream",
        "Cache-Control": "no-store",
      });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Test server failed to bind");
  }
  const url = `http://127.0.0.1:${address.port}/`;

  try {
    await installFontMocks(page);
    await setStoredLocation(page, BOSTON);
    await page.addInitScript(() => {
      const count = Number(sessionStorage.getItem("document-loads") || 0) + 1;
      sessionStorage.setItem("document-loads", String(count));
    });
    await page.goto(url);
    await expect(page.locator("#headline")).not.toHaveAttribute("data-loading", "true");
    await expect(page.locator("#daylight-duration")).not.toHaveText("—");
    await page.locator("#date-input").fill("2026-02-15");
    await page.locator("#date-input").press("Enter");

    releaseWorker();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    // Cross rendering frames after takeover so a scheduled reload can complete.
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    );
    expect(await page.evaluate(() => sessionStorage.getItem("document-loads"))).toBe("1");
    await expect(page.locator("#date-input")).toHaveValue("2026-02-15");
    expect(await page.evaluate(() => caches.keys())).toContain(
      `sunshine-optimist-static-${originalVersion}`
    );

    const otherTab = await context.newPage();
    await installFontMocks(otherTab);
    await otherTab.goto(url);
    await expect(otherTab.locator("#share")).toBeEnabled();
    await otherTab.locator("#date-input").fill("2026-06-23");
    await otherTab.locator("#date-input").press("Enter");

    // Returning online checks for a new release and offers an update without reloading.
    version = `${originalVersion}-update`;
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    const updateButton = page.getByRole("button", { name: "Update now" });
    await expect(updateButton).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem("document-loads"))).toBe("1");
    expect(await page.evaluate(async () => (await fetch("/version.json")).json())).toEqual({
      version,
    });

    await updateButton.click();
    await expect(page.locator('meta[name="app-version"]')).toHaveAttribute("content", version);
    await expect(page.locator("#date-input")).toHaveValue("2026-02-15");
    await expect(page.locator("#share")).toBeEnabled();
    expect(await page.evaluate(() => sessionStorage.getItem("document-loads"))).toBe("2");
    await expect(updateButton).toBeHidden();

    await expect(otherTab.locator('meta[name="app-version"]')).toHaveAttribute(
      "content",
      originalVersion
    );
    await expect(otherTab.locator("#date-input")).toHaveValue("2026-06-23");
    const otherUpdateButton = otherTab.getByRole("button", { name: "Update now" });
    await expect(otherUpdateButton).toBeVisible();

    await context.setOffline(true);
    const oldStylesheet = await otherTab.evaluate(async (oldVersion) => {
      const response = await fetch(`/styles.css?v=${oldVersion}`, { cache: "no-store" });
      return response.text();
    }, originalVersion);
    expect(oldStylesheet).toContain(`/* release ${originalVersion} */`);
    // The new release is already cached, so the other tab can now apply it offline.
    await otherUpdateButton.click();
    await expect(otherTab.locator('meta[name="app-version"]')).toHaveAttribute("content", version);
    await expect(otherTab.locator("#date-input")).toHaveValue("2026-06-23");
    await expect(otherTab.locator("#share")).toBeEnabled();

    version = `${originalVersion}-third`;
    await context.setOffline(false);
    await expect(otherUpdateButton).toBeVisible();
    await otherUpdateButton.click();
    await expect(otherTab.locator('meta[name="app-version"]')).toHaveAttribute("content", version);
    const cacheNames = await otherTab.evaluate(() => caches.keys());
    expect(cacheNames).not.toContain(`sunshine-optimist-static-${originalVersion}`);
    expect(cacheNames).toContain(`sunshine-optimist-static-${originalVersion}-update`);
  } finally {
    releaseWorker();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
