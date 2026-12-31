// Service-worker client messages preserve Blob bytes without the JSON message
// size limit of chrome.runtime.sendMessage.
export async function saveJobBlob(blob, filename, documentUrl) {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const document = windows.find((client) => client.url === documentUrl);
  if (!document) throw new Error("The video save document is unavailable.");
  const { port1, port2 } = new MessageChannel();
  let timer;
  try {
    await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Video save timed out.")), 15000);
      port1.onmessage = ({ data }) => {
        if (data?.ok) resolve();
        else reject(new Error(data?.error || "Video save failed."));
      };
      document.postMessage({ action: "saveJobBlob", blob, filename }, [port2]);
    });
  } finally {
    clearTimeout(timer);
    port1.close();
  }
}
