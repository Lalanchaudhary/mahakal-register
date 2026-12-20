import { createPdfBlob, filenameForReport, type ExportReport } from "./report-exports";

type SavedInvoice = Pick<ExportReport, "title" | "clientName" | "reportDate" | "rows"> & { _id: string; __v: number };

// This path never posts an invoice or movement, including after a browser reload.
export async function downloadInvoicePdf(id: string) {
  const response = await fetch("/api/reports/" + id, { cache: "no-store" });
  const result = await response.json() as { success: boolean; data?: SavedInvoice; message?: string };
  if (!response.ok || !result.success || !result.data) throw new Error(result.message || "Could not load saved invoice");
  const report = result.data;
  let brand: { businessName: string; address: string; contactDetails: string; logoDataUrl: string } | undefined;
  try {
    const settingsResponse = await fetch("/api/business-settings", { cache: "no-store" });
    const settingsResult = await settingsResponse.json() as { success: boolean; data?: { businessName: string; address: string; contactDetails: string; logoDataUrl: string } };
    if (settingsResult.success) brand = settingsResult.data;
  } catch { /* Use the standard invoice branding if settings are temporarily unavailable. */ }
  const exportReport: ExportReport = {
    title: report.title,
    clientName: report.clientName,
    reportDate: report.reportDate,
    reportNumber: report._id,
    businessName: brand?.businessName,
    businessAddress: brand?.address,
    businessContact: brand?.contactDetails,
    logoDataUrl: brand?.logoDataUrl,
    rows: report.rows,
  };
  const pdf = await createPdfBlob(exportReport);
  const fileName = filenameForReport(exportReport, "pdf");
  const pdfDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not prepare the invoice PDF for saving."));
    reader.readAsDataURL(pdf);
  });
  const pdfResponse = await fetch(`/api/reports/${report._id}/pdf`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pdfDataUrl, fileName, version: report.__v }),
  });
  const pdfResult = await pdfResponse.json() as { success: boolean; message?: string };
  if (!pdfResponse.ok || !pdfResult.success) throw new Error(pdfResult.message || "Invoice was saved, but its PDF could not be saved.");

  const downloadUrl = URL.createObjectURL(pdf);
  const link = document.createElement("a");
  link.href = downloadUrl;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(downloadUrl);
}
