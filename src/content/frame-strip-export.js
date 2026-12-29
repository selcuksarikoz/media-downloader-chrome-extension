import { getFrameCaptureFormat } from "./utils.js";

const MAX_FRAME_WIDTH = 960;
const MAX_FRAME_HEIGHT = 720;
const PADDING = 26;
const GAP = 18;
const INSET = 12;
const LABEL_HEIGHT = 38;
const CARD_RADIUS = 18;
const FRAME_RADIUS = 12;

export function formatFrameTime(seconds) {
  const ms = Math.round(Math.max(0, seconds) * 1000);
  const whole = Math.floor(ms / 1000);
  const hours = Math.floor(whole / 3600);
  const minutes = String(Math.floor(whole / 60) % 60).padStart(2, "0");
  const remainder = String(whole % 60).padStart(2, "0");
  const fraction = String(ms % 1000).padStart(3, "0");
  return `${hours ? `${hours}:` : ""}${minutes}:${remainder}.${fraction}`;
}

function drawFrame(context, bitmap, time, { x, y, width, height }) {
  const cardWidth = width + INSET * 2;
  const cardHeight = height + INSET * 2 + LABEL_HEIGHT;
  context.beginPath();
  context.roundRect(x, y, cardWidth, cardHeight, CARD_RADIUS);
  context.fillStyle = "#242c38";
  context.fill();
  context.strokeStyle = "#364151";
  context.stroke();

  const scale = Math.min(1, width / bitmap.width, height / bitmap.height);
  const imageWidth = bitmap.width * scale;
  const imageHeight = bitmap.height * scale;
  const imageX = x + INSET + (width - imageWidth) / 2;
  const imageY = y + INSET + (height - imageHeight) / 2;
  context.save();
  context.beginPath();
  context.roundRect(imageX, imageY, imageWidth, imageHeight, FRAME_RADIUS);
  context.clip();
  context.drawImage(bitmap, imageX, imageY, imageWidth, imageHeight);
  context.restore();

  context.fillStyle = "#dbe4f3";
  context.fillText(formatFrameTime(time), x + INSET, y + INSET + height + 24);
}

async function buildStripCanvas(frames) {
  const canvas = document.createElement("canvas");
  const firstBitmap = await createImageBitmap(frames[0].blob);
  try {
    const scale = Math.min(
      1,
      MAX_FRAME_WIDTH / firstBitmap.width,
      MAX_FRAME_HEIGHT / firstBitmap.height,
    );
    const width = Math.max(232, Math.round(firstBitmap.width * scale));
    const height = Math.max(140, Math.round(firstBitmap.height * scale));
    const columns = Math.min(3, frames.length);
    const rows = Math.ceil(frames.length / columns);
    const columnStep = width + INSET * 2 + GAP;
    const rowStep = height + INSET * 2 + LABEL_HEIGHT + GAP;
    canvas.width = PADDING * 2 + columns * columnStep - GAP;
    canvas.height = PADDING * 2 + rows * rowStep - GAP;

    const context = canvas.getContext("2d");
    if (!context) throw new Error("Frame strip canvas is unavailable.");
    context.imageSmoothingQuality = "high";
    context.fillStyle = "#141a23";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.font = "500 18px ui-monospace, monospace";
    context.textBaseline = "middle";

    for (const [index, frame] of frames.entries()) {
      const row = Math.floor(index / columns);
      const framesInRow = Math.min(columns, frames.length - row * columns);
      const x =
        PADDING + ((columns - framesInRow) * columnStep) / 2 + (index % columns) * columnStep;
      const y = PADDING + row * rowStep;
      const bitmap = index === 0 ? firstBitmap : await createImageBitmap(frame.blob);
      try {
        drawFrame(context, bitmap, frame.time, { x, y, width, height });
      } finally {
        if (index !== 0) bitmap.close();
      }
    }
  } finally {
    firstBitmap.close();
  }
  return canvas;
}

export async function renderFrameStrip(frames, format = getFrameCaptureFormat()) {
  if (!frames.length) throw new Error("Add a frame before saving the strip.");
  const canvas = await buildStripCanvas(frames);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob?.type !== format.mimeType) reject(new Error("Frame strip could not be encoded."));
        else resolve({ blob, filename: `frame-strip-${Date.now()}.${format.extension}` });
      },
      format.mimeType,
      format.quality,
    );
  });
}
