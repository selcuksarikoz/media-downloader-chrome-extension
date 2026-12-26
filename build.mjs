import { readFile, unlink, writeFile } from "node:fs/promises";
import { transform } from "esbuild";
import { build } from "vite";
import { createEntryConfig, ENTRIES } from "./vite.config.ts";

const STATIC_SCRIPTS_TO_MINIFY = [
  "dist/ffmpeg/ffmpeg-mux-worker.js",
  "dist/ffmpeg/ffmpeg-host.js",
  "dist/ffmpeg/ffmpeg-offscreen.js",
  "dist/ffmpeg/anchor-download.js",
];

const HTML_FILES_TO_MINIFY = [
  "dist/popup.html",
  "dist/options.html",
  "dist/ffmpeg/ffmpeg-host.html",
  "dist/ffmpeg/ffmpeg-offscreen.html",
];

function minifyHtml(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/>\s+</g, "><")
    .replace(/\s{2,}/g, " ")
    .trim();
}

for (const [index, [name, input]] of ENTRIES.entries()) {
  process.stdout.write(`Building ${name}...\n`);
  await build(createEntryConfig(name, input, index === 0));
}

// options.html shares the main stylesheet with the popup/content styles. The
// separate per-entry build emits a duplicate; point the page at styles.css.
const optionsHtml = "dist/options.html";
const html = await readFile(optionsHtml, "utf8");
await writeFile(optionsHtml, html.replaceAll("/options.css", "/styles.css"));
await unlink("dist/options.css");

// Minify static FFmpeg helper scripts and HTML pages copied outside Vite's graph.
await Promise.all([
  ...STATIC_SCRIPTS_TO_MINIFY.map(async (file) => {
    const source = await readFile(file, "utf8");
    const result = await transform(source, {
      loader: "js",
      minify: true,
      legalComments: "none",
      drop: ["debugger"],
    });
    await writeFile(file, result.code);
  }),
  ...HTML_FILES_TO_MINIFY.map(async (file) => {
    const source = await readFile(file, "utf8");
    await writeFile(file, minifyHtml(source));
  }),
]);

process.stdout.write("Build complete.\n");
