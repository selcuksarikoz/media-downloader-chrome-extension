import createFFmpegCore from "./ffmpeg-core.js";

const CORE_URL = new URL("./ffmpeg-core.js", import.meta.url).href;
const WASM_URL = new URL("./ffmpeg-core.wasm", import.meta.url).href;
let ffmpegCorePromise = null;
let activeLogSink = null;
let activeProgressSink = null;

function getFfmpegCore() {
  if (!ffmpegCorePromise) {
    ffmpegCorePromise = createFFmpegCore({
      print: (line) => activeLogSink?.(line),
      printErr: (line) => activeLogSink?.(line),
      mainScriptUrlOrBlob: `${CORE_URL}#${btoa(
        JSON.stringify({ wasmURL: WASM_URL, workerURL: "" }),
      )}`,
    })
      .then((core) => {
        core.setProgress?.(({ progress, time }) => activeProgressSink?.(progress, time));
        return core;
      })
      .catch((error) => {
        ffmpegCorePromise = null;
        throw error;
      });
  }
  return ffmpegCorePromise;
}

self.onmessage = async (event) => {
  if (event.data?.action === "warmup") {
    try {
      await getFfmpegCore();
      self.postMessage({ action: "warmed", ok: true });
    } catch (error) {
      self.postMessage({
        action: "warmed",
        ok: false,
        error: error?.message || String(error),
      });
    }
    return;
  }
  if (event.data?.action === "release") {
    URL.revokeObjectURL(event.data.url);
    self.close();
    return;
  }
  const { muxId, tracks, startTime, duration } = event.data || {};
  if (!muxId || !tracks?.length) return;
  let ffmpeg;
  const inputNames = [];
  const inputDirectory = "/inputs";
  let outputName = "output.mp4";
  const ffmpegLogs = [];
  let inputSeconds = 0;
  const captureLog = (line) => {
    const text = String(line || "").trim();
    if (!text) return;
    const inputDuration = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
    if (inputDuration) {
      const [, hours, minutes, seconds] = inputDuration.map(Number);
      inputSeconds = Math.max(inputSeconds, hours * 3600 + minutes * 60 + seconds);
    }
    ffmpegLogs.push(text);
    if (ffmpegLogs.length > 30) ffmpegLogs.shift();
  };
  try {
    activeLogSink = captureLog;
    ffmpeg = await getFfmpegCore();

    const mountedBlobs = [];
    for (let i = 0; i < tracks.length; i++) {
      const extension = /webm/i.test(tracks[i].mimeType) ? "webm" : "mp4";
      const name = `input-${i}.${extension}`;
      inputNames.push(`${inputDirectory}/${name}`);
      mountedBlobs.push({ name, data: tracks[i].blob });
    }
    ffmpeg.FS.mkdir(inputDirectory);
    ffmpeg.FS.mount(ffmpeg.FS.filesystems.WORKERFS, { blobs: mountedBlobs }, inputDirectory);

    const videoIndex = tracks.findIndex((track) => /video/i.test(track.mimeType));
    const audioIndex = tracks.findIndex((track) => /audio/i.test(track.mimeType));
    if (videoIndex < 0) throw new Error("No video track was captured.");

    const videoMimeType = tracks[videoIndex].mimeType || "";
    const audioMimeType = audioIndex >= 0 ? tracks[audioIndex].mimeType || "" : videoMimeType;
    const isTrim =
      Number.isFinite(startTime) && startTime >= 0 && Number.isFinite(duration) && duration > 0;
    const plan = isTrim
      ? { container: "mp4", video: "x264", audio: "aac" }
      : await chooseCopyOutput(tracks[videoIndex], videoMimeType, audioMimeType, audioIndex >= 0);
    const useWebm = plan.container === "webm";
    outputName = `output.${plan.container}`;
    const args = [];
    // Input-side seeking lets FFmpeg jump to the nearest keyframe before it
    // starts decoding. Keeping -ss after every -i made a short trim near the
    // end of a long video decode everything from timestamp 0 first. Trims are
    // re-encoded from this nearby seek point so the requested first frame stays
    // exact and independently decodable.
    for (const name of inputNames) {
      if (isTrim && startTime > 0) args.push("-ss", String(startTime));
      args.push("-i", name);
    }
    if (!isTrim && Number.isFinite(startTime) && startTime > 0) {
      args.push("-ss", String(startTime));
    }
    if (Number.isFinite(duration) && duration > 0) {
      args.push("-t", String(duration));
    }
    args.push(
      "-map",
      `${videoIndex}:v:0`,
      "-map",
      audioIndex >= 0 ? `${audioIndex}:a:0` : `${videoIndex}:a:0?`,
    );
    // Full downloads keep the original video bitstream (H.264, HEVC, VP8, VP9
    // or AV1) untouched: stream copy is two orders of magnitude faster than a
    // WASM re-encode and preserves the source quality and size. Only trims are
    // re-encoded, because stream copy cannot start exactly on a non-keyframe.
    if (plan.video === "x264") {
      args.push(
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "21",
        "-pix_fmt",
        "yuv420p",
        "-profile:v",
        "high",
        "-tag:v",
        "avc1",
      );
    } else {
      args.push("-c:v", "copy");
    }
    if (plan.audio === "aac") {
      args.push("-c:a", "aac", "-b:a", "160k");
    } else if (plan.audio === "opus") {
      args.push("-c:a", "libopus", "-b:a", "160k");
    } else {
      args.push("-c:a", "copy");
    }
    args.push("-avoid_negative_ts", "make_zero");
    if (!useWebm) {
      // Finder/Quick Look expects the MP4 index near the beginning of the
      // file. This adds a final container-only pass; media is still copied
      // without re-encoding.
      args.push("-movflags", "+faststart", "-brand", "mp42");
    }
    args.push(outputName);

    const expectedSeconds = isTrim ? duration : 0;
    let lastPercent = -1;
    activeProgressSink = (ratio, time) => {
      const totalSeconds = expectedSeconds || inputSeconds;
      const elapsedSeconds = Number(time) / 1_000_000;
      const fraction =
        totalSeconds > 0 && elapsedSeconds > 0 ? elapsedSeconds / totalSeconds : Number(ratio);
      if (!Number.isFinite(fraction)) return;
      const percent = Math.max(0, Math.min(99, Math.floor(fraction * 100)));
      if (percent <= lastPercent) return;
      lastPercent = percent;
      self.postMessage({ muxId, action: "progress", percent });
    };
    ffmpeg.exec(...args);
    const exitCode = ffmpeg.ret;
    ffmpeg.reset();
    if (exitCode !== 0) {
      const detail = ffmpegLogs.slice(-4).join(" | ");
      throw new Error(`FFmpeg mux failed (${exitCode})${detail ? `: ${detail}` : "."}`);
    }

    const output = ffmpeg.FS.readFile(outputName);
    const blob = new Blob([output], {
      type: useWebm ? "video/webm" : "video/mp4",
    });
    if (!blob.size) throw new Error("FFmpeg produced an empty video.");
    const url = URL.createObjectURL(blob);
    self.postMessage({
      muxId,
      ok: true,
      url,
      extension: useWebm ? "webm" : "mp4",
    });
  } catch (error) {
    self.postMessage({
      muxId,
      ok: false,
      error: error?.message || String(error),
    });
    self.close();
  } finally {
    activeLogSink = null;
    activeProgressSink = null;
    if (ffmpeg) {
      try {
        ffmpeg.FS.unmount(inputDirectory);
        ffmpeg.FS.rmdir(inputDirectory);
      } catch {}
      for (const name of [outputName]) {
        try {
          ffmpeg.FS.unlink(name);
        } catch {}
      }
    }
  }
};

/**
 * Pick a container that can hold the original streams without re-encoding the
 * video. WebM holds VP8/VP9/AV1 with Opus/Vorbis; MP4 holds H.264/HEVC and
 * also VP9/AV1 next to AAC. VP8 has no MP4 mapping, so VP8 next to AAC is the
 * only case that converts (audio only, which is cheap) to Opus for WebM.
 */
async function chooseCopyOutput(videoTrack, videoMimeType, audioMimeType, hasSeparateAudio) {
  const declaresH26x = /avc[13]|h26[45]|hevc|hvc1|hev1/i.test(videoMimeType);
  const videoIsWebCodec =
    !declaresH26x &&
    (/(?:vp0?[89]|av0?1)/i.test(videoMimeType) ||
      /webm/i.test(videoMimeType) ||
      (await blobContainsCodecTag(videoTrack.blob, ["vp08", "vp09", "av01"])));
  const audioIsWebCodec = /webm|opus|vorbis/i.test(audioMimeType);
  if (!videoIsWebCodec) {
    return {
      container: "mp4",
      video: "copy",
      audio: hasSeparateAudio && audioIsWebCodec ? "aac" : "copy",
    };
  }
  const audioFitsWebm = hasSeparateAudio ? audioIsWebCodec : /webm/i.test(videoMimeType);
  if (audioFitsWebm) return { container: "webm", video: "copy", audio: "copy" };
  if (/vp0?8/i.test(videoMimeType)) return { container: "webm", video: "copy", audio: "opus" };
  return { container: "mp4", video: "copy", audio: "copy" };
}

async function blobContainsCodecTag(blob, tags) {
  if (!(blob instanceof Blob) || !blob.size) return false;
  const probeSize = Math.min(blob.size, 4 * 1024 * 1024);
  const bytes = new Uint8Array(await blob.slice(0, probeSize).arrayBuffer());
  for (let offset = 0; offset <= bytes.length - 4; offset += 1) {
    for (const tag of tags) {
      if (
        bytes[offset] === tag.charCodeAt(0) &&
        bytes[offset + 1] === tag.charCodeAt(1) &&
        bytes[offset + 2] === tag.charCodeAt(2) &&
        bytes[offset + 3] === tag.charCodeAt(3)
      ) {
        return true;
      }
    }
  }
  return false;
}
