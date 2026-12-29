#!/usr/bin/env node
/**
 * Real-browser regression smoke test for the built extension in `dist/`.
 *
 * Usage: npm run build && npm run test:browser
 * Override the Chrome binary with CHROME_PATH=/path/to/chrome
 */
import puppeteer from "puppeteer-core";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { findChrome, createFixtures, buildHtml, startServer } from "./browser-fixtures.mjs";
import { runVideoChecks } from "./browser-video.mjs";
import { runImageChecks } from "./browser-images.mjs";
import { runCaptionedPipChecks } from "./browser-pip.mjs";
import { runFrameStripChecks } from "./browser-frame-strip.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const DIST = join(ROOT, "dist");

const results = [];
function check(name, condition, detail = "") {
  const ok = Boolean(condition);
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}
function skip(name, reason) {
  results.push({ name, ok: true, skipped: true, detail: reason });
  console.log(`SKIP ${name} — ${reason}`);
}

const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");

async function main() {
  if (!existsSync(DIST)) throw new Error("dist/ is missing. Run npm run build first.");
  const tempDir = await mkdtemp(join(tmpdir(), "imd-browser-smoke-"));
  const fixtureDir = join(tempDir, "fixtures");
  const downloadDir = join(tempDir, "downloads");
  const profileDir = join(tempDir, "profile");
  await mkdir(fixtureDir, { recursive: true });
  await mkdir(downloadDir, { recursive: true });
  await mkdir(join(profileDir, "Default"), { recursive: true });
  // Chrome's downloads API only honors the `filename` option when the default
  // download directory comes from Preferences. CDP Browser.setDownloadBehavior
  // with a downloadPath overrides it and ignores the API filename.
  await writeFile(
    join(profileDir, "Default", "Preferences"),
    JSON.stringify({
      download: {
        default_directory: downloadDir,
        prompt_for_download: false,
        directory_upgrade: true,
      },
      savefile: { default_directory: downloadDir },
    }),
  );
  await createFixtures(fixtureDir);
  const fixture = async (name) => readFile(join(fixtureDir, name));
  const directPng = await fixture("direct.png");
  const dataUrl = `data:image/png;base64,${(await fixture("data.png")).toString("base64")}`;
  const hasVideo = existsSync(join(fixtureDir, "sample.mp4"));
  const types = {
    png: "image/png",
    jpg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    svg: "image/svg+xml",
    mp4: "video/mp4",
  };
  const fileRoute = (name, video = false) => ({
    file: join(fixtureDir, name),
    type: types[name.slice(name.lastIndexOf(".") + 1)],
    video,
  });
  let html = "";
  let origin = "";
  let routesA = {};
  const routesB = {
    "/cross.mp4": fileRoute("sample.mp4", true),
    "/cross.png": { file: join(fixtureDir, "cross.png"), type: "image/png" },
  };
  const serverB = await startServer("127.0.0.1", routesB);
  const crossOrigin = `http://127.0.0.1:${serverB.port}`;
  html = buildHtml(crossOrigin, dataUrl);
  routesA = {
    "/": { html },
    "/link-target": { html: "<!doctype html><title>Link target</title><h1>Link target</h1>" },
    "/media/": { file: join(fixtureDir, "noname.png"), type: "image/png" },
    "/sample.mp4": fileRoute("sample.mp4", true),
    "/stream.mp4": fileRoute("stream.mp4", true),
    "/fixtures/direct.png": fileRoute("direct.png"),
    "/fixtures/small.png": fileRoute("small.png"),
    "/fixtures/large.png": fileRoute("large.png"),
    "/fixtures/data.png": fileRoute("data.png"),
    "/fixtures/blob.png": fileRoute("blob.png"),
    "/fixtures/lazy.png": fileRoute("lazy.png"),
    "/fixtures/noname.png": fileRoute("noname.png"),
    "/fixtures/photo.svg": fileRoute("photo.svg"),
  };
  for (const name of ["photo.webp", "photo.jpg", "anim.gif"]) {
    if (existsSync(join(fixtureDir, name))) routesA[`/fixtures/${name}`] = fileRoute(name);
  }
  const serverA = await startServer("127.0.0.1", routesA);
  origin = `http://localhost:${serverA.port}`;

  const browser = await puppeteer.launch({
    executablePath: findChrome(),
    headless: process.env.HEADED !== "1",
    ignoreDefaultArgs: ["--disable-extensions"],
    userDataDir: profileDir,
    args: [
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
      "--no-sandbox",
      "--autoplay-policy=no-user-gesture-required",
    ],
    defaultViewport: { width: 1280, height: 900 },
  });
  const pageErrors = [];
  try {
    const context = browser.defaultBrowserContext();
    await context.overridePermissions(origin, ["clipboard-read", "clipboard-write"]);
    const workerTarget = await browser.waitForTarget(
      (target) => target.type() === "service_worker",
      {
        timeout: 15000,
      },
    );
    const worker = await workerTarget.worker();
    const setSettings = (values) =>
      worker.evaluate(async (patch) => {
        await chrome.storage.sync.set(patch);
      }, values);
    const optionsUrl = workerTarget.url().replace("background.js", "options.html");
    if (process.argv.includes("--pip-only")) {
      await runCaptionedPipChecks({ browser, fixtureDir, check, setSettings, optionsUrl });
      if (results.some((result) => !result.ok)) process.exitCode = 1;
      return;
    }
    await setSettings({ blacklistedDomains: [], showSaveAs: false });

    const page = await browser.newPage();
    await page.evaluateOnNewDocument(() => {
      window.imdSmokeEvents = [];
      for (const type of ["blur", "scroll", "pointerdown", "click"]) {
        window.addEventListener(
          type,
          (event) => {
            window.imdSmokeEvents.push({
              type,
              target: event.target?.className || event.target?.nodeName,
              time: performance.now(),
              scrollY,
              menu: Boolean(document.querySelector(".imd-context-menu")),
            });
            if (window.imdSmokeEvents.length > 40) window.imdSmokeEvents.shift();
          },
          true,
        );
      }
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(origin + "/");
    try {
      await page.waitForFunction(
        () => {
          const images = [...document.querySelectorAll("img")];
          const videos = [...document.querySelectorAll("video")];
          return (
            images.every(
              (img) => img.complete && img.naturalWidth > 0 && img.dataset.imdProcessed === "true",
            ) &&
            videos.every(
              (video) =>
                video.readyState >= 2 &&
                video.videoWidth > 0 &&
                video.dataset.imdProcessed === "true" &&
                video.dataset.imdCaptureId,
            )
          );
        },
        { timeout: 30000 },
      );
    } catch (error) {
      const snapshot = await page.evaluate(() => ({
        active: document.visibilityState,
        imgs: [...document.querySelectorAll("img")].map((img) => ({
          id: img.id,
          complete: img.complete,
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
          processed: img.dataset.imdProcessed,
          src: (img.currentSrc || img.src).slice(0, 90),
        })),
        videos: [...document.querySelectorAll("video")].map((video) => ({
          id: video.id,
          readyState: video.readyState,
          width: video.videoWidth,
          height: video.videoHeight,
          processed: video.dataset.imdProcessed,
          captureId: video.dataset.imdCaptureId,
          error: video.error?.message,
          src: (video.currentSrc || video.src).slice(0, 90),
        })),
        groups: document.querySelectorAll(".imd-action-group").length,
      }));
      console.error("Media readiness timeout:", JSON.stringify({ snapshot, pageErrors }, null, 2));
      throw error;
    }
    await page.bringToFront();

    const readClipboard = () =>
      page.evaluate(async () => {
        const items = await navigator.clipboard.read();
        const types = items.flatMap((item) => item.types);
        if (!types.includes("image/png")) return { types };
        const blob = await items[0].getType("image/png");
        const bitmap = await createImageBitmap(blob);
        return { types, width: bitmap.width, height: bitmap.height };
      });
    const clearToast = () =>
      page.evaluate(() => {
        const toast = document.querySelector(".imd-toast");
        if (toast) toast.textContent = "";
      });
    const waitClipboard = async (width, height, timeout = 15000) => {
      const start = Date.now();
      let last = null;
      while (Date.now() - start < timeout) {
        last = await readClipboard().catch((error) => ({ error: error.message }));
        if (last.width === width && last.height === height) return last;
        await sleep(100);
      }
      return last;
    };
    const elementCenter = async (selector) => {
      const element = await page.$(selector);
      await element.scrollIntoView();
      await sleep(80);
      const box = await element.boundingBox();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
    };
    const hoverMedia = async (selector) => {
      const center = await elementCenter(selector);
      await page.mouse.move(2, 2);
      await sleep(150);
      await page.mouse.move(center.x, center.y);
      await page.waitForSelector(".imd-action-group.imd-show .imd-copy-btn", { timeout: 5000 });
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      return center;
    };
    const waitToast = (text, timeout = 15000) =>
      page.waitForFunction(
        (expected) => (document.querySelector(".imd-toast")?.textContent || "").includes(expected),
        { timeout },
        text,
      );
    const listDownloads = async () =>
      (await readdir(downloadDir).catch(() => [])).filter((name) => !name.endsWith(".crdownload"));
    const clearDownloads = async () => {
      for (const name of await listDownloads()) await rm(join(downloadDir, name), { force: true });
    };
    const waitNewDownload = async (predicate, timeout = 20000) => {
      // Each scenario clears its output directory before dispatch. Include files
      // completed before this poll starts (small downloads can finish instantly).
      const existing = new Set();
      const start = Date.now();
      while (Date.now() - start < timeout) {
        const names = (await listDownloads()).filter((name) => !existing.has(name));
        for (const name of names) {
          if (!predicate(name)) continue;
          const path = join(downloadDir, name);
          const info = await stat(path);
          if (!info.size) continue;
          await sleep(150);
          const stable = await stat(path);
          if (stable.size !== info.size) continue;
          return { name, buffer: await readFile(path) };
        }
        await sleep(100);
      }
      throw new Error(
        `Timed out waiting for download; files: ${(await listDownloads()).join(", ")}`,
      );
    };

    const checkFrameStrip = () =>
      runFrameStripChecks({
        page,
        worker,
        check,
        setSettings,
        hoverMedia,
        elementCenter,
        waitNewDownload,
      });
    if (process.argv.includes("--frame-strip-only")) {
      await checkFrameStrip();
      if (results.some((result) => !result.ok)) process.exitCode = 1;
      return;
    }

    await runImageChecks({
      page,
      browser,
      worker,
      origin,
      fixtureDir,
      routesA,
      check,
      setSettings,
      sleep,
      sha256,
      directPng,
      hoverMedia,
      elementCenter,
      clearToast,
      waitToast,
      waitClipboard,
      clearDownloads,
      waitNewDownload,
    });
    let clipboard;
    // 6. Direct and Blob video actions.
    if (!hasVideo) {
      skip("video actions", "ffmpeg not available to generate sample.mp4");
    } else {
      await setSettings({ captureType: "png" });
      const sampleMp4 = await fixture("sample.mp4");
      const hoverVideo = async (selector) => {
        await page.evaluate((sel) => {
          const video = document.querySelector(sel);
          video.pause();
          video.currentTime = 1.2;
        }, selector);
        await page.waitForFunction(
          (sel) => {
            const video = document.querySelector(sel);
            return Math.abs(video.currentTime - 1.2) < 0.1 && video.readyState >= 2;
          },
          { timeout: 6000 },
          selector,
        );
        await sleep(250);
        return hoverMedia(selector);
      };
      for (const id of ["direct-video", "blob-video"]) {
        await hoverVideo(`#${id}`);
        const visibleTitles = await page.evaluate(() =>
          [...document.querySelectorAll(".imd-action-group.imd-show button")]
            .filter((button) => !button.hidden)
            .map((button) => button.title),
        );
        check(
          `video (${id}): exposes full download, trim, capture, copy and PiP actions`,
          [
            "Download Video",
            "Trim from current time",
            "Capture Frame",
            "Copy current frame to clipboard",
            "Picture-in-Picture",
          ].every((title) => visibleTitles.includes(title)),
          JSON.stringify(visibleTitles),
        );
        await clearToast();
        await page.locator(".imd-action-group.imd-show .imd-copy-btn").click();
        await waitToast("Copied to clipboard (png)");
        clipboard = await waitClipboard(640, 360);
        const playbackAfterCopy = await page.evaluate((sel) => {
          const video = document.querySelector(sel);
          return { time: video.currentTime, paused: video.paused };
        }, `#${id}`);
        check(
          `video (${id}): copy current frame -> 640x360 PNG without changing playback`,
          clipboard.width === 640 &&
            clipboard.height === 360 &&
            Math.abs(playbackAfterCopy.time - 1.2) < 0.1 &&
            playbackAfterCopy.paused,
          JSON.stringify({ clipboard, playbackAfterCopy }),
        );
        await hoverVideo(`#${id}`);
        await clearToast();
        await page.locator(".imd-action-group.imd-show .imd-capture-btn").click();
        await page.waitForSelector(".imd-lightbox-overlay .imd-lightbox-image", { timeout: 15000 });
        await page.waitForFunction(
          () => {
            const image = document.querySelector(".imd-lightbox-image");
            return image?.complete && image.naturalWidth === 640 && image.naturalHeight === 360;
          },
          { timeout: 15000 },
        );
        const capturedInfo = await page.$eval(
          ".imd-lightbox-size",
          (element) => element.textContent,
        );
        const playbackAfterCapture = await page.evaluate((sel) => {
          const video = document.querySelector(sel);
          return { time: video.currentTime, paused: video.paused };
        }, `#${id}`);
        check(
          `video (${id}): capture opens frame lightbox without changing playback`,
          capturedInfo.includes("Crop · 640 × 360 px") &&
            Math.abs(playbackAfterCapture.time - 1.2) < 0.1 &&
            playbackAfterCapture.paused,
          capturedInfo,
        );
        await page.keyboard.press("Escape");
        await page.waitForFunction(() => !document.querySelector(".imd-lightbox-overlay"));

        await clearDownloads();
        await hoverVideo(`#${id}`);
        await page.locator(".imd-action-group.imd-show .imd-down-btn").click();
        const expectedName = id === "direct-video" ? "sample.mp4" : /^video-\d+\.mp4$/;
        const videoDownload = await waitNewDownload(
          (name) =>
            typeof expectedName === "string" ? name === expectedName : expectedName.test(name),
          30000,
        );
        check(
          `video (${id}): full download from 0 saves original bytes with source filename`,
          sha256(videoDownload.buffer) === sha256(sampleMp4) &&
            (typeof expectedName === "string"
              ? videoDownload.name === expectedName
              : expectedName.test(videoDownload.name)),
          `${videoDownload.name} ${videoDownload.buffer.length}b`,
        );
        const playbackAfterDownload = await page.evaluate((sel) => {
          const video = document.querySelector(sel);
          return { time: video.currentTime, paused: video.paused };
        }, `#${id}`);
        check(
          `video (${id}): download does not seek or change playback`,
          Math.abs(playbackAfterDownload.time - 1.2) < 0.1 && playbackAfterDownload.paused,
          JSON.stringify(playbackAfterDownload),
        );
        await clearDownloads();
      }
      // Direct video trim start/save through the bridge + FFmpeg.
      await page.evaluate(() => {
        const video = document.querySelector("#direct-video");
        video.pause();
        video.currentTime = 0.8;
      });
      await page.waitForFunction(
        () => Math.abs(document.querySelector("#direct-video").currentTime - 0.8) < 0.1,
      );
      await sleep(250);
      await hoverMedia("#direct-video");
      await clearToast();
      await page.locator(".imd-action-group.imd-show .imd-trim-btn").click();
      await waitToast("Trim recording started.");
      await sleep(1400);
      const trimRecording = await page.evaluate(() => {
        const video = document.querySelector("#direct-video");
        return {
          time: video.currentTime,
          paused: video.paused,
          label: document.querySelector(".imd-action-group.imd-show .imd-trim-btn")?.title,
        };
      });
      await page.locator(".imd-action-group.imd-show .imd-trim-btn").click();
      let trimSaved = true;
      try {
        await waitToast("Trim saved.", 60000);
      } catch {
        trimSaved = false;
      }
      const trimDownload = trimSaved
        ? await waitNewDownload((name) => /^video-\d+\.mp4$/.test(name), 30000).catch(() => null)
        : null;
      check(
        "direct video trim: start shows Save, Save finalizes timestamp-named MP4 through FFmpeg",
        trimRecording.paused === false &&
          trimRecording.time > 1 &&
          trimRecording.label === "Save trim" &&
          Boolean(trimDownload) &&
          /^video-\d+\.mp4$/.test(trimDownload.name) &&
          trimDownload.buffer.length > 1000 &&
          trimDownload.buffer.includes(Buffer.from("ftyp")),
        JSON.stringify({ trimRecording, saved: trimSaved, file: trimDownload?.name }),
      );
      await page.keyboard.press("Escape");
      await clearDownloads();
    }

    await runVideoChecks({
      page,
      browser,
      worker,
      workerTarget,
      origin,
      crossOrigin,
      fixtureDir,
      downloadDir,
      check,
      setSettings,
      sleep,
      sha256,
      hoverMedia,
      elementCenter,
      clearToast,
      waitToast,
      waitClipboard,
      clearDownloads,
      waitNewDownload,
    });

    await runCaptionedPipChecks({ browser, fixtureDir, check, setSettings, optionsUrl });
    if (hasVideo) await checkFrameStrip();

    // 7. No uncaught page errors during the entire run.
    check("page errors: none", pageErrors.length === 0, pageErrors.join(" | "));
  } catch (error) {
    if (process.argv.includes("--pip-only") || process.argv.includes("--frame-strip-only"))
      throw error;
    const pages = await browser.pages();
    const failedPage = pages.find((candidate) => candidate.url() === origin + "/");
    await mkdir(join(ROOT, "out"), { recursive: true });
    await failedPage?.screenshot({ path: join(ROOT, "out/browser-failure.png") });
    console.error("Recent UI events:", await failedPage?.evaluate(() => window.imdSmokeEvents));
    console.error(
      await failedPage?.evaluate(() =>
        [...document.querySelectorAll(".imd-action-group")].slice(0, 2).map((el) => ({
          cls: el.className,
          style: el.getAttribute("style"),
          css: {
            opacity: getComputedStyle(el).opacity,
            pointer: getComputedStyle(el).pointerEvents,
          },
          rect: el.getBoundingClientRect().toJSON(),
        })),
      ),
    );
    throw error;
  } finally {
    await browser.close();
    serverA.server.close();
    serverB.server.close();
    await rm(tempDir, { recursive: true, force: true });
  }
  const failed = results.filter((result) => !result.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
  await mkdir(join(ROOT, "out"), { recursive: true });
  await writeFile(
    join(ROOT, "out/browser-results.json"),
    JSON.stringify(
      { browser: "Chrome for Testing", headed: process.env.HEADED === "1", results },
      null,
      2,
    ),
  );
  if (failed.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error("Browser smoke test crashed:", error);
  process.exitCode = 1;
});
