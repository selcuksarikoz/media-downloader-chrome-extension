import { readFile } from "node:fs/promises";
import { join } from "node:path";

export async function runCaptionedPipChecks({ browser, fixtureDir, check, setSettings }) {
  const page = await browser.newPage();
  const stream = await readFile(join(fixtureDir, "stream.mp4"));
  const origin = "https://www.netflix.com";
  const standardPlayerUrl = `${origin}/html-track`;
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
      if (request.url() === `${origin}/stream.mp4`) {
        return request.respond({ contentType: "video/mp4", body: stream });
      }
      return request.abort();
    });
    await setSettings({
      autoPictureInPicture: false,
      blacklistedDomains: [],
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

    await setSettings({ autoPictureInPicture: true, blacklistedDomains: ["netflix.com"] });
    await page.waitForFunction(() => !window.fixtureVideo.dataset.imdProcessed);
    await page.evaluate(() => {
      document.querySelector(".player-timedtext").hidden = false;
    });
    const other = await browser.newPage();
    try {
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
      await page.bringToFront();
      await page.waitForFunction(() => window.fixtureVideo.ownerDocument === document);
      check(
        "captioned PiP: returning to the tab keeps playback going",
        await page.evaluate(
          () => !window.fixtureVideo.paused && window.mediaLoads === window.initialMediaLoads,
        ),
      );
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
      const track = window.fixtureVideo.addTextTrack("subtitles", "Test captions", "en");
      track.addCue(new VTTCue(0, 5, "HTML text track"));
      track.mode = "showing";
      window.fixtureVideo.currentTime = 2;
    });
    await page.hover("video");
    await hoverPip.click();
    await page.waitForFunction(
      () =>
        documentPictureInPicture.window?.document.querySelector("video") === window.fixtureVideo &&
        window.fixtureVideo.textTracks[0].activeCues[0]?.text === "HTML text track",
    );
    check("captioned PiP: an active HTML subtitle track follows the video", true);
    await page.evaluate(() => document.querySelector(".watch-video").remove());
    await page.waitForFunction(
      () => !documentPictureInPicture.window && !window.fixtureVideo.isConnected,
    );
    check("captioned PiP: removing the original player closes the window", true);
  } finally {
    await page.close();
  }
}
