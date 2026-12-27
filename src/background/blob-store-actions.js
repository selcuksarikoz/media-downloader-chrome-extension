/** Serialized persisted-job transitions; storage and download ownership stay in the worker. */
export async function handleBlobStoreAction(message, tabId, store) {
  const { getJobMeta, putJobMeta, appendChunk, downloadJob, cancelJob, deleteJob } = store;
  const { jobId } = message;
  if (message.action === "job-start") {
    const meta = (await getJobMeta(jobId)) || {};
    await putJobMeta({
      jobId,
      filename: message.filename || meta.filename || "",
      folder: message.folder || meta.folder || "",
      saveAs: message.saveAs === true || meta.saveAs === true,
      tabId: Number.isInteger(tabId) ? tabId : meta.tabId,
      status: "recording",
      seq: meta.seq || 0,
      finalBlob: meta.finalBlob || null,
    });
  } else if (message.action === "chunk") {
    await appendChunk(jobId, message.blob);
  } else if (message.action === "finalize") {
    const meta = await getJobMeta(jobId);
    // job-start always precedes finalize on the same port. Missing/canceled
    // metadata means cancellation won the race, so a late final blob must be
    // discarded instead of opening a save dialog.
    if (!meta || meta.status !== "recording") return;
    await putJobMeta({
      jobId,
      filename: message.filename || meta.filename || "",
      folder: message.folder || meta.folder || "",
      saveAs: message.saveAs === true || meta.saveAs === true,
      tabId: Number.isInteger(tabId) ? tabId : meta.tabId,
      status: "done",
      seq: meta.seq || 0,
      finalBlob: message.blob,
    });
    await downloadJob(jobId);
  } else if (message.action === "release") {
    // Mux downloads bypass persisted finalization. Retain cancellation markers
    // so late recorder chunks still cannot resurrect a canceled job.
    const meta = await getJobMeta(jobId);
    if (meta && meta.status !== "canceled") await deleteJob(jobId);
  } else if (message.action === "cancel") {
    await cancelJob(jobId);
  }
  // "claim" changes no storage: receiving it registers the job on the sending
  // port, so that port's disconnect recovers the job if its tab goes away.
}
