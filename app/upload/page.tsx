"use client";

import { usePageKeys } from "@/components/WorkspaceKeys";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  LoaderCircle,
  RefreshCw,
  ScanText,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import Sidebar from "@/components/Sidebar";
import { useToast } from "@/components/ToastProvider";
import OcrReviewTable, { type OcrReviewRow } from "@/components/OcrReviewTable";
import TableCalibrationModal from "@/components/TableCalibrationModal";
import {
  DEFAULT_TABLE_COORDINATES,
  isLegacyDefaultTableCoordinates,
  DEFAULT_USERNAME_PATTERN,
  groupDuplicateRows,
  normalizeClientPL,
  normalizeUsername,
  parseClientPL,
  type NormalizedColumnCoordinates,
  type ParsedScreenshotRow,
  type SkippedTableRow,
} from "@/lib/ocr-parser";
import { sumMoney, resolveIDPercentage, type IDPercentageMapping } from "@/lib/financial-calculations";
import { copyInvoiceImage } from "@/lib/invoice-pdf";
import { reviewCalculation } from "@/lib/invoice-settlement";
import { hasSettlementData } from "@/lib/settlement-editor";
import { InvoiceSettlement, useInvoiceSettlement } from "@/components/InvoiceSettlement";
import { dailyHisabHeading } from "@/lib/daily-hisab";
import { extractScreenshotTable, validateTableCoordinates } from "@/lib/table-ocr";

type ImageItem = {
  id: string;
  file: File;
  preview: string;
  sha256: string;
  width: number | null;
  height: number | null;
};

function formatTodayForHeadline() {
  const today = new Date();
  const day = String(today.getDate()).padStart(2, "0");
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const year = today.getFullYear();
  const weekday = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"][today.getDay()];
  return `${day}-${month}-${year} (${weekday})`;
}

function localDate() {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
}

type ExtractionError = { imageName: string; message: string };
type IDListResult = { success: boolean; data?: IDPercentageMapping[]; message?: string };

const ACCEPTED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ACCEPTED_EXTENSIONS = /\.(jpe?g|png|webp)$/i;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_COUNT = 10;
const MAX_TOTAL_IMAGE_BYTES = 40 * 1024 * 1024;

function isSupportedImage(file: File) {
  return (ACCEPTED_TYPES.has(file.type) || ACCEPTED_EXTENSIONS.test(file.name)) && file.size > 0 && file.size <= MAX_IMAGE_BYTES;
}

async function hasSupportedImageSignature(file: File) {
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const jpg = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
  const png =
    header.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => header[index] === byte);
  const webp =
    header.length >= 12 &&
    String.fromCharCode(...header.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...header.slice(8, 12)) === "WEBP";
  return jpg || png || webp;
}

async function computeFileSha256(file: File) {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function readImageDimensions(file: File): Promise<{ width: number; height: number } | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const dims = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return dims;
  } catch {
    return null;
  }
}

async function fileToStorageDataUrl(file: File): Promise<string> {
  if (file.size <= 5_500_000) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
      reader.readAsDataURL(file);
    });
  }
  // Compress >5.5 MB images safely to fit MongoDB document bounds while keeping high detail
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable.");
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.86);
  } finally {
    bitmap.close();
  }
}

export default function ScreenshotUploadPage() {
  const toast = useToast();
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const imagesRef = useRef<ImageItem[]>([]);
  const [images, setImages] = useState<ImageItem[]>([]);
  const [reportName, setReportName] = useState("");
  const settlement = useInvoiceSettlement(reportName);
  const [committedId, setCommittedId] = useState("");
  const savingRef = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [persistingScreenshots, setPersistingScreenshots] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState("Getting ready...");
  const [activeImage, setActiveImage] = useState(0);
  const [extractedRows, setExtractedRows] = useState<OcrReviewRow[]>([]);
  const reportDate = extractedRows.length ? formatTodayForHeadline() : "";
  const [skippedRows, setSkippedRows] = useState<SkippedTableRow[]>([]);
  const [extractionWarnings, setExtractionWarnings] = useState<string[]>([]);
  // Preserve OCR diagnostics in component state for troubleshooting without displaying them in the daily review UI.
  void extractionWarnings;
  const [extractionErrors, setExtractionErrors] = useState<ExtractionError[]>([]);
  const pattern = DEFAULT_USERNAME_PATTERN;
  const [tableCoordinates, setTableCoordinates] = useState<NormalizedColumnCoordinates>(DEFAULT_TABLE_COORDINATES);
  const [calibratingImageId, setCalibratingImageId] = useState<string | null>(null);
  const [previewImageId, setPreviewImageId] = useState<string | null>(null);
  const [manualSourceId, setManualSourceId] = useState("");

  const [notice, setNotice] = useState("");
  const [idMasterPercentages, setIDMasterPercentages] = useState<IDPercentageMapping[]>([]);
  const [masterLookupState, setMasterLookupState] = useState<"loading" | "ready" | "failed">("loading");
  const [masterLookupError, setMasterLookupError] = useState("");

  usePageKeys({
    canLeave: () => {
      if (persistingScreenshots) return false;
      const dirty = images.length || extractedRows.length || reportName || settlement.dirty;
      return !!committedId || !dirty || window.confirm("Leave without saving this invoice?");
    },
  });

  useEffect(() => {
    imagesRef.current = images;
  }, [images]);



  useEffect(() => () => imagesRef.current.forEach((image) => URL.revokeObjectURL(image.preview)), []);

  useEffect(() => {
    let timer = 0;
    try {
      const stored = localStorage.getItem("id-hisab-table-coordinates");
      if (stored) {
        const parsed = JSON.parse(stored) as NormalizedColumnCoordinates;
        if (validateTableCoordinates(parsed)) {
          const coordinates = isLegacyDefaultTableCoordinates(parsed) ? DEFAULT_TABLE_COORDINATES : parsed;
          if (coordinates !== parsed) localStorage.setItem("id-hisab-table-coordinates", JSON.stringify(coordinates));
          timer = window.setTimeout(() => setTableCoordinates(coordinates), 0);
        }
      }
    } catch {
      /* Invalid local layout settings fall back to built-in normalized layout. */
    }
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void fetch("/api/ids", { cache: "no-store", credentials: "same-origin", headers: { Accept: "application/json" } })
        .then(async (response) => {
          const result = (await response.json()) as IDListResult;
          if (!response.ok || !result.success || !Array.isArray(result.data)) {
            throw new Error(result.message || "Could not load ID Master percentages.");
          }
          if (active) {
            setIDMasterPercentages(result.data);
            setMasterLookupState("ready");
          }
        })
        .catch((error: unknown) => {
          if (active) {
            setMasterLookupError(error instanceof Error ? error.message : "ID Master lookup failed.");
            setMasterLookupState("failed");
          }
        });

    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);

  function effectiveRowPercentage(row: OcrReviewRow) {
    if (row.manualPercentage !== undefined) {
      if (!row.manualPercentage.trim()) return { percentage: null, source: null };
      const manualNum = Number(row.manualPercentage);
      if (Number.isFinite(manualNum) && manualNum >= 0 && manualNum <= 100) {
        return { percentage: row.manualPercentage.trim(), source: "Manual" as const };
      }
      return { percentage: null, source: null };
    }
    const resolved = resolveIDPercentage(row.username, idMasterPercentages, pattern);
    if (resolved.percentage !== null) return { percentage: resolved.percentage, source: resolved.source };
    return { percentage: null, source: null };
  }

  const exactDuplicateCount = useMemo(
    () => extractedRows.filter((row) => row.duplicateKind === "same-row").length,
    [extractedRows],
  );
  const duplicateRows = useMemo(() => extractedRows.filter((row) => row.duplicateCount > 1).length, [extractedRows]);
  const enteredRows = extractedRows.filter(hasSettlementData);
  const reviewed = enteredRows.map(row => {
    const percentage = effectiveRowPercentage(row).percentage;
    return reviewCalculation(row.username, row.rawAmount, percentage, row.manualCommissionPercent);
  });
  const reviewCount = reviewed.filter(row => !row).length;
  const settlementTotal = sumMoney(reviewed.map(row => row?.settlementAmount ?? "0"));
  const canContinue = enteredRows.length > 0 && !duplicateRows && !reviewCount &&
    masterLookupState !== "loading" && !persistingScreenshots && !busy;

  const previewImage = images.find((image) => image.id === previewImageId) ?? null;
  const calibratingImage = images.find((image) => image.id === calibratingImageId) ?? null;

  const pendingFiles = useRef<File[]>([]);
  const processingFiles = useRef(false);

  async function addFiles(fileList: FileList | File[]) {
    if (committedId || persistingScreenshots) return;
    if (busy && !processingFiles.current) {
      setNotice("Please wait for the current extraction to finish before adding images.");
      return;
    }
    pendingFiles.current.push(...Array.from(fileList));
    if (processingFiles.current) return;
    processingFiles.current = true;
    setBusy(true);
    try {
      while (pendingFiles.current.length) {
        setProgress(0);
        setProgressLabel("Checking screenshots...");
        await processFiles(pendingFiles.current.splice(0));
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not process screenshots.");
    } finally {
      processingFiles.current = false;
      setBusy(false);
    }
  }

  async function processFiles(incoming: File[]) {
    const availableSlots = Math.max(0, MAX_IMAGE_COUNT - imagesRef.current.length);
    const candidates = incoming.slice(0, availableSlots);
    const accepted: Array<{ file: File; sha256: string; width: number | null; height: number | null }> = [];
    const rejected: string[] = [];
    const existingHashes = new Set(imagesRef.current.map((img) => img.sha256));

    if (incoming.length > candidates.length) {
      rejected.push(`Only ${MAX_IMAGE_COUNT} screenshots can be processed at once`);
    }

    for (const file of candidates) {
      if (!isSupportedImage(file)) {
        rejected.push(`${file.name}: choose a non-empty JPG, JPEG, PNG or WEBP image no larger than 10 MB`);
        continue;
      }
      let signatureValid = false;
      try {
        signatureValid = await hasSupportedImageSignature(file);
      } catch {
        rejected.push(`${file.name}: could not inspect image content`);
        continue;
      }
      if (!signatureValid) {
        rejected.push(`${file.name}: file content does not match a supported image`);
        continue;
      }
      const sha256 = await computeFileSha256(file);
      if (existingHashes.has(sha256) || accepted.some((item) => item.sha256 === sha256)) {
        rejected.push(`${file.name}: duplicate screenshot file skipped`);
        continue;
      }
      const dims = await readImageDimensions(file);
      accepted.push({ file, sha256, width: dims?.width ?? null, height: dims?.height ?? null });
    }

    const currentBytes = imagesRef.current.reduce((total, image) => total + image.file.size, 0);
    const withinTotal: typeof accepted = [];
    let totalBytes = currentBytes;
    for (const item of accepted) {
      if (totalBytes + item.file.size > MAX_TOTAL_IMAGE_BYTES) {
        rejected.push(`${item.file.name}: total upload size cannot exceed 40 MB`);
      } else {
        withinTotal.push(item);
        totalBytes += item.file.size;
      }
    }
    setNotice(rejected.length ? rejected.join(". ") : "");
    if (!withinTotal.length) return;

    const additions: ImageItem[] = withinTotal.map((item) => ({
      id: crypto.randomUUID(),
      file: item.file,
      preview: URL.createObjectURL(item.file),
      sha256: item.sha256,
      width: item.width,
      height: item.height,
    }));
    const nextImages = [...imagesRef.current, ...additions];
    imagesRef.current = nextImages;
    setImages(nextImages);
    await extractNewImages(additions);
  }
  useEffect(() => {
    function pasteImages(event: ClipboardEvent) {
      if (event.defaultPrevented || !event.clipboardData || calibratingImage || previewImage || committedId || persistingScreenshots) return;
      const files = Array.from(event.clipboardData.files).filter(file => file.type.startsWith("image/") || ACCEPTED_EXTENSIONS.test(file.name));
      if (!files.length) return;
      event.preventDefault();
      void addFiles(files);
    }
    window.addEventListener("paste", pasteImages);
    return () => window.removeEventListener("paste", pasteImages);
  });


  function onSelect(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files) void addFiles(event.target.files);
    event.target.value = "";
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (busy) return;
    void addFiles(event.dataTransfer.files);
  }

  function removeImage(id: string) {
    const image = imagesRef.current.find((item) => item.id === id);
    if (image) URL.revokeObjectURL(image.preview);
    setImages((current) => current.filter((item) => item.id !== id));
    setExtractedRows((current) => current.filter((row) => row.sourceId !== id));
    setSkippedRows((current) => current.filter((row) => row.sourceId !== id));
    setExtractionWarnings((current) => current.filter((warning) => !warning.startsWith(`${image?.file.name}:`)));
    setExtractionErrors([]);
  }

  function mergeExtractedRows(rows: ParsedScreenshotRow[], existing: OcrReviewRow[] = []): OcrReviewRow[] {
    const previous = new Map(existing.map((row) => [row.id, row]));
    return groupDuplicateRows(rows).map((row) => {
      const prior = previous.get(row.id);
      return {
        ...row,
        originalUsername: prior?.originalUsername ?? row.username,
        originalRawAmount: prior?.originalRawAmount ?? row.rawAmount,
        manualPercentage: prior?.manualPercentage !== undefined
          ? prior.manualPercentage
          : row.embeddedPercentage == null ? undefined : String(row.embeddedPercentage),
        manualCommissionPercent: prior?.manualCommissionPercent,
        verified: prior?.verified ?? false,
      };
    });
  }

  function updateRow(id: string, field: "username" | "rawAmount", value: string) {
    setExtractedRows((current) => {
      const updated = current.map((row) =>
        row.id === id
          ? {
              ...row,
              [field]: value,
              ...(field === "rawAmount" ? { amount: parseClientPL(value) } : {}),
              verified: false,
              issues:
                field === "username"
                  ? row.issues.filter((issue) => !issue.toLowerCase().includes("username"))
                  : row.issues.filter((issue) => !issue.toLowerCase().includes("client(p/l)")),
            }
          : row,
      );
      return appendIfComplete(mergeExtractedRows(updated, updated), id);
    });
  }

  async function runOcrOnScreenshots(
    targetImages: ImageItem[],
    coordinatesOverride?: NormalizedColumnCoordinates,
  ) {
    let worker: import("tesseract.js").Worker | null = null;
    const allRows: ParsedScreenshotRow[] = [];
    const allSkippedRows: SkippedTableRow[] = [];
    const warnings: string[] = [];
    const errors: ExtractionError[] = [];
    const activeCoordinates = coordinatesOverride ?? tableCoordinates;

    try {
      setProgressLabel("Preparing account extraction...");
      const { createWorker } = await import("tesseract.js");
      worker = await createWorker("eng", undefined, {
        logger: (message) => {
          if (message.status) {
            setProgressLabel("Reading account values...");
          }
        },
      });
      for (const [index, image] of targetImages.entries()) {
        setActiveImage(imagesRef.current.findIndex((item) => item.id === image.id));
        setProgressLabel(`Reading screenshot ${index + 1} of ${targetImages.length}...`);
        try {
          const result = await extractScreenshotTable({
            file: image.file,
            sourceId: image.id,
            worker,
            coordinates: activeCoordinates,
            onProgress: () => setProgressLabel("Reading account values..."),
          });
          allRows.push(...result.rows);
          allSkippedRows.push(...result.skippedRows);
          warnings.push(...result.warnings.map((warning) => `${image.file.name}: ${warning}`));
          if (!result.rows.length && !result.skippedRows.length) {
            errors.push({
              imageName: image.file.name,
              message: "No row cells could be segmented. Use Calibrate Columns or add rows manually.",
            });
          }
        } catch (error) {
          errors.push({
            imageName: image.file.name,
            message: error instanceof Error ? error.message : "OCR could not process this screenshot.",
          });
        }
        setProgress(Math.round(((index + 1) / targetImages.length) * 100));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not start the OCR engine.";
      errors.push(...targetImages.map((image) => ({ imageName: image.file.name, message })));
    } finally {
      try {
        if (worker) await worker.terminate();
      } catch {
        warnings.push("The OCR worker did not shut down normally. Please reload before extracting again.");
      }
    }
    return { rows: allRows, skippedRows: allSkippedRows, warnings, errors };
  }

  async function extractNewImages(batch: ImageItem[]) {
    setActiveImage(imagesRef.current.findIndex(image => image.id === batch[0].id));
    const result = await runOcrOnScreenshots(batch);
    setExtractedRows(current => mergeExtractedRows([...current, ...result.rows], current));
    setSkippedRows(current => [...current, ...result.skippedRows]);
    setExtractionWarnings(current => [...current, ...result.warnings]);
    setExtractionErrors(current => [...current, ...result.errors]);
    setProgressLabel("Values ready to review");
    if (result.errors.length) {
      setNotice(previous => [previous, "Some screenshots could not be read. Try a clearer screenshot."].filter(Boolean).join(" "));
    }
  }

  async function startExtraction() {
    if (!images.length || busy) return;
    setBusy(true);
    setProgress(0);
    setActiveImage(0);
    setExtractedRows(current => current.filter(row => row.sourceId === "manual"));
    setSkippedRows([]);
    setExtractionWarnings([]);
    setExtractionErrors([]);
    setNotice("");
    try {
      const result = await runOcrOnScreenshots(images);
      setExtractedRows(current => mergeExtractedRows([...current, ...result.rows], current));
      setSkippedRows(result.skippedRows);
      setExtractionWarnings(result.warnings);
      setExtractionErrors(result.errors);
      setProgressLabel("Values ready to review");
      if (result.errors.length) setNotice("We couldn't read rows from one or more screenshots. Try a clearer screenshot.");
      if (!result.rows.length && !result.skippedRows.length && !result.errors.length) {
        setNotice("No data rows were detected. Calibrate column bounds or add rows manually.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function reprocessScreenshot(image: ImageItem, coordinatesOverride?: NormalizedColumnCoordinates) {
    if (busy) return;
    setBusy(true);
    setProgress(0);
    setNotice("");
    try {
      const result = await runOcrOnScreenshots([image], coordinatesOverride);
      setExtractedRows((current) => {
        const remaining = current.filter((row) => row.sourceId !== image.id);
        return mergeExtractedRows([...remaining, ...result.rows], remaining);
      });
      setSkippedRows((current) => [...current.filter((row) => row.sourceId !== image.id), ...result.skippedRows]);
      setExtractionErrors((current) => [...current.filter((row) => row.imageName !== image.file.name), ...result.errors]);
      setExtractionWarnings((current) => [
        ...current.filter((warning) => !warning.startsWith(`${image.file.name}:`)),
        ...result.warnings,
      ]);
    } finally {
      setBusy(false);
    }
  }

  function removeOverlapDuplicates() {
    setExtractedRows((current) => {
      const seenExact = new Set<string>();
      const kept: OcrReviewRow[] = [];
      for (const row of current) {
        const key = `${normalizeUsername(row.username)}::${normalizeClientPL(row.rawAmount)}`;
        if (row.duplicateKind === "same-row" && normalizeUsername(row.username)) {
          if (seenExact.has(key)) continue;
          seenExact.add(key);
        }
        kept.push(row);
      }
      return mergeExtractedRows(kept, kept);
    });
    setNotice("Removed exact overlapping duplicate rows while keeping unique records.");
  }

  function removeExtractedRow(row: OcrReviewRow) {
    if (!window.confirm(`Remove extracted row ${row.username || `#${row.sourceRowNumber}`} from the review list?`)) return;
    setExtractedRows((current) => {
      const remaining = current.filter((item) => item.id !== row.id);
      return mergeExtractedRows(remaining, remaining);
    });
  }

  function appendIfComplete(rows: OcrReviewRow[], editedId: string) {
    const last = rows.at(-1);
    if (!last || last.id !== editedId || last.extractionMethod !== "manual" || !last.rawAmount.trim()) return rows;
    const percentage = effectiveRowPercentage(last).percentage;
    return reviewCalculation(last.username, last.rawAmount, percentage, last.manualCommissionPercent)
      ? appendManualRow(rows) : rows;
  }

  function addManualMissingRow() {
    setExtractedRows(appendManualRow);
  }

  function appendManualRow(current: OcrReviewRow[]) {
    const sourceImage = images.find((img) => img.id === manualSourceId) ?? images[0];
    const nextRowNumber =
      current.filter((r) => r.sourceId === (sourceImage?.id ?? "manual")).reduce((m, r) => Math.max(m, r.sourceRowNumber), 0) + 1;

    const candidate: ParsedScreenshotRow = {
      username: "",
      rawAmount: "",
      amount: null,
      usernameConfidence: null,
      amountConfidence: null,
      confidence: null,
      source: sourceImage?.file.name ?? "manual-entry",
      sourceId: sourceImage?.id ?? "manual",
      sourceRowNumber: nextRowNumber,
      rowPreview: "",
      extractionMethod: "manual",
      issues: [],
    };
    return mergeExtractedRows([...current, candidate], current);
  }

  async function continueToDailyHisab() {
    if (savingRef.current || (!committedId && !canContinue)) return;
    savingRef.current = true;
    setPersistingScreenshots(true);
    setNotice("");
    try {
      const invoiceId = committedId
        ? Promise.resolve(committedId)
        : submitInvoice(settlement.payload(settlementTotal));
      await copyInvoiceImage(invoiceId);
      toast("success", "Invoice saved. Image copied. Paste in WhatsApp with Ctrl+V.");
      router.push("/invoices");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not save invoice";
      setNotice(message);
      toast("error", message);
    } finally {
      savingRef.current = false;
      setPersistingScreenshots(false);
    }
  }

  async function submitInvoice(linkFields: ReturnType<typeof settlement.payload>) {
    let screenshotIds: string[] = [];
    try {
      if (images.length > 0) {
        const payloads = await Promise.all(
          images.map(async (image) => ({
            fileName: image.file.name,
            width: image.width,
            height: image.height,
            dataUrl: await fileToStorageDataUrl(image.file),
          })),
        );
        const res = await fetch("/api/screenshots", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ screenshots: payloads }),
        });
        const body = (await res.json()) as { success: boolean; data?: Array<{ id: string }>; message?: string };
        if (res.ok && body.success && Array.isArray(body.data)) {
          screenshotIds = body.data.map((item) => item.id);
        }
      }
    } catch {
      /* Proceed even if image persistence has a transient error; screenshotRefs remain intact. */
    }

    const verifiedRows = enteredRows.map((row) => {
      const pct = effectiveRowPercentage(row);
      return {
        id: row.id,
        idName: row.username.trim().toUpperCase(),
        originalIDName: row.originalUsername,
        sourceClientPL: row.rawAmount,
        originalClientPL: row.originalRawAmount,
        percentage: pct.percentage,
        originalPercentage: pct.percentage,
        commissionPercent: row.manualCommissionPercent === undefined || row.manualCommissionPercent === "" ? 7 : Number(row.manualCommissionPercent),
        percentageSource: pct.source,
        extractionMethod: row.extractionMethod ?? "tesseract",
        verified: true,
        ocrConfidence: row.confidence,
        ocrIssues: row.issues,
        screenshotRefs: row.sourceId === "manual" ? [] : [row.source],
      };
    });
    const screenshotRefs = [...new Set(verifiedRows.flatMap((row) => row.screenshotRefs))];
    const customerName = settlement.account!.name;
    const reportDateISO = localDate();
    const title = dailyHisabHeading(`${customerName} JI`, reportDateISO);
    const saveResponse = await fetch("/api/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        ...linkFields,
        clientName: customerName,
        reportDate: reportDateISO,
        screenshotRefs,
        screenshotIds,
        status: "finalized",
        rows: verifiedRows.map((row) => ({
          rowId: row.id,
          idName: row.idName,
          originalIDName: row.originalIDName,
          sourceClientPL: row.sourceClientPL,
          originalClientPL: row.originalClientPL,
          percentage: row.percentage,
          originalPercentage: row.originalPercentage,
          commissionPercent: row.commissionPercent,
          percentageSource: row.percentageSource,
          extractionMethod: row.extractionMethod,
          verified: true,
          ocrConfidence: row.ocrConfidence,
          ocrIssues: row.ocrIssues,
          screenshotRefs: row.screenshotRefs,
        })),
      }),
    });
    const saved = await saveResponse.json() as { success: boolean; data?: { _id: string }; message?: string };
    if (!saveResponse.ok || !saved.success || !saved.data) throw new Error(saved.message || "Could not save the invoice.");

    setCommittedId(saved.data._id);
    return saved.data._id;
  }

  return (
    <div className="min-h-screen bg-[#f6f7fb]">
      <Sidebar />
      <main className="min-h-screen md:ml-[250px]">
        <header className="sticky top-0 z-20 flex h-[76px] items-center justify-between border-b border-gray-200 bg-white pl-16 pr-5 sm:pl-16 md:px-8">
          <div>
            <p className="text-xs font-medium text-gray-400">WORKSPACE / DATA ENTRY</p>
            <h1 className="mt-1 text-lg font-bold text-gray-900">Screenshot Upload &amp; Settlement Review</h1>
          </div>
        </header>

        <div className="mx-auto max-w-[1480px] p-4 sm:p-6 lg:p-8">
          <div className="mb-7 flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
            <div>
              <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-blue-100 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
                <Sparkles size={14} /> Settlement workspace
              </div>
              <h2 className="text-2xl font-bold tracking-tight text-gray-900 sm:text-3xl">
                Prepare today&apos;s settlement
              </h2>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-gray-500">
                Upload screenshots or enter rows manually, then review and save your invoice.
              </p>
            </div>
            <Link
              href="/invoices"
              className="inline-flex items-center gap-2 text-sm font-semibold text-gray-500 hover:text-blue-700"
            >
              <ArrowLeft size={16} /> Back to invoices
            </Link>
          </div>

          {notice && (
            <div
              role="alert"
              className="mb-5 flex items-start justify-between gap-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
            >
              <span className="flex gap-2">
                <AlertCircle size={17} className="mt-0.5 shrink-0" />
                {notice}
              </span>
              <button type="button" onClick={() => setNotice("")} aria-label="Dismiss" className="shrink-0">
                <X size={16} />
              </button>
            </div>
          )}

          <div className="mb-6 grid gap-4 sm:grid-cols-3">
            {[
              { step: "01", title: "Upload & calibrate", done: images.length > 0 },
              {
                step: "02",
                title: "Extract table rows",
                done: extractedRows.length > 0 || extractionErrors.length > 0,
              },
              {
                step: "03",
                    title: "Review settlement rows",
                done: extractedRows.length > 0 && canContinue,
              },
            ].map((item) => (
              <div
                key={item.step}
                className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3"
              >
                <span
                  className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold ${
                    item.done ? "bg-green-100 text-green-700" : "bg-gray-100 text-gray-500"
                  }`}
                >
                  {item.done ? <Check size={15} /> : item.step}
                </span>
                <span className="text-sm font-semibold text-gray-700">{item.title}</span>
                <ArrowRight size={15} className="ml-auto text-gray-300 sm:hidden" />
              </div>
            ))}
          </div>

          <section className="dashboard-card p-4 sm:p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-gray-900">Screenshot files</h3>
                <p className="mt-1 text-xs text-gray-500">
                  JPG, JPEG, PNG and WEBP · Up to 10 images / 40 MB total · SHA-256 deduplicated
                </p>
              </div>
              {images.length > 0 && (
                <span className="rounded-full bg-gray-100 px-3 py-1 text-xs font-semibold text-gray-600">
                  {images.length} selected
                </span>
              )}
            </div>

            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
              multiple
              onChange={onSelect}
              className="sr-only"
            />
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={`rounded-2xl border-2 border-dashed px-5 py-9 text-center transition ${
                dragging
                  ? "border-blue-500 bg-blue-50"
                  : "border-gray-200 bg-gray-50/70 hover:border-blue-300 hover:bg-blue-50/40"
              }`}
            >
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-blue-600 shadow-sm">
                <UploadCloud size={24} />
              </div>
              <p className="mt-4 text-sm font-semibold text-gray-800">Drag and drop screenshots here</p>
              <p className="mt-1 text-xs text-gray-500">Paste with Ctrl+V or ⌘V, or browse your device. Extraction starts automatically.</p>
              <button
                type="button"
                disabled={busy}
                onClick={() => inputRef.current?.click()}
                className="mt-4 rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-700 shadow-sm hover:border-blue-300 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Browse images
              </button>
              {!extractedRows.length && (
                <button
                  type="button"
                  disabled={busy || persistingScreenshots || !!committedId}
                  onClick={() => {
                    addManualMissingRow();
                    requestAnimationFrame(() => document.querySelector<HTMLInputElement>('input[aria-label="ID name row 1"]')?.focus());
                  }}
                  className="ml-3 mt-4 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50"
                >
                  + Add manual row
                </button>
              )}
            </div>

            {images.length > 0 && (
              <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {images.map((image, index) => (
                  <div
                    key={image.id}
                    className="group flex min-w-0 items-center gap-3 rounded-xl border border-gray-200 bg-white p-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewImageId(image.id)}
                      className="relative h-16 w-20 shrink-0 overflow-hidden rounded-lg bg-gray-100"
                      title="View full original screenshot"
                    >
                      <Image
                        src={image.preview}
                        alt={`Preview of ${image.file.name}`}
                        width={80}
                        height={64}
                        unoptimized
                        className="h-full w-full object-cover"
                      />
                      {busy && index === activeImage && (
                        <span className="absolute inset-0 flex items-center justify-center bg-slate-950/35 text-white">
                          <LoaderCircle size={19} className="animate-spin" />
                        </span>
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-gray-800" title={image.file.name}>
                        {image.file.name}
                      </p>
                      <p className="mt-0.5 text-xs text-gray-400">
                        {(image.file.size / 1024 / 1024).toFixed(2)} MB
                        {image.width && image.height ? ` · ${image.width}×${image.height}` : ""}
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-3">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setCalibratingImageId(image.id)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-700 hover:underline disabled:opacity-40"
                        >
                          <SlidersHorizontal size={11} /> Calibrate columns
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void reprocessScreenshot(image)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline disabled:opacity-40"
                        >
                          <RefreshCw size={11} /> Reprocess
                        </button>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => removeImage(image.id)}
                      title="Remove image"
                      aria-label={`Remove ${image.file.name}`}
                      className="rounded-lg p-2 text-gray-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="mt-5 flex flex-col gap-3 border-t border-gray-100 pt-5 sm:flex-row sm:items-center sm:justify-between">
              <p className="max-w-xl text-xs leading-5 text-gray-500">
                Only <strong className="font-semibold text-gray-700">User Name</strong> and{" "}
                <strong className="font-semibold text-gray-700">Client (P/L)</strong> are extracted. Balance and
                Exposure values are ignored.
              </p>
              <div className="flex flex-wrap gap-2">
                {images.length > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setCalibratingImageId(images[0].id)}
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-4 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  >
                    <SlidersHorizontal size={16} /> Calibrate layout
                  </button>
                )}
                {images.length > 0 && !busy && !extractedRows.length && (
                <button
                  type="button"
                  onClick={() => void startExtraction()}
                  disabled={!images.length || busy}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-semibold text-white shadow-sm shadow-blue-600/20 hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-300"
                >
                  <ScanText size={17} /> Retry extraction
                </button>
                )}

              </div>
            </div>
            {busy && (
              <div className="mt-4">
                <div className="mb-2 flex justify-between text-xs text-gray-500">
                  <span>{progressLabel}</span>
                  <span>{progress}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-gray-100">
                  <div className="h-full rounded-full bg-blue-600 transition-all" style={{ width: `${progress}%` }} />
                </div>
              </div>
            )}
          </section>

          {(extractedRows.length > 0 || skippedRows.length > 0 || extractionErrors.length > 0 || images.length > 0) && (
            <section className="dashboard-card mt-6">
              <div className="flex flex-col justify-between gap-4 border-b border-gray-100 p-4 sm:flex-row sm:items-center sm:p-5">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-bold text-gray-900">Settlement rows</h3>
                    <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700">
                    {enteredRows.length} rows
                    </span>
                    {duplicateRows > 0 && (
                      <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                        {duplicateRows} possible duplicates
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-gray-500">Edit names, amounts, and percentages in place. Totals recalculate automatically.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {exactDuplicateCount > 0 && (
                    <button
                      type="button"
                      onClick={removeOverlapDuplicates}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                    >
                      <Trash2 size={14} /> Deduplicate overlaps
                    </button>
                  )}
                  {extractedRows.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setExtractedRows([]);
                          setSkippedRows([]);
                          setExtractionWarnings([]);
                          setExtractionErrors([]);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-2 text-xs font-semibold text-gray-600 hover:bg-gray-50"
                      >
                        <RefreshCw size={14} /> Clear results
                      </button>
                    </>
                  )}
                </div>
              </div>

              {(!busy || extractedRows.length > 0) && (
                <fieldset className="min-w-0" disabled={persistingScreenshots || !!committedId}>
                <OcrReviewTable
                  settlement={settlement}
                  settlementTotal={settlementTotal}
                  rows={extractedRows}
                  mappings={idMasterPercentages}
                  pattern={pattern}
                  onChangeName={(id, value) => updateRow(id, "username", value)}
                  onChangeAmount={(id, value) => updateRow(id, "rawAmount", value)}
                  onChangePercentage={(id, manualPercentage) =>
                    setExtractedRows((current) => appendIfComplete(current.map((row) => (row.id === id ? { ...row, manualPercentage, verified: false } : row)), id))
                  }
                  onChangeCommission={(id, manualCommissionPercent) =>
                    setExtractedRows((current) => appendIfComplete(current.map((row) => (row.id === id ? { ...row, manualCommissionPercent, verified: false } : row)), id))
                  }
                  reportName={reportName}
                  reportDate={reportDate}
                  onChangeReportName={setReportName}
                  onAddRow={addManualMissingRow}
                  sourcePicker={images.length > 1 && (
                      <label className="text-xs font-semibold text-gray-600">
                        Source screenshot
                        <select
                          value={manualSourceId}
                          onChange={(e) => setManualSourceId(e.target.value)}
                          className="mt-1 block rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs text-gray-800"
                        >
                          {images.map((img) => (
                            <option key={img.id} value={img.id}>
                              {img.file.name}
                            </option>
                          ))}
                        </select>
                      </label>
                  )}
                  onRemove={removeExtractedRow}
                />
                {extractedRows.length > 0 && <InvoiceSettlement state={settlement} total={settlementTotal} />}
                </fieldset>
              )}


              {extractedRows.length > 0 && (
                <div className="flex flex-col gap-3 border-t border-gray-100 bg-white p-4 text-xs text-gray-500 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                  <span className="flex items-start gap-2">
                    <ShieldCheck size={15} className="mt-0.5 shrink-0 text-blue-600" />
                    {committedId ? "Invoice saved. Retry copying without posting again." : masterLookupError && reviewCount ? masterLookupError : duplicateRows
                      ? `Resolve ${duplicateRows} repeated ID entr${duplicateRows === 1 ? "y" : "ies"} before continuing.`
                      : reviewCount
                      ? `${reviewCount} row${reviewCount === 1 ? "" : "s"} need a valid ID, amount, percentage or commission before continuing.`
                      : "Review the invoice and settlement before saving."}
                  </span>
                  <button
                    type="button"
                    onClick={() => void continueToDailyHisab()}
                    disabled={persistingScreenshots || (!committedId && !canContinue)}
                    className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-300"
                  >
                    {persistingScreenshots && <LoaderCircle size={15} className="animate-spin" />}
                    {persistingScreenshots ? "Processing..." : committedId ? "Retry Copy" : "Save & Copy"}
                    {!persistingScreenshots && <Copy size={16} />}
                  </button>
                </div>
              )}
            </section>
          )}


          {previewImage && (
            <div
              role="dialog"
              aria-modal="true"
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 sm:p-6"
              onClick={() => setPreviewImageId(null)}
            >
              <div
                className="max-h-[95vh] w-full max-w-6xl overflow-auto rounded-2xl bg-white shadow-2xl"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="sticky top-0 z-10 flex items-center justify-between border-b border-gray-100 bg-white px-4 py-3">
                  <div>
                    <h3 className="font-bold text-gray-900">Original screenshot</h3>
                    <p className="mt-0.5 text-xs text-gray-500">{previewImage.file.name}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewImageId(null)}
                    aria-label="Close screenshot preview"
                    className="rounded-lg p-2 text-gray-500 hover:bg-gray-100"
                  >
                    <X size={18} />
                  </button>
                </div>

                <div className="p-3 sm:p-5"><Image src={previewImage.preview} alt={`Original screenshot ${previewImage.file.name}`} width={1600} height={1100} unoptimized className="mx-auto max-h-[78vh] max-w-full object-contain" /></div>
              </div>
            </div>
          )}

          {calibratingImage && (
            <TableCalibrationModal
              imageSrc={calibratingImage.preview}
              imageName={calibratingImage.file.name}
              coordinates={tableCoordinates}
              onClose={() => setCalibratingImageId(null)}
              onApply={(next, reprocess) => {
                setTableCoordinates(next);
                localStorage.setItem("id-hisab-table-coordinates", JSON.stringify(next));
                setCalibratingImageId(null);
                if (reprocess) {
                  void reprocessScreenshot(calibratingImage, next);
                } else {
                  setNotice("Normalized column calibration saved for all screenshot resolutions.");
                }
              }}
            />
          )}

          <footer className="py-6 text-center text-xs text-gray-400">
            ID Hisab Manager · Screenshot extraction workspace
          </footer>
        </div>
      </main>
    </div>
  );
}
