export async function runFrameStripChecks({
  page,
  worker,
  check,
  setSettings,
  hoverMedia,
  elementCenter,
  waitNewDownload,
}) {
  await page.bringToFront();
  await setSettings({ useContextMenu: false, captureType: "png", autoPictureInPicture: false });
  const videoSelector = "#direct-video";
  const seek = (time, selector = videoSelector) =>
    page.$eval(
      selector,
      async (video, time) => {
        video.pause();
        video.currentTime = time;
        if (video.seeking) {
          await new Promise((resolve) => video.addEventListener("seeked", resolve, { once: true }));
        }
      },
      time,
    );
  const assertTimes = (times) =>
    page.waitForFunction(
      (expected) => {
        const actual = Array.from(
          document.querySelectorAll(".imd-strip-frames li span"),
          (node) => node.textContent,
        );
        return actual.join(",") === expected.join(",");
      },
      {},
      times,
    );
  const closeStrip = () => page.locator(".imd-strip-close").click();
  await seek(2);
  await hoverMedia(videoSelector);
  await page.locator(".imd-action-group.imd-show .imd-frame-strip-btn").click();
  await assertTimes(["00:02.000"]);
  check("frame strip: opening a new strip captures the current frame immediately", true);
  await seek(1);
  // The bottom-centered strip can cover the middle of this video.
  const exposedPoint = async () => {
    const { box } = await elementCenter(videoSelector);
    return { x: box.x + 12, y: box.y + 12 };
  };
  const exposed = await exposedPoint();
  await page.mouse.move(exposed.x, exposed.y);
  await page.locator(".imd-action-group.imd-show .imd-frame-strip-btn").click();
  await assertTimes(["00:01.000", "00:02.000"]);
  await seek(3);
  await page.locator(".imd-strip-add").click();
  await assertTimes(["00:01.000", "00:02.000", "00:03.000"]);
  await page.locator('[aria-label="Remove frame at 00:02.000"]').click();
  await assertTimes(["00:01.000", "00:03.000"]);
  const strip = await page.$(".imd-frame-strip");
  const stripBox = await strip.boundingBox();
  await page.mouse.move(stripBox.x + 6, stripBox.y + 6);
  await page.waitForFunction(() => {
    const stripRect = document.querySelector(".imd-frame-strip").getBoundingClientRect();
    return [...document.querySelectorAll(".imd-action-group.imd-show")].every((group) => {
      const rect = group.getBoundingClientRect();
      return (
        rect.bottom <= stripRect.top ||
        rect.top >= stripRect.bottom ||
        rect.right <= stripRect.left ||
        rect.left >= stripRect.right
      );
    });
  });
  check("frame strip: hover controls stay clear of the strip", true);
  check(
    "frame strip: hover adds ordered timestamps and removes an individual frame without seeking",
    await page.$eval(videoSelector, (video) => video.paused && video.currentTime === 3),
  );
  await page.locator(".imd-strip-save").click();
  const output = await waitNewDownload((name) => /^frame-strip-\d+\.png$/.test(name));
  check(
    "frame strip: saves a single PNG sheet",
    output.buffer.subarray(1, 4).toString() === "PNG" &&
      output.buffer.readUInt32BE(16) > 1280 &&
      output.buffer.readUInt32BE(20) > 360,
    output.name,
  );
  const roundedFrames = await page.evaluate(async (data) => {
    const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
    const bitmap = await createImageBitmap(blob);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(bitmap, 0, 0);
      const pixel = (x, y) => context.getImageData(x, y, 1, 1).data.join(",");
      // The first frame starts at padding (26) + inset (12). Its corner
      // should match the card, while a pixel inside the curve should not.
      return pixel(38, 38) === pixel(36, 38) && pixel(54, 54) !== pixel(38, 38);
    } finally {
      bitmap.close();
    }
  }, output.buffer.toString("base64"));
  check(
    "frame strip: the exported image clips individual frames to rounded corners",
    roundedFrames,
  );
  const thumbnailUrls = () =>
    page.$$eval(".imd-strip-frames img", (images) => images.map((image) => image.src));
  const areRevoked = (urls) =>
    page.evaluate(async (urls) => {
      const results = await Promise.allSettled(urls.map((url) => fetch(url)));
      return urls.length > 0 && results.every((result) => result.status === "rejected");
    }, urls);
  const urls = await thumbnailUrls();
  await closeStrip();
  check("frame strip: closing releases every thumbnail URL", await areRevoked(urls));
  await setSettings({ useContextMenu: true });
  await page.waitForFunction(() => !document.querySelector(".imd-action-group"));
  const { x, y } = await exposedPoint();
  await page.mouse.click(x, y, { button: "right" });
  await page.locator(".imd-context-menu-open .imd-frame-strip-btn").click();
  await assertTimes(["00:01.000", "00:03.000", "00:03.000"]);
  await seek(2.5);
  await page.mouse.click(x, y, { button: "right" });
  await page.locator(".imd-context-menu-open .imd-frame-strip-btn").click();
  await assertTimes(["00:01.000", "00:02.500", "00:03.000", "00:03.000"]);
  check("frame strip: each context menu click adds one frame, including on reopen", true);
  await page.locator('[aria-label="Remove frame at 00:02.500"]').click();
  await page.locator('[aria-label="Remove frame at 00:03.000"]').click();
  await closeStrip();

  const shortcuts = await worker.evaluate(() => chrome.commands.getAll());
  check(
    "frame capture shortcut: Chrome registers the capture command",
    Boolean(shortcuts.find(({ name }) => name === "capture-frame")?.shortcut),
  );
  check(
    "frame strip shortcut: Chrome registers a separate command",
    Boolean(shortcuts.find(({ name }) => name === "open-frame-strip")?.shortcut),
  );

  // Exercise the tab message used by browser commands without synthesizing system keystrokes.
  const runShortcutAction = (action) =>
    worker.evaluate(async (action) => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      const target = await chrome.tabs.sendMessage(
        tab.id,
        { action: "findFrameCaptureTarget" },
        { frameId: 0 },
      );
      return chrome.tabs.sendMessage(
        tab.id,
        { action, videoId: target.target.videoId },
        { frameId: 0 },
      );
    }, action);
  check(
    "frame capture shortcut: opens the existing frame lightbox",
    (await runShortcutAction("captureFrameShortcut"))?.ok,
  );
  await page.waitForFunction(() => document.querySelector(".imd-lightbox-image")?.naturalWidth > 0);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".imd-lightbox-overlay"));
  await page.evaluate(() => {
    window.addEventListener(
      "contextmenu",
      (event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      { capture: true, once: true },
    );
  });
  await page.mouse.click(x, y, { button: "right" });
  check("custom player can suppress the context menu", !(await page.$(".imd-context-menu")));
  await seek(3.5);
  check(
    "frame strip shortcut: reopens the strip and adds a frame when right-click is blocked",
    (await runShortcutAction("openFrameStripShortcut"))?.ok,
  );
  await assertTimes(["00:01.000", "00:03.000", "00:03.500"]);
  await seek(4);
  check(
    "frame strip shortcut: pressing the same shortcut again adds the current frame",
    (await runShortcutAction("openFrameStripShortcut"))?.ok,
  );
  await assertTimes(["00:01.000", "00:03.000", "00:03.500", "00:04.000"]);
  await seek(4.5);
  check(
    "frame capture shortcut: adds a frame while its strip is open",
    (await runShortcutAction("captureFrameShortcut"))?.ok,
  );
  await assertTimes(["00:01.000", "00:03.000", "00:03.500", "00:04.000", "00:04.500"]);
  const cardInView = (position) =>
    page.$eval(
      ".imd-strip-frames",
      (list, position) => {
        const card = list.children[position].getBoundingClientRect();
        const bounds = list.getBoundingClientRect();
        return (
          list.scrollWidth > list.clientWidth &&
          card.left >= bounds.left - 1 &&
          card.right <= bounds.right + 1
        );
      },
      position,
    );
  check(
    "frame strip: adding a later frame scrolls the overflowing list to the right",
    await cardInView(4),
  );
  await seek(0.5);
  await page.locator(".imd-strip-add").click();
  await assertTimes(["00:00.500", "00:01.000", "00:03.000", "00:03.500", "00:04.000", "00:04.500"]);
  check("frame strip: adding an earlier frame reveals it in timestamp order", await cardInView(0));
  await page.$eval(videoSelector, (video) => video.remove());
  await page.waitForFunction(() => !document.querySelector(".imd-frame-strip"));
  check("frame strip: removal of the video closes its panel", true);
  await seek(1.75, "#blob-video");
  const openBlobStrip = async () => {
    const point = await elementCenter("#blob-video");
    await page.mouse.move(point.x, point.y);
    return runShortcutAction("openFrameStripShortcut");
  };
  check(
    "frame strip shortcut: opening a new strip captures its first frame",
    (await openBlobStrip())?.ok,
  );
  await assertTimes(["00:01.750"]);
  for (let i = 0; i < 3; i++) {
    const previousUrls = await thumbnailUrls();
    await closeStrip();
    if (!(await areRevoked(previousUrls)))
      throw new Error("Closed strip still owns a thumbnail URL");
    await openBlobStrip();
    await assertTimes(Array(i + 2).fill("00:01.750"));
  }
  await closeStrip();
  await page.$eval("#blob-video", async (video) => {
    const loaded = new Promise((resolve) =>
      video.addEventListener("loadeddata", resolve, { once: true }),
    );
    video.load();
    await loaded;
  });
  await seek(2, "#blob-video");
  await openBlobStrip();
  await assertTimes(["00:02.000"]);
  check(
    "frame strip: repeated closes release URLs and reloading a closed video discards old frames",
    true,
  );
}
