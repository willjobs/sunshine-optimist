import { readFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";

const base = new URL(process.argv[2] || "https://sunshineoptimist.com/");
const { version: expected } = JSON.parse(readFileSync(new URL("../version.json", import.meta.url)));
const deadline = Date.now() + 10 * 60 * 1000;

const getPublishedFile = async (path) => {
  const url = new URL(path, base);
  url.searchParams.set("verify", String(Date.now()));
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(`${url.pathname} returned HTTP ${response.status}`);
  return response.text();
};

let lastError;
while (Date.now() < deadline) {
  try {
    const [marker, html, worker] = await Promise.all([
      getPublishedFile("version.json"),
      getPublishedFile("./"),
      getPublishedFile("sw.js"),
    ]);
    const { version } = JSON.parse(marker);
    if (version !== expected) {
      throw new Error(`version.json reports ${version}, expected ${expected}`);
    }
    if (
      !html.includes(`<meta name="app-version" content="${expected}"`) ||
      !html.includes(`scripts/app.js?v=${expected}"`) ||
      !worker.includes(`const CACHE_VERSION = "${expected}"`)
    ) {
      throw new Error("The published HTML or service worker is still serving a different version.");
    }
    process.stdout.write(`Verified ${expected} at ${base.href}\n`);
    lastError = null;
    break;
  } catch (error) {
    lastError = error;
    await setTimeout(15000);
  }
}

if (lastError) {
  console.error(`Could not verify deployment at ${base.href}: ${lastError.message}`);
  process.exitCode = 1;
}
