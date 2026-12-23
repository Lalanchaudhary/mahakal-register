import { renderReportCanvas, encodeReportImage, filenameForReport, type ExportReport } from "./report-exports";

type SavedInvoice = Pick<ExportReport, "title" | "clientName" | "reportDate" | "rows"> & { _id: string; __v: number };

// This path never posts an invoice or movement, including after a browser reload.
async function saveInvoiceImage(id: string) {
  const response = await fetch("/api/reports/" + id, { cache: "no-store" });
  const result = await response.json() as { success: boolean; data?: SavedInvoice; message?: string };
  if (!response.ok || !result.success || !result.data) throw new Error(result.message || "Could not load saved invoice");
  const report = result.data;
  const canvas = renderReportCanvas(report);
  const jpg = await encodeReportImage(canvas, "image/jpeg");
  const fileName = filenameForReport(report, "jpg");
  const pdfDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not prepare the invoice JPG for saving."));
    reader.readAsDataURL(jpg);
  });
  const pdfResponse = await fetch(`/api/reports/${report._id}/pdf`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pdfDataUrl, fileName, version: report.__v }),
  });
  const pdfResult = await pdfResponse.json() as { success: boolean; message?: string };
  if (!pdfResponse.ok || !pdfResult.success) throw new Error(pdfResult.message || "Invoice was saved, but its JPG could not be saved.");

  return { canvas, jpg, fileName };
}

export async function downloadInvoiceJpg(id: string) {
  const { jpg, fileName } = await saveInvoiceImage(id);
  const downloadUrl = URL.createObjectURL(jpg);
  const link = document.createElement("a");
  link.href = downloadUrl;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(downloadUrl);
}

// Start the clipboard write during the click, even when saving takes several seconds.
export async function copyInvoiceImage(invoiceId: Promise<string>) {
  const image = invoiceId.then(saveInvoiceImage).then(({ canvas }) => encodeReportImage(canvas, "image/png"));
  const write = async () => {
    if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
      throw new Error("Invoice saved. Open this page over HTTPS in a browser that supports image copying.");
    }
    await navigator.clipboard.write([new ClipboardItem({ "image/png": image })]);
  };
  // A permission rejection can arrive before the invoice is saved. Keep the save lock until both finish.
  const [saved, copied] = await Promise.allSettled([image, write()]);
  if (saved.status === "rejected") throw saved.reason;
  if (copied.status === "rejected") {
    if (copied.reason instanceof Error && copied.reason.message.startsWith("Invoice saved.")) throw copied.reason;
    throw new Error("Invoice saved. Allow clipboard access, then click Retry Copy.");
  }
}
