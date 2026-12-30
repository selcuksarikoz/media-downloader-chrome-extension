import { readFile } from "node:fs/promises";
import { join } from "node:path";

async function saveAutoPipPlayer(options, style) {
  const toggle = "#autoPictureInPicture";
  await options.waitForSelector(toggle);
  if (!(await options.$eval(toggle, (input) => input.checked))) await options.click(toggle);
  await options.select("#autoPictureInPictureStyle", style);
  await options.click("#save");
  await options.waitForFunction(
    () => document.querySelector("#status")?.textContent === "Settings saved.",
  );
}

export async function runCaptionedPipChecks({
  browser,
  fixtureDir,
  check,
  setSettings,
  optionsUrl,
}) {
  const page = await browser.newPage();
  const stream = await readFile(join(fixtureDir, "stream.mp4"));
  const origin = "https://www.netflix.com";
  const standardPlayerUrl = "https://example.com/html-track";
  const html = `<!doctype html>
    <style>video { width: 640px; height: 360px }</style>
    <div class="watch-video">
      <video muted loop></video>
      <div class="player-timedtext"><div class="player-timedtext-text-container">First line</div></div>
    </div>
    <button id="play">Play fixture</button>
    <script>
      window.fixtureVideo = document.querySelector("video");
      window.mediaLoads = 0;
      fixtureVideo.addEventListener("loadstart", () => mediaLoads++);
      const source = new MediaSource();
      fixtureVideo.src = URL.createObjectURL(source);
      source.addEventListener("sourceopen", async () => {
        const buffer = source.addSourceBuffer('video/mp4; codecs="avc1.42C01E"');
        buffer.appendBuffer(await (await fetch("/stream.mp4")).arrayBuffer());
        buffer.addEventListener("updateend", () => source.endOfStream(), { once: true });
      }, { once: true });
      document.querySelector("#play").onclick = () => fixtureVideo.play();
    </script>`;
  try {
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      if (request.url() === `${origin}/watch/fixture` || request.url() === standardPlayerUrl) {
        return request.respond({ contentType: "text/html", body: html });
      }
      if (
        request.url() === `${origin}/stream.mp4` ||
        request.url() === "https://example.com/stream.mp4"
      ) {
        return request.respond({ contentType: "video/mp4", body: stream });
      }
      return request.abort();
    });
    await setSettings({
      autoPictureInPicture: false,
      autoPictureInPictureStyle: "native",
      blacklistedDomains: [],
      pipSubtitleSize: "medium",
      pipSubtitleBackground: "shadow",
      showVideoControls: true,
      useContextMenu: true,
    });
    await page.goto(`${origin}/watch/fixture`);
    await page.bringToFront();
    await page.waitForFunction(
      () =>
        window.fixtureVideo?.readyState >= 2 && window.fixtureVideo.dataset.imdProcessed === "true",
    );
    await page.evaluate(() => {
      window.fixtureVideo.currentTime = 2;
      window.fixtureVideo.playbackRate = 1.25;
      window.initialMediaLoads = window.mediaLoads;
    });
    await page.click("video", { button: "right" });
    await page.locator(".imd-context-menu-open .imd-pip-btn").click();
    await page.waitForFunction(
      () =>
        window.documentPictureInPicture.window?.document.querySelector("#imd-pip-captions")
          ?.textContent === "First line",
    );
    check(
      "captioned PiP: Netflix overlay and original MediaSource video enter together",
      await page.evaluate(
        () =>
          window.fixtureVideo === documentPictureInPicture.window.document.querySelector("video") &&
          window.mediaLoads === window.initialMediaLoads &&
          window.fixtureVideo.paused &&
          window.fixtureVideo.playbackRate === 1.25 &&
          window.fixtureVideo.currentTime === 2,
      ),
    );
    check(
      "Netflix PiP: progress is visible and slider input cannot seek",
      await page.evaluate(() => {
        const pip = documentPictureInPicture.window.document;
        const timeline = pip.querySelector(".pip-timeline");
        const showsPosition = timeline.valueAsNumber === 2;
        timeline.value = "1.5";
        timeline.dispatchEvent(new Event("input"));
        pip.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
        return (
          showsPosition &&
          timeline.disabled &&
          pip.querySelector(".pip-forward").disabled &&
          pip.querySelector(".pip-rewind").disabled &&
          window.fixtureVideo.currentTime === 2
        );
      }),
    );
    await page.evaluate(() => {
      const pip = documentPictureInPicture.window.document;
      pip.querySelector(".pip-mute").click();
      pip.querySelector(".pip-play").click();
    });
    await page.waitForFunction(
      () =>
        !window.fixtureVideo.paused &&
        !window.fixtureVideo.muted &&
        window.fixtureVideo.currentTime >= 2 &&
        documentPictureInPicture.window.document.querySelector(".pip-play").title === "Pause",
    );
    await page.evaluate(() => {
      const pip = documentPictureInPicture.window.document;
      pip.querySelector(".pip-play").click();
      pip.querySelector(".pip-mute").click();
      window.fixtureVideo.currentTime = 2;
      pip.querySelector(".pip-subtitles").click();
    });
    await page.waitForFunction(() =>
      documentPictureInPicture.window.document
        .querySelector(".pip-caption-settings")
        .matches(":popover-open"),
    );
    check(
      "custom PiP: subtitle options fit inside the window and are shown together",
      await page.evaluate(() => {
        const pipWindow = documentPictureInPicture.window;
        const panel = pipWindow.document.querySelector(".pip-caption-settings");
        const rect = panel.getBoundingClientRect();
        return (
          panel.querySelectorAll('input[type="radio"]').length === 6 &&
          panel.querySelectorAll("input:checked").length === 2 &&
          rect.x >= 0 &&
          rect.y >= 0 &&
          rect.right <= pipWindow.innerWidth &&
          rect.bottom <= pipWindow.innerHeight &&
          panel.scrollWidth <= panel.clientWidth &&
          panel.scrollHeight <= panel.clientHeight
        );
      }),
    );
    const defaultFontSize = await page.evaluate(() => {
      const pipWindow = documentPictureInPicture.window;
      const captions = pipWindow.document.querySelector("#imd-pip-captions");
      return parseFloat(pipWindow.getComputedStyle(captions).fontSize);
    });
    await page.evaluate(() => {
      const pip = documentPictureInPicture.window.document;
      pip.querySelector('input[name="pipSubtitleSize"][value="large"]').click();
      pip.querySelector('input[name="pipSubtitleBackground"][value="solid"]').click();
    });
    await page.waitForFunction(
      (originalSize) => {
        const pipWindow = documentPictureInPicture.window;
        const captions = pipWindow.document.querySelector("#imd-pip-captions");
        const fontSize = parseFloat(pipWindow.getComputedStyle(captions).fontSize);
        const background = pipWindow.getComputedStyle(captions.firstElementChild).backgroundColor;
        return (
          window.fixtureVideo.paused &&
          window.fixtureVideo.muted &&
          window.fixtureVideo.currentTime === 2 &&
          fontSize > originalSize &&
          background === "rgb(0, 0, 0)"
        );
      },
      {},
      defaultFontSize,
    );
    check("custom PiP: playback controls and live subtitle preferences", true);
    await page.evaluate(() => {
      document.querySelector(".player-timedtext").innerHTML =
        '<div class="player-timedtext-text-container">Translation<br>Second line</div>';
    });
    await page.waitForFunction(
      () =>
        documentPictureInPicture.window.document.querySelector("#imd-pip-captions").textContent ===
        "Translation\nSecond line",
    );
    await page.evaluate(() => {
      document.querySelector(".player-timedtext").hidden = true;
    });
    await page.waitForFunction(
      () =>
        documentPictureInPicture.window.document.querySelector("#imd-pip-captions").textContent ===
        "",
    );
    check("captioned PiP: replacement, multiline text, and hiding update live", true);
    await setSettings({ useContextMenu: false, showVideoControls: false });
    await page.waitForFunction(() => !window.fixtureVideo.controls);
    await page.evaluate(() => documentPictureInPicture.window.close());
    await page.waitForFunction(() => window.fixtureVideo.parentElement?.matches(".watch-video"));
    await page.waitForSelector(".imd-action-group .imd-pip-btn");
    check(
      "captioned PiP: closing restores the same paused player without reloading",
      await page.evaluate(
        () =>
          window.mediaLoads === window.initialMediaLoads &&
          window.fixtureVideo.paused &&
          window.fixtureVideo.currentTime === 2,
      ),
    );
    check("captioned PiP: controls reflect settings changed while the window was open", true);

    await setSettings({ blacklistedDomains: ["netflix.com"] });
    await page.waitForFunction(() => !window.fixtureVideo.dataset.imdProcessed);
    await page.evaluate(() => {
      document.querySelector(".player-timedtext").hidden = false;
    });
    const other = await browser.newPage();
    try {
      await other.goto(optionsUrl);
      await other.waitForFunction(
        () => document.querySelector("#autoPictureInPictureStyle").disabled,
      );
      await saveAutoPipPlayer(other, "native");
      await other.reload();
      await other.waitForFunction(() => {
        const select = document.querySelector("#autoPictureInPictureStyle");
        return select.value === "native" && !select.disabled;
      });
      await page.bringToFront();
      await page.click("#play");
      await page.waitForFunction(() => window.fixtureVideo.hasAttribute("autopictureinpicture"));
      await other.bringToFront();
      await page.waitForFunction(
        () =>
          document.pictureInPictureElement === window.fixtureVideo &&
          !documentPictureInPicture.window,
      );
      check("automatic PiP: the saved Chrome native option bypasses the custom player", true);
      await page.bringToFront();
      await page.waitForFunction(() => !document.pictureInPictureElement);
      await page.evaluate(() => window.fixtureVideo.pause());
      await other.bringToFront();
      await saveAutoPipPlayer(other, "custom");
      await page.bringToFront();
      await page.click("#play");
      await page.waitForFunction(() => window.fixtureVideo.hasAttribute("autopictureinpicture"));
      await other.bringToFront();
      await page.waitForFunction(
        () =>
          documentPictureInPicture.window?.document.querySelector("#imd-pip-captions")
            ?.textContent === "Translation\nSecond line",
      );
      check("captioned PiP: automatic entry works with Netflix controls blacklisted", true);
      check(
        "captioned PiP: subtitle preferences persist when the window opens again",
        await page.evaluate(() => {
          const { dataset } = documentPictureInPicture.window.document.body;
          return dataset.captionSize === "large" && dataset.captionBackground === "solid";
        }),
      );
      await page.bringToFront();
      await page.waitForFunction(() => window.fixtureVideo.ownerDocument === document);
      check(
        "captioned PiP: returning to the tab keeps playback going",
        await page.evaluate(
          () => !window.fixtureVideo.paused && window.mediaLoads === window.initialMediaLoads,
        ),
      );
      await page.evaluate(() => window.fixtureVideo.pause());
      await page.goto(standardPlayerUrl);
      await page.waitForFunction(() => window.fixtureVideo?.readyState >= 2);
      await page.click("#play");
      await other.bringToFront();
      await page.waitForFunction(() =>
        documentPictureInPicture.window?.document.querySelector(".pip-play"),
      );
      check("automatic PiP: the custom option also opens a video without subtitle tracks", true);
      await page.bringToFront();
      await page.waitForFunction(() => window.fixtureVideo.ownerDocument === document);
    } finally {
      await other.close();
    }

    await setSettings({
      autoPictureInPicture: false,
      blacklistedDomains: [],
      useContextMenu: false,
    });
    await page.goto(standardPlayerUrl);
    await page.bringToFront();
    await page.waitForFunction(
      () =>
        window.fixtureVideo?.readyState >= 2 && window.fixtureVideo.dataset.imdProcessed === "true",
    );
    await page.mouse.move(0, 0);
    await page.hover("video");
    const hoverPip = page.locator(".imd-action-group.imd-show .imd-pip-btn");
    await hoverPip.click();
    await page.waitForFunction(() => document.pictureInPictureElement === window.fixtureVideo);
    await page.evaluate(() => document.exitPictureInPicture());
    await page.waitForFunction(
      () => !document.querySelector(".imd-action-group .imd-pip-btn").hidden,
    );
    check(
      "standard PiP: hover entry and button reset still work for a video without captions",
      true,
    );

    await page.evaluate(() => {
      window.trackActions = [];
      navigator.mediaSession.setActionHandler("nexttrack", ({ action }) =>
        window.trackActions.push(action),
      );
      const track = window.fixtureVideo.addTextTrack("subtitles", "Test captions", "en");
      track.addCue(new VTTCue(0, 5, "<i>HTML text track</i>"));
      track.mode = "showing";
      window.fixtureVideo.currentTime = 2;
    });
    await page.mouse.move(0, 0);
    await page.hover("video");
    await hoverPip.click();
    await page.waitForFunction(() => {
      const doc = documentPictureInPicture.window?.document;
      return (
        doc?.querySelector("video") === window.fixtureVideo &&
        doc.querySelector("#imd-pip-captions i")?.textContent === "HTML text track"
      );
    });
    check("captioned PiP: an active HTML subtitle track follows the video", true);
    await page.waitForFunction(
      () => !documentPictureInPicture.window.document.querySelector(".pip-timeline").disabled,
    );
    await page.evaluate(() => {
      const timeline = documentPictureInPicture.window.document.querySelector(".pip-timeline");
      timeline.value = "1.5";
      timeline.dispatchEvent(new Event("input"));
    });
    await page.waitForFunction(() => Math.abs(window.fixtureVideo.currentTime - 1.5) < 0.05);
    check("standard site custom PiP: slider input still seeks", true);
    check(
      "custom PiP: track actions follow the site's registered handlers",
      await page.evaluate(() => {
        const pip = documentPictureInPicture.window.document;
        const next = pip.querySelector(".pip-next");
        const previous = pip.querySelector(".pip-previous");
        if (next.hidden || !previous.hidden) return false;
        next.click();
        navigator.mediaSession.setActionHandler("previoustrack", ({ action }) =>
          window.trackActions.push(action),
        );
        previous.click();
        navigator.mediaSession.setActionHandler("nexttrack", null);
        return (
          next.hidden &&
          !previous.hidden &&
          window.trackActions.join(",") === "nexttrack,previoustrack"
        );
      }),
    );
    check(
      "custom PiP: visible buttons have equal spacing",
      await page.evaluate(() => {
        const pip = documentPictureInPicture.window.document;
        const buttons = [...pip.querySelectorAll(".pip-controls-row button:not([hidden])")];
        const rects = buttons.map((button) => button.getBoundingClientRect());
        const gap = rects[1].left - rects[0].right;
        return gap > 0 && rects.slice(1).every((rect, i) => rect.left - rects[i].right === gap);
      }),
    );
    check(
      "custom PiP: buttons and arrows seek five seconds within the available range",
      await page.evaluate(() => {
        const video = window.fixtureVideo;
        video.loop = false;
        const pip = documentPictureInPicture.window.document;
        const start = video.seekable.start(0);
        const end = video.seekable.end(video.seekable.length - 1);
        const at = (time) => Math.abs(video.currentTime - time) < 0.05;
        pip.querySelector(".pip-forward").click();
        if (!at(Math.min(6.5, end))) return false;
        pip.querySelector(".pip-rewind").click();
        if (!at(Math.max(start, Math.min(6.5, end) - 5))) return false;
        const originalTime = video.currentTime;
        const arrow = (key) =>
          pip
            .querySelector(".pip-timeline")
            .dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
        if (arrow("ArrowRight") || !at(Math.min(originalTime + 5, end))) return false;
        if (arrow("ArrowLeft") || !at(originalTime)) return false;
        if (arrow("ArrowLeft") || !at(start)) return false;
        return !arrow("ArrowRight") && at(start + 5) && video.paused;
      }),
    );
    await page.evaluate(() => {
      window.fixtureVideo.textTracks[0].mode = "disabled";
    });
    await page.waitForFunction(
      () =>
        documentPictureInPicture.window.document.querySelector("#imd-pip-captions").textContent ===
        "",
    );
    check("captioned PiP: disabling the HTML track clears the caption overlay", true);
    await page.evaluate(() => document.querySelector(".watch-video").remove());
    await page.waitForFunction(
      () => !documentPictureInPicture.window && !window.fixtureVideo.isConnected,
    );
    check("captioned PiP: removing the original player closes the window", true);
  } finally {
    await page.close();
  }
}
