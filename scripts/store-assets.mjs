#!/usr/bin/env node
/** Capture real extension UI and render the existing vector branding for the store. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import puppeteer from "puppeteer-core";
import { findChrome, parseImageDims, startServer } from "./browser-fixtures.mjs";

const root = resolve(import.meta.dirname, "..");
const output = join(root, "store/assets");
const temp = await mkdtemp(join(tmpdir(), "imd-store-assets-"));
const routes = {
  "/": { file: join(root, "store/demo/index.html"), type: "text/html" },
  "/promo": { file: join(root, "store/promo.html"), type: "text/html" },
  "/icon.png": { file: join(root, "icons/icon128.png"), type: "image/png" },
  "/icon.svg": { file: join(root, "icons/icon.svg"), type: "image/svg+xml" },
  "/alpine.svg": { file: join(root, "store/demo/alpine.svg"), type: "image/svg+xml" },
  "/alpine.mp4": { file: join(temp, "alpine.mp4"), type: "video/mp4", video: true },
};
const { server, port } = await startServer("127.0.0.1", routes);
const origin = `http://localhost:${port}`;
let browser;
const assets = [];

try {
  await mkdir(output, { recursive: true });
  browser = await puppeteer.launch({
    executablePath: findChrome(),
    headless: true,
    userDataDir: join(temp, "profile"),
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      `--disable-extensions-except=${join(root, "dist")}`,
      `--load-extension=${join(root, "dist")}`,
    ],
    defaultViewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
  });
  const target = await browser.waitForTarget((t) => t.type() === "service_worker");
  const worker = await target.worker();
  const settings = (patch) => worker.evaluate((values) => chrome.storage.sync.set(values), patch);
  const page = await browser.newPage();
  const settle = () =>
    page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((image) => image.decode()));
      await new Promise((resolveFrame) =>
        requestAnimationFrame(() => requestAnimationFrame(resolveFrame)),
      );
    });
  const capture = async (name, width = 1280, height = 800, transparent = false) => {
    await settle();
    const path = join(output, name);
    await page.screenshot({ path, omitBackground: transparent });
    const png = await readFile(path);
    assert.deepEqual(parseImageDims(png), { width, height });
    assert.equal(png[24], 8, "Store images must use 8-bit channels");
    assert.equal(png[25], transparent ? 6 : 2, "Only the store icon should have an alpha channel");
    assets.push({ file: name, width, height });
    console.log(`Saved ${name} (${width}×${height})`);
  };

  // Render the editable vector at its native resolution for our silent demo clip.
  await page.setViewport({ width: 1920, height: 1080 });
  await page.goto(origin + "/alpine.svg");
  await page.screenshot({ path: join(temp, "alpine.png") });
  execFileSync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-loop",
    "1",
    "-i",
    join(temp, "alpine.png"),
    "-vf",
    "scale=1280:720",
    "-t",
    "8",
    "-r",
    "24",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    "-an",
    join(temp, "alpine.mp4"),
  ]);

  // Promotions and store icon use the existing code-native brand assets.
  for (const [name, width, height] of [
    ["promo-small-440x280.png", 440, 280],
    ["promo-marquee-1400x560.png", 1400, 560],
  ]) {
    await page.setViewport({ width, height });
    await page.goto(origin + "/promo");
    await capture(name, width, height);
  }
  await page.setViewport({ width: 128, height: 128 });
  await page.goto(origin + "/promo");
  await page.setContent(
    `<style>html,body{margin:0;background:transparent}img{position:absolute;inset:9.143px;width:109.714px;height:109.714px}</style><img decoding="async" src="${origin}/icon.svg" alt="Media Downloader">`,
  );
  await capture("store-icon-128.png", 128, 128, true);

  await settings({
    blacklistedDomains: [],
    showPreviewButton: true,
    showVideoControls: true,
    autoPictureInPicture: false,
    useContextMenu: false,
    buttonPosition: "top-right",
  });
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(origin);
  await page.waitForSelector('#landscape[data-imd-processed="true"]');
  await page.hover("#landscape");
  await page.waitForSelector(".imd-action-group.imd-show");
  await capture("01-image-tools-1280x800.png");

  await page.locator(".imd-action-group.imd-show .imd-lightbox-btn").click();
  await page.waitForFunction(
    () => document.querySelector(".imd-lightbox-image")?.naturalWidth === 1920,
  );
  await page.waitForSelector(".imd-crop-overlay");
  await capture("02-full-resolution-crop-1280x800.png");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".imd-lightbox-overlay"));

  await settings({ useContextMenu: true });
  await page.goto(origin + "/?mode=context");
  await page.waitForSelector('#landscape[data-imd-processed="true"]');
  await page.click("#landscape", { button: "right" });
  await page.waitForSelector(".imd-context-menu-open");
  await capture("03-right-click-menu-1280x800.png");

  await settings({ useContextMenu: false });
  await page.goto(origin + "/?mode=video");
  await page.waitForFunction(() => document.querySelector("#film")?.readyState >= 2);
  await page.$eval("#film", (video) => {
    video.currentTime = 2;
  });
  await page.waitForFunction(() => !document.querySelector("#film").seeking);
  await page.waitForFunction(() => document.querySelector("#film").readyState >= 3);
  await new Promise((resolveFrame) => setTimeout(resolveFrame, 1000));
  await page.hover("#film");
  await page.waitForSelector(".imd-action-group.imd-show .imd-trim-btn");
  await capture("04-video-tools-1280x800.png");

  await writeFile(join(output, "manifest.json"), JSON.stringify({ assets }, null, 2) + "\n");
} finally {
  await browser?.close();
  await new Promise((resolveClose) => server.close(resolveClose));
  await rm(temp, { recursive: true, force: true });
}
