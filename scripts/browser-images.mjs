import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseImageDims } from "./browser-fixtures.mjs";

export async function runImageChecks(ctx) {
  const { page, browser, worker, origin, fixtureDir, routesA, check, setSettings, sleep, sha256, directPng, hoverMedia, elementCenter, clearToast, waitToast, waitClipboard, clearDownloads, waitNewDownload } = ctx;
    // 1. Hover Copy across image types and source strategies.
    const copyCases = [
      ["direct", 1000, 500],
      ["srcset", existsSync(join(fixtureDir, "large.png")) ? 1600 : 400, existsSync(join(fixtureDir, "large.png")) ? 900 : 225],
      ["lazy", 1400, 700],
      ["svg", 800, 400],
      ["data", 820, 410],
      ["blob", 760, 380],
      ["cross", 680, 340],
    ];
    if (routesA["/fixtures/photo.webp"]) copyCases.splice(2, 0, ["webp", 400, 225]);
    if (routesA["/fixtures/photo.jpg"]) copyCases.splice(3, 0, ["jpeg", 400, 225]);
    if (routesA["/fixtures/anim.gif"]) copyCases.splice(4, 0, ["gif", 400, 225]);
    for (const [id, width, height] of copyCases) {
      await hoverMedia(`#${id}`);
      await clearToast();
      await page.locator(".imd-action-group.imd-show .imd-copy-btn").click();
      await waitToast("Copied to clipboard (png)");
      const clipboard = await waitClipboard(width, height);
      check(
        `hover copy: ${id} -> ${width}x${height} PNG`,
        clipboard.types?.includes("image/png") && clipboard.width === width && clipboard.height === height,
        JSON.stringify(clipboard),
      );
    }

    // 2. Hover Preview opens an inactive tab next to the source tab.
    await hoverMedia("#direct");
    await clearToast();
    await page.locator(".imd-action-group.imd-show .imd-preview-btn").click();
    await waitToast("Preview opened.");
    let previewTarget = null;
    for (let attempt = 0; attempt < 50 && !previewTarget; attempt++) {
      previewTarget = (await browser.targets()).find((target) => target.url() === origin + "/fixtures/direct.png");
      if (!previewTarget) await sleep(100);
    }
    let tabs = await worker.evaluate(async () =>
      (await chrome.tabs.query({ currentWindow: true })).map((tab) => ({
        active: tab.active,
        index: tab.index,
      })),
    );
    const sourceTab = tabs.find((tab) => tab.active);
    const previewTab = tabs.find((tab) => !tab.active && tab.index === sourceTab.index + 1);
    check(
      "hover preview: opens source image in inactive tab next to source",
      Boolean(previewTarget) && Boolean(previewTab) && (await browser.pages()).find((p) => p.url() === origin + "/") === page,
      JSON.stringify(tabs),
    );
    if (previewTarget) await (await previewTarget.page())?.close();
    await sleep(150);

    // 3. Lightbox auto-crop, crop resize, cropped copy/preview/download, full download.
    const openLightbox = async () => {
      await hoverMedia("#direct");
      await page.locator(".imd-action-group.imd-show .imd-lightbox-btn").click();
      await page.waitForSelector(".imd-lightbox-overlay .imd-lightbox-image", { timeout: 10000 });
      await page.waitForFunction(() => !document.querySelector(".imd-action-group.imd-show"));
      await page.waitForFunction(() => {
        const image = document.querySelector(".imd-lightbox-image");
        return image?.complete && image.naturalWidth === 1000 && Boolean(document.querySelector(".imd-crop-rect"));
      }, { timeout: 10000 });
      await sleep(100);
    };
    const resizeCropToHalf = async () => {
      const stage = await (await page.$(".imd-lightbox-stage")).boundingBox();
      const handle = await (await page.$(".imd-crop-h-se")).boundingBox();
      await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
      await page.mouse.down();
      await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2, { steps: 8 });
      await page.mouse.up();
      const info = await page.$eval(".imd-lightbox-size", (el) => el.textContent);
      const match = /Crop · (\d+) × (\d+) px/.exec(info);
      return { info, width: Number(match?.[1]), height: Number(match?.[2]) };
    };
    await openLightbox();
    check(
      "lightbox: opens with full-image crop overlay and crop button active",
      await page.evaluate(() => {
        const rect = document.querySelector(".imd-crop-rect");
        return (
          document.querySelector(".imd-crop-btn")?.classList.contains("imd-active") === true &&
          rect?.style.left === "0%" &&
          rect?.style.top === "0%" &&
          rect?.style.width === "100%" &&
          rect?.style.height === "100%"
        );
      }),
    );
    await clearToast();
    await page.locator(".imd-lightbox-actions .imd-copy-btn").click();
    await waitToast("Copied to clipboard (png).");
    let clipboard = await waitClipboard(1000, 500);
    check(
      "lightbox crop copy: full selection copies 1000x500 PNG",
      clipboard.width === 1000 && clipboard.height === 500,
      JSON.stringify(clipboard),
    );
    const crop = await resizeCropToHalf();
    check("lightbox crop: resizing updates crop dimensions", crop.width > 0 && crop.width < 1000 && crop.height > 0 && crop.height < 500, crop.info);
    await clearToast();
    await page.locator(".imd-lightbox-actions .imd-copy-btn").click();
    await waitToast("Copied to clipboard (png).");
    clipboard = await waitClipboard(crop.width, crop.height);
    check(
      `lightbox crop copy: copies ${crop.width}x${crop.height} cropped PNG`,
      clipboard.width === crop.width && clipboard.height === crop.height,
      JSON.stringify(clipboard),
    );
    await clearToast();
    await page.locator(".imd-lightbox-actions .imd-preview-btn").click();
    await waitToast("Preview opened.");
    let dataTarget = null;
    for (let attempt = 0; attempt < 50 && !dataTarget; attempt++) {
      dataTarget = (await browser.targets()).find((target) => target.url().startsWith("data:image/"));
      if (!dataTarget) await sleep(100);
    }
    const previewPage = dataTarget ? await dataTarget.page() : null;
    const previewDims = previewPage
      ? await previewPage.evaluate(() => {
          const img = document.querySelector("img");
          return { width: img?.naturalWidth, height: img?.naturalHeight };
        })
      : null;
    await sleep(200);
    tabs = await worker.evaluate(async () =>
      (await chrome.tabs.query({ currentWindow: true })).map((tab) => ({
        active: tab.active,
        index: tab.index,
      })),
    );
    const activeTab = tabs.find((tab) => tab.active);
    const dataTab = tabs.find((tab) => !tab.active && tab.index === activeTab.index + 1);
    const lightboxClosed = await page.evaluate(() => !document.querySelector(".imd-lightbox-overlay"));
    check(
      `lightbox crop preview: opens ${crop.width}x${crop.height} data:image tab inactive next to source and closes lightbox`,
      Boolean(previewPage) &&
        previewDims?.width === crop.width &&
        previewDims?.height === crop.height &&
        Boolean(dataTab) &&
        lightboxClosed,
      JSON.stringify({ previewDims, dataTab, lightboxClosed }),
    );
    if (previewPage) await previewPage.close();
    await sleep(150);

    await openLightbox();
    const cropForDownload = await resizeCropToHalf();
    await clearDownloads();
    await page.locator(".imd-lightbox-actions .imd-down-btn").click();
    await waitToast(`Crop saved · ${cropForDownload.width} × ${cropForDownload.height} px`);
    const cropDownload = await waitNewDownload((name) => name === "direct.jpg");
    const cropDims = parseImageDims(cropDownload.buffer);
    check(
      "lightbox crop download: saves cropped region at original crop resolution",
      cropDims?.width === cropForDownload.width && cropDims?.height === cropForDownload.height,
      JSON.stringify({ name: cropDownload.name, cropDims }),
    );
    await clearDownloads();
    await openLightbox();
    await page.locator(".imd-lightbox-actions .imd-crop-btn").click();
    await page.waitForFunction(() => !document.querySelector(".imd-crop-overlay"));
    await page.locator(".imd-lightbox-actions .imd-down-btn").click();
    const fullDownload = await waitNewDownload((name) => name === "direct.png");
    check(
      "lightbox full download: cancelling crop downloads original bytes",
      sha256(fullDownload.buffer) === sha256(directPng),
      fullDownload.name,
    );
    await clearDownloads();

    // 4. Filename fallback when the URL has no basename.
    await hoverMedia("#noname");
    await page.locator(".imd-action-group.imd-show .imd-down-btn").click();
    const fallbackDownload = await waitNewDownload((name) => /^image-\d+\.png$/.test(name));
    check("download filename: no-name URL uses image-<timestamp>.png", /^image-\d+\.png$/.test(fallbackDownload.name), fallbackDownload.name);
    await clearDownloads();

    // 5. Context menu mode, shared actions, link opening, menu closing, live setting transitions.
    await setSettings({ useContextMenu: true });
    await page.waitForFunction(() => document.querySelectorAll(".imd-action-group").length === 0);
    const synthetic = await page.evaluate(() => {
      const img = document.querySelector("#direct");
      const rect = img.getBoundingClientRect();
      const event = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
        button: 2,
      });
      const result = img.dispatchEvent(event);
      return { result, defaultPrevented: event.defaultPrevented, menuOpen: Boolean(document.querySelector(".imd-context-menu")) };
    });
    check(
      "context menu: suppresses native menu and opens custom menu on tracked image",
      synthetic.result === false && synthetic.defaultPrevented === true && synthetic.menuOpen,
      JSON.stringify(synthetic),
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".imd-context-menu"));
    const clickCenter = await elementCenter("#direct");
    await page.mouse.click(clickCenter.x, clickCenter.y, { button: "right" });
    await page.waitForSelector(".imd-context-menu.imd-context-menu-open");
    const menuButtons = await page.evaluate(() =>
      [...document.querySelectorAll(".imd-context-menu button")].map((button) => ({
        className: button.className,
        hidden: button.hidden,
        title: button.title,
      })),
    );
    const visibleMenuClasses = menuButtons.filter((button) => !button.hidden).map((button) => button.className);
    check(
      "context menu: exposes the same image actions as hover controls",
      ["imd-copy-btn", "imd-down-btn", "imd-preview-btn", "imd-lightbox-btn"].every((cls) =>
        visibleMenuClasses.some((value) => value.includes(cls)),
      ),
      JSON.stringify(menuButtons),
    );
    await clearToast();
    await page.locator(".imd-context-menu .imd-copy-btn").click();
    await waitToast("Copied to clipboard (png)");
    clipboard = await waitClipboard(1000, 500);
    check(
      "context menu copy: copies highest-resolution image and closes menu",
      clipboard.width === 1000 && clipboard.height === 500 && !(await page.$(".imd-context-menu")),
      JSON.stringify(clipboard),
    );
    for (const [label, close] of [
      ["Escape", () => page.keyboard.press("Escape")],
      ["outside click", () => page.mouse.click(4, 4)],
      ["resize", () => page.evaluate(() => window.dispatchEvent(new Event("resize")))],
      ["blur", () => page.evaluate(() => window.dispatchEvent(new Event("blur")))],
      ["scroll", () => page.evaluate(() => window.dispatchEvent(new Event("scroll")))],
    ]) {
      await page.mouse.click(clickCenter.x, clickCenter.y, { button: "right" });
      await page.waitForSelector(".imd-context-menu.imd-context-menu-open");
      await close();
      const closed = await page.waitForFunction(() => !document.querySelector(".imd-context-menu"), { timeout: 3000 }).then(() => true).catch(() => false);
      check(`context menu: closes on ${label}`, closed);
    }
    await setSettings({ showPreviewButton: false });
    await sleep(100);
    await page.mouse.click(clickCenter.x, clickCenter.y, { button: "right" });
    await page.waitForSelector(".imd-context-menu.imd-context-menu-open");
    const menuPreviewHidden = await page.$eval(".imd-context-menu .imd-preview-btn", (button) => button.hidden);
    await page.keyboard.press("Escape");
    check("settings transition: context menu preview button hides live", menuPreviewHidden === true);
    await setSettings({ showPreviewButton: true });
    await sleep(100);
    await page.mouse.click(clickCenter.x, clickCenter.y, { button: "right" });
    await page.waitForSelector(".imd-context-menu.imd-context-menu-open");
    check("settings transition: context menu preview button restores live", (await page.$eval(".imd-context-menu .imd-preview-btn", (button) => button.hidden)) === false);
    await page.keyboard.press("Escape");
    const linkCenter = await elementCenter("#linked-img");
    await page.mouse.click(linkCenter.x, linkCenter.y, { button: "right" });
    await page.waitForSelector(".imd-context-menu .imd-open-link-btn");
    await page.locator(".imd-context-menu .imd-open-link-btn").click();
    let linkPage = null;
    for (let attempt = 0; attempt < 50 && !linkPage; attempt++) {
      linkPage = (await browser.pages()).find((candidate) => candidate.url() === origin + "/link-target");
      if (!linkPage) await sleep(100);
    }
    const sourceStillActive = await page.evaluate(() => document.visibilityState === "visible");
    check("context menu Open Link: opens wrapping link in a background tab", Boolean(linkPage) && sourceStillActive, linkPage?.url());
    if (linkPage) await linkPage.close();

    await setSettings({ useContextMenu: false });
    await page.waitForSelector(".imd-action-group");
    await sleep(150);
    await hoverMedia("#direct");
    await setSettings({ showPreviewButton: false });
    await hoverMedia("#direct");
    const hoverPreviewHidden = await page.$eval(".imd-action-group.imd-show .imd-preview-btn", (button) => button.hidden);
    await setSettings({ showPreviewButton: true });
    await sleep(100);
    const hoverPreviewShown = await page.$eval(".imd-action-group.imd-show .imd-preview-btn", (button) => button.hidden === false);
    check("settings transition: hover preview button hides and restores live", hoverPreviewHidden === true && hoverPreviewShown);
    await setSettings({ buttonPosition: "bottom-left" });
    await sleep(100);
    await hoverMedia("#direct");
    const positionMetrics = await page.evaluate(() => {
      const group = document.querySelector(".imd-action-group.imd-show")?.getBoundingClientRect();
      const image = document.querySelector("#direct")?.getBoundingClientRect();
      if (!group || !image) return null;
      return { leftGap: group.left - image.left, bottomGap: image.bottom - group.bottom };
    });
    check(
      "settings transition: button position moves hover controls",
      positionMetrics && Math.abs(positionMetrics.leftGap - 10) <= 3 && Math.abs(positionMetrics.bottomGap - 10) <= 3,
      JSON.stringify(positionMetrics),
    );
    await setSettings({ buttonPosition: "top-right" });
    await setSettings({ showVideoControls: false });
    await page.waitForFunction(() => [...document.querySelectorAll("video")].every((video) => video.controls === false));
    await setSettings({ showVideoControls: true });
    await page.waitForFunction(() => [...document.querySelectorAll("video")].every((video) => video.controls === true));
    check("settings transition: native video controls toggle live", true);
    await setSettings({ blacklistedDomains: ["localhost"] });
    await page.waitForFunction(() => !document.querySelector("[data-imd-processed]"));
    const blacklistedClean = await page.evaluate(() => document.querySelectorAll(".imd-action-group").length === 0);
    await setSettings({ blacklistedDomains: [] });
    await page.waitForFunction(() => document.querySelectorAll("[data-imd-processed]").length === 14);
    check("settings transition: blacklist removes and restores page controls", blacklistedClean);

}
