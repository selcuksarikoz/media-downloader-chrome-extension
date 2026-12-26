import http from "node:http";
import zlib from "node:zlib";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "/Users/ss/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error("Chrome executable not found. Set CHROME_PATH to a Chromium/Chrome binary.");
}

function hasCommand(name) {
  return spawnSync("which", [name], { stdio: "ignore" }).status === 0;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (const byte of buf) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function makePng(width, height, pixel) {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      const offset = y * stride + 1 + x * 3;
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

export function parseImageDims(buffer) {
  if (buffer[0] === 0x89 && buffer[1] === 0x50) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = buffer[offset + 1];
      offset += 2;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { height: buffer.readUInt16BE(offset + 3), width: buffer.readUInt16BE(offset + 5) };
      }
      offset += buffer.readUInt16BE(offset);
    }
  }
  if (buffer.toString("ascii", 0, 4) === "GIF8") {
    return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
  }
  return null;
}

export async function createFixtures(dir) {
  const solid = (r, g, b) => () => [r, g, b];
  const files = {
    "direct.png": makePng(1000, 500, (x) => (x < 500 ? [220, 50, 50] : [50, 100, 220])),
    "small.png": makePng(400, 225, solid(30, 180, 90)),
    "large.png": makePng(1600, 900, (x, y) => (y < 450 ? [200, 60, 120] : [40, 170, 160])),
    "data.png": makePng(820, 410, solid(40, 160, 80)),
    "blob.png": makePng(760, 380, solid(130, 60, 180)),
    "cross.png": makePng(680, 340, solid(230, 120, 30)),
    "lazy.png": makePng(1400, 700, solid(20, 140, 180)),
    "noname.png": makePng(500, 250, solid(90, 90, 90)),
    "photo.svg":
      '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400" viewBox="0 0 800 400"><rect width="800" height="400" fill="#16a34a"/><circle cx="400" cy="200" r="120" fill="#fde047"/></svg>',
  };
  for (const [name, data] of Object.entries(files)) {
    await writeFile(join(dir, name), data);
  }
  if (hasCommand("ffmpeg")) {
    const run = (args) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...args]);
    run(["-i", join(dir, "small.png"), "-c:v", "mjpeg", "-q:v", "3", join(dir, "photo.jpg")]);
    run(["-i", join(dir, "small.png"), join(dir, "anim.gif")]);
  }
  if (!hasCommand("ffmpeg")) throw new Error("ffmpeg is required for browser fixtures.");
  if (!hasCommand("cwebp"))
    execFileSync("ffmpeg", [
      "-y",
      "-loglevel",
      "error",
      "-i",
      join(dir, "small.png"),
      join(dir, "photo.webp"),
    ]);
  if (hasCommand("cwebp")) {
    execFileSync("cwebp", ["-quiet", join(dir, "small.png"), "-o", join(dir, "photo.webp")]);
  }
  if (hasCommand("ffmpeg")) {
    execFileSync("ffmpeg", [
      "-y",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=640x360:rate=30",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000",
      "-t",
      "6",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      "-g",
      "30",
      "-c:a",
      "aac",
      "-b:a",
      "96k",
      "-movflags",
      "+faststart",
      join(dir, "sample.mp4"),
    ]);
  }
  execFileSync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-i",
    join(dir, "sample.mp4"),
    "-an",
    "-c:v",
    "copy",
    "-movflags",
    "frag_keyframe+empty_moov+default_base_moof",
    join(dir, "stream.mp4"),
  ]);
}

export function buildHtml(crossOrigin, dataUrl) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    body{margin:0;font-family:system-ui,sans-serif;background:#eef2f7}
    .wrap{padding:20px;display:grid;grid-template-columns:repeat(4,1fr);gap:14px}
    .card{background:#fff;border-radius:12px;padding:10px;min-width:0}
    h2{font-size:12px;margin:0 0 8px;color:#475569}
    .card > img,.card a img,.card video{display:block;width:240px;height:160px;object-fit:cover;background:#0f172a}
    .video-card{grid-column:span 2}
    .video-card video{width:100%;height:220px;object-fit:contain}
  </style></head><body><div class="wrap">
    <div class="card"><h2>direct</h2><img id="direct" src="/fixtures/direct.png" alt="direct"></div>
    <div class="card"><h2>srcset</h2><img id="srcset" src="/fixtures/small.png" srcset="/fixtures/small.png 400w, /fixtures/large.png 1600w" sizes="240px" alt="srcset"></div>
    <div class="card"><h2>webp</h2><img id="webp" src="/fixtures/photo.webp" alt="webp"></div>
    <div class="card"><h2>jpeg</h2><img id="jpeg" src="/fixtures/photo.jpg" alt="jpeg"></div>
    <div class="card"><h2>gif</h2><img id="gif" src="/fixtures/anim.gif" alt="gif"></div>
    <div class="card"><h2>svg</h2><img id="svg" src="/fixtures/photo.svg" alt="svg"></div>
    <div class="card"><h2>data</h2><img id="data" alt="data"></div>
    <div class="card"><h2>blob-revoked</h2><img id="blob" alt="blob"></div>
    <div class="card"><h2>cross-origin</h2><img id="cross" alt="cross"></div>
    <div class="card"><h2>lazy-data-original</h2><img id="lazy" src="/fixtures/small.png" data-original="/fixtures/lazy.png" alt="lazy"></div>
    <div class="card"><h2>no-name-url</h2><img id="noname" src="/media/" alt="noname"></div>
    <div class="card"><h2>linked image</h2><a id="linked" href="/link-target"><img id="linked-img" src="/fixtures/small.png?linked=1" alt="linked"></a></div>
    <div class="card video-card"><h2>direct video</h2><video id="direct-video" src="/sample.mp4" controls muted playsinline preload="auto"></video></div>
    <div class="card video-card"><h2>blob video</h2><video id="blob-video" controls muted playsinline preload="auto"></video></div>
  </div>
  <script>
    (async () => {
      document.querySelector('#data').src = ${JSON.stringify(dataUrl)};
      const blobResponse = await fetch('/fixtures/blob.png');
      const blob = await blobResponse.blob();
      const blobImage = document.querySelector('#blob');
      const blobUrl = URL.createObjectURL(blob);
      blobImage.addEventListener('load', () => URL.revokeObjectURL(blobUrl), { once: true });
      blobImage.src = blobUrl;
      const crossImage = document.querySelector('#cross');
      crossImage.src = ${JSON.stringify(crossOrigin + "/cross.png")};
      const videoResponse = await fetch('/sample.mp4');
      const videoBlob = await videoResponse.blob();
      const blobVideo = document.querySelector('#blob-video');
      if (videoBlob.size) blobVideo.src = URL.createObjectURL(videoBlob);
    })();
  </script></body></html>`;
}

export async function startServer(host, routes) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    try {
      const route = routes[url.pathname];
      if (!route) {
        res.writeHead(404);
        res.end();
        return;
      }
      if (route.file) {
        const buffer = await readFile(route.file);
        const range = req.headers.range;
        if (route.video && range) {
          const match = /bytes=(\d+)-(\d*)/.exec(range);
          const start = Number(match[1]);
          const end = match[2] ? Math.min(Number(match[2]), buffer.length - 1) : buffer.length - 1;
          res.writeHead(206, {
            "content-type": route.type,
            "content-range": `bytes ${start}-${end}/${buffer.length}`,
            "accept-ranges": "bytes",
            "content-length": end - start + 1,
          });
          res.end(buffer.subarray(start, end + 1));
          return;
        }
        res.writeHead(200, {
          "content-type": route.type,
          "accept-ranges": "bytes",
          ...(route.video ? { "content-length": buffer.length } : {}),
        });
        res.end(buffer);
        return;
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(route.html);
    } catch (error) {
      res.writeHead(500);
      res.end(String(error));
    }
  });
  await new Promise((resolveListen) => server.listen(0, host, resolveListen));
  return { server, port: server.address().port };
}
