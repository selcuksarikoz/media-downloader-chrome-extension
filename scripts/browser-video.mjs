import { execFileSync } from "node:child_process";
import { join } from "node:path";

export async function runVideoChecks(ctx) {
  const {
    page,
    browser,
    worker,
    workerTarget,
    crossOrigin,
    downloadDir,
    check,
    setSettings,
    sleep,
    hoverMedia,
    elementCenter,
    clearToast,
    waitToast,
    waitClipboard,
    clearDownloads,
    waitNewDownload,
  } = ctx;
  await page.evaluate(() => {
    window.trimRequests = [];
    window.addEventListener("imd:mux-blob-tracks", (event) => {
      const { videoId, startTime, duration } = event.detail;
      window.trimRequests.push({ videoId, startTime, duration });
    });
  });
  const probe = (name) =>
    JSON.parse(
      execFileSync(
        "ffprobe",
        ["-v", "error", "-show_format", "-show_streams", "-of", "json", join(downloadDir, name)],
        { encoding: "utf8" },
      ),
    );
  const seek = async (id, time = 1.2) => {
    await page.evaluate(
      async (id, time) => {
        const v = document.getElementById(id);
        v.pause();
        v.currentTime = time;
        if (v.seeking)
          await new Promise((resolve) => v.addEventListener("seeked", resolve, { once: true }));
      },
      id,
      time,
    );
  };
  const readState = (id) =>
    page.$eval(`#${id}`, (v) => ({
      time: v.currentTime,
      paused: v.paused,
      rate: v.playbackRate,
      muted: v.muted,
      loop: v.loop,
    }));
  const openMenu = async (id) => {
    const { x, y } = await elementCenter(`#${id}`);
    await page.mouse.click(x, y, { button: "right" });
    await page.waitForSelector(".imd-context-menu-open");
  };
  const click = (selector) => page.locator(selector).click();
  const imageTab = async (mime, width = 640, height = 360) => {
    const target = await browser.waitForTarget((t) => t.url().startsWith(`data:${mime};`), {
      timeout: 15000,
    });
    const preview = await target.page();
    await preview.waitForFunction(() => document.querySelector("img")?.naturalWidth > 0);
    const dims = await preview.$eval("img", (i) => [i.naturalWidth, i.naturalHeight]);
    const tabs = await worker.evaluate(async () =>
      (await chrome.tabs.query({ currentWindow: true })).map((t) => ({
        active: t.active,
        index: t.index,
        url: t.url,
      })),
    );
    const source = tabs.find((t) => t.active);
    const adjacent = tabs.find((t) => !t.active && t.index === source.index + 1);
    check(
      `video preview: ${mime}, ${width}x${height}, inactive adjacent image tab`,
      dims[0] === width && dims[1] === height && Boolean(adjacent),
      JSON.stringify(dims),
    );
    await preview.close();
  };

  await setSettings({ autoPictureInPicture: false, useContextMenu: false });
  // Add real MediaSource and cross-origin progressive players after the base image suite.
  await page.evaluate(async (crossOrigin) => {
    for (const id of ["mse-video", "cross-video"]) {
      const card = document.createElement("div");
      card.className = "card video-card";
      const v = document.createElement("video");
      v.id = id;
      v.controls = true;
      v.muted = true;
      v.preload = "auto";
      card.append(v);
      document.querySelector(".wrap").append(card);
      if (id === "cross-video") {
        v.src = crossOrigin + "/cross.mp4";
        continue;
      }
      const source = new MediaSource();
      v.src = URL.createObjectURL(source);
      await new Promise((resolve) =>
        source.addEventListener("sourceopen", resolve, { once: true }),
      );
      const buffer = source.addSourceBuffer('video/mp4; codecs="avc1.42C01E"');
      buffer.appendBuffer(await (await fetch("/stream.mp4")).arrayBuffer());
      await new Promise((resolve) => buffer.addEventListener("updateend", resolve, { once: true }));
      source.endOfStream();
    }
  }, crossOrigin);
  await page.waitForFunction(() =>
    ["mse-video", "cross-video"].every(
      (id) =>
        document.getElementById(id)?.readyState >= 2 &&
        document.getElementById(id)?.dataset.imdCaptureId,
    ),
  );
  check(
    "MediaSource: actual SourceBuffer append decoded",
    await page.$eval("#mse-video", (v) => v.duration >= 5.9),
  );

  for (const id of ["direct-video", "blob-video", "mse-video"]) {
    for (const mode of ["hover", "context"]) {
      await setSettings({ useContextMenu: mode === "context" });
      await sleep(100);
      await seek(id);
      for (const [captureType, mime] of [
        ["jpg", "image/jpeg"],
        ["png", "image/png"],
        ["webp", "image/webp"],
      ]) {
        await setSettings({ captureType });
        if (mode === "hover") await hoverMedia(`#${id}`);
        else await openMenu(id);
        const root = mode === "hover" ? ".imd-action-group.imd-show" : ".imd-context-menu";
        await click(`${root} .imd-preview-btn`);
        await imageTab(mime);
        const state = await readState(id);
        check(
          `${id} ${mode} preview preserves paused time/rate/mute/loop`,
          Math.abs(state.time - 1.2) < 0.05 &&
            state.paused &&
            state.rate === 1 &&
            state.muted &&
            !state.loop,
        );
      }
      if (mode === "context") {
        await openMenu(id);
        await clearToast();
        await click(".imd-context-menu .imd-copy-btn");
        await waitToast("Copied to clipboard");
        const clipboard = await waitClipboard(640, 360);
        check(
          `${id}: context copy remains valid after menu removal`,
          clipboard.width === 640 &&
            clipboard.height === 360 &&
            !(await page.$(".imd-context-menu")),
        );
        const checkWebp = async () =>
          page.evaluate(async () => {
            const type = "web image/webp";
            if (!ClipboardItem.supports?.(type)) return !ClipboardItem.supports?.("image/webp");
            const [item] = await navigator.clipboard.read();
            if (!item?.types.includes(type) || !item.types.includes("image/png")) return false;
            const blob = await item.getType(type);
            return (await blob.slice(8, 12).text()) === "WEBP";
          });
        check(
          `${id}: copied frame includes the selected WebP bytes when supported`,
          await checkWebp(),
        );
        await openMenu(id);
        await click(".imd-context-menu .imd-capture-btn");
        await page.waitForFunction(
          () => document.querySelector(".imd-lightbox-image")?.naturalWidth === 640,
        );
        check(`${id}: context Capture Frame opens current-frame lightbox`, true);
        await clearToast();
        await click(".imd-lightbox-actions .imd-copy-btn");
        await waitToast("Copied to clipboard");
        check(`${id}: lightbox frame copy uses the same clipboard format`, await checkWebp());
        await page.keyboard.press("Escape");
        await page.waitForFunction(() => !document.querySelector(".imd-lightbox-overlay"));
      }
    }
  }

  // Deliberately tainted live canvas, blocked CORS probe and no captured segments:
  // the real captureVisibleTab fallback must still work in the chosen format.
  await setSettings({ useContextMenu: false, captureType: "webp" });
  await seek("cross-video");
  await hoverMedia("#cross-video");
  const before = await readState("cross-video");
  await click(".imd-action-group.imd-show .imd-preview-btn");
  const box = await page.$eval("#cross-video", (v) => ({
    width: v.getBoundingClientRect().width,
    height: v.getBoundingClientRect().height,
  }));
  await imageTab("image/webp", Math.round(box.width), Math.round(box.height));
  check(
    "cross-origin fallback preview preserves playback",
    JSON.stringify(before) === JSON.stringify(await readState("cross-video")),
  );

  // PiP uses a trusted click and is tested with a visible Chrome window.
  await hoverMedia("#direct-video");
  await click(".imd-action-group.imd-show .imd-pip-btn");
  await page.waitForFunction(() => document.pictureInPictureElement?.id === "direct-video");
  check("Picture-in-Picture enters from the video action", true);
  await page.evaluate(() => document.exitPictureInPicture());
  await page.waitForFunction(() => !document.pictureInPictureElement);
  await hoverMedia("#direct-video");
  check(
    "Picture-in-Picture button restores on exit",
    await page.$eval(".imd-action-group.imd-show .imd-pip-btn", (b) => !b.hidden),
  );

  // MSE full download reuses captured bytes from zero, without altering playback.
  await clearDownloads();
  await seek("mse-video", 2.4);
  await hoverMedia("#mse-video");
  await click(".imd-action-group.imd-show .imd-down-btn");
  const full = await waitNewDownload((name) => name.endsWith(".mp4"), 30000);
  const fullMeta = probe(full.name);
  const afterFull = await readState("mse-video");
  check(
    "MediaSource full download contains complete six-second video at original resolution",
    Number(fullMeta.format.duration) >= 5.9 &&
      fullMeta.streams[0].width === 640 &&
      fullMeta.streams[0].height === 360,
    JSON.stringify(fullMeta.format.duration),
  );
  check(
    "MediaSource full download preserves current playback",
    Math.abs(afterFull.time - 2.4) < 0.05 && afterFull.paused,
  );
  await clearDownloads();

  // Recreate the menu between Trim and Save: the job, not the DOM node, owns state.
  for (const id of ["direct-video", "blob-video", "mse-video", "cross-video"]) {
    await setSettings({ useContextMenu: true });
    await sleep(100);
    await seek(id, 1);
    await openMenu(id);
    await clearToast();
    await click(".imd-context-menu .imd-trim-btn");
    await waitToast("Trim recording started.");
    await sleep(700);
    await openMenu(id);
    check(
      `${id}: reopened menu shows Save trim and blocks conflicting download`,
      await page.evaluate(
        () =>
          document.querySelector(".imd-context-menu .imd-trim-btn")?.title === "Save trim" &&
          document.querySelector(".imd-context-menu .imd-down-btn")?.disabled,
      ),
    );
    const hit = await page.$eval(".imd-context-menu .imd-trim-btn", (button) => {
      const rect = button.getBoundingClientRect();
      const target = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return {
        reachable: button.contains(target),
        target: target?.closest("button")?.className || target?.tagName,
      };
    });
    check(
      `${id}: Save trim stays clickable above the download panel`,
      hit.reachable,
      JSON.stringify(hit),
    );
    const saveTime = await page.$eval(`#${id}`, (video) => video.currentTime);
    await click(".imd-context-menu .imd-trim-btn");
    const trim = await waitNewDownload((name) => /^video-\d+\.mp4$/.test(name), 60000);
    const meta = probe(trim.name);
    const request = await page.$eval(`#${id}`, (video) =>
      window.trimRequests.findLast(
        (item) => item.videoId === video.dataset.imdCaptureId && Number.isFinite(item.duration),
      ),
    );
    const duration = Number(meta.format.duration);
    check(
      `${id}: trim saves the chosen segment at original resolution`,
      duration > 0.3 &&
        duration < 4 &&
        Math.abs(duration - (saveTime - 1)) < 0.5 &&
        (!request || Math.abs(duration - request.duration) < 0.15) &&
        meta.streams.some((s) => s.width === 640 && s.height === 360),
      JSON.stringify({ duration, saveTime, request }),
    );
    await openMenu(id);
    await page.waitForFunction(
      () =>
        document.querySelector(".imd-context-menu .imd-trim-btn")?.title ===
          "Trim from current time" &&
        !document.querySelector(".imd-context-menu .imd-down-btn")?.disabled,
    );
    check(`${id}: terminal status clears menu busy state`, true);
    await page.keyboard.press("Escape");
    await clearDownloads();
  }

  await seek("mse-video", 0.5);
  await openMenu("mse-video");
  await clearToast();
  await click(".imd-context-menu .imd-trim-btn");
  await waitToast("Trim recording started.");
  await click(".imd-download-panel .imd-cancel-download:not([hidden])");
  await waitToast("Download canceled.");
  await openMenu("mse-video");
  check(
    "cancel releases trim and download controls",
    await page.$eval(
      ".imd-context-menu .imd-trim-btn",
      (b) => !b.disabled && b.title === "Trim from current time",
    ),
  );
  await page.keyboard.press("Escape");
  await sleep(300);
  const stored = await worker.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const r = indexedDB.open("imd-blob-store");
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const counts = await Promise.all(
      ["jobs", "chunks"].map(
        (name) =>
          new Promise((resolve) => {
            const r = db.transaction(name).objectStore(name).getAll();
            r.onsuccess = () => resolve(r.result);
          }),
      ),
    );
    db.close();
    return counts;
  });
  check(
    "completed jobs and chunks cleared; only empty cancellation markers retained",
    stored[1].length === 0 &&
      stored[0].every(
        (job) => job.status === "canceled" && job.seq === 0 && !job.finalBlob && !job.filename,
      ),
    JSON.stringify(stored),
  );

  // Live menu setting changes, blacklist cleanup, and native-menu behavior.
  await openMenu("direct-video");
  await setSettings({ showPreviewButton: false });
  await page.waitForFunction(
    () => document.querySelector(".imd-context-menu .imd-preview-btn")?.hidden,
  );
  await setSettings({ showPreviewButton: true });
  await page.waitForFunction(
    () => document.querySelector(".imd-context-menu .imd-preview-btn")?.hidden === false,
  );
  check("open video context menu reacts to Preview setting immediately", true);
  await setSettings({ blacklistedDomains: ["localhost"] });
  await page.waitForFunction(() => !document.querySelector(".imd-context-menu"));
  check("blacklist closes an already open context menu", true);
  await setSettings({ blacklistedDomains: [], useContextMenu: false });
  await page.waitForSelector(".imd-action-group");
  const nativeAllowed = await page.$eval("#direct", (img) => {
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    img.dispatchEvent(event);
    return !event.defaultPrevented;
  });
  check("hover mode leaves native contextmenu event untouched", nativeAllowed);

  const options = await browser.newPage();
  await options.goto(workerTarget.url().replace("background.js", "options.html"));
  const version = await worker.evaluate(() => chrome.runtime.getManifest().version);
  check(
    "Options shows the project link and installed extension version",
    await options.evaluate(
      (installed) =>
        document.querySelector(".opt-about-link").href ===
          "https://selcuksarikoz.com/portfolio/media-downloader" &&
        document.querySelector("#extensionVersion").textContent === installed,
      version,
    ),
  );
  await options.select("#captureType", "png");
  await options.locator("#save").click();
  await options.waitForFunction(() =>
    document.querySelector("#status")?.textContent.includes("saved"),
  );
  check(
    "Options saves real settings through Chrome storage",
    await worker.evaluate(
      async () => (await chrome.storage.sync.get("captureType")).captureType === "png",
    ),
  );
  await options.close();
  await page.bringToFront();
  check(
    "install did not automatically open Options",
    (await browser.pages()).every((p) => !p.url().endsWith("options.html")),
  );
}
