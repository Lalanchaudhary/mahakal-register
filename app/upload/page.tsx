"use client";

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Download,
  FileSpreadsheet,
  LoaderCircle,
  Plus,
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
  EXPLICIT_PERCENT_MARKER_PATTERN,
  groupDuplicateRows,
  normalizeClientPL,
  normalizeUsername,
  parseClientPL,
  validateUsernameCell,
  type NormalizedColumnCoordinates,
  type ParsedScreenshotRow,
  type SkippedTableRow,
} from "@/lib/ocr-parser";
import { formatClientPLColumns, resolveIDPercentage, type IDPercentageMapping } from "@/lib/financial-calculations";
import { createPdfBlob, filenameForReport, type ExportReport } from "@/lib/report-exports";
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
  const [reportName, setReportName] = useState("MANOJ");
  const [reportDate, setReportDate] = useState("");
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [persistingScreenshots, setPersistingScreenshots] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState("Getting ready...");
  const [activeImage, setActiveImage] = useState(0);
  const [extractedRows, setExtractedRows] = useState<OcrReviewRow[]>([]);
  const [skippedRows, setSkippedRows] = useState<SkippedTableRow[]>([]);
  const [extractionWarnings, setExtractionWarnings] = useState<string[]>([]);
  // Preserve OCR diagnostics in component state for troubleshooting without displaying them in the daily review UI.
  void extractionWarnings;
  const [extractionErrors, setExtractionErrors] = useState<ExtractionError[]>([]);
  const [pattern, setPattern] = useState(DEFAULT_USERNAME_PATTERN);
  const [tableCoordinates, setTableCoordinates] = useState<NormalizedColumnCoordinates>(DEFAULT_TABLE_COORDINATES);
  const [calibratingImageId, setCalibratingImageId] = useState<string | null>(null);
  const [previewImageId, setPreviewImageId] = useState<string | null>(null);
  const [addRowOpen, setAddRowOpen] = useState(false);
  const [manualSourceId, setManualSourceId] = useState("");
  const [manualUsername, setManualUsername] = useState("");
  const [manualAmount, setManualAmount] = useState("");
  const [parserOpen, setParserOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [idMasterPercentages, setIDMasterPercentages] = useState<IDPercentageMapping[]>([]);
  const [masterLookupState, setMasterLookupState] = useState<"loading" | "ready" | "failed">("loading");
  const [masterLookupError, setMasterLookupError] = useState("");

  useEffect(() => {
    imagesRef.current = images;
  }, [images]);

  useEffect(() => setReportDate(formatTodayForHeadline()), []);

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

  async function fetchIDMaster() {
    setMasterLookupState("loading");
    setMasterLookupError("");
    try {
      const response = await fetch("/api/ids", { cache: "no-store", credentials: "same-origin", headers: { Accept: "application/json" } });
      const result = (await response.json()) as IDListResult;
      if (!response.ok || !result.success || !Array.isArray(result.data)) {
        throw new Error(result.message || "Could not load ID Master percentages.");
      }
      setIDMasterPercentages(result.data);
      setMasterLookupState("ready");
    } catch (error: unknown) {
      setMasterLookupError(error instanceof Error ? error.message : "ID Master lookup failed.");
      setMasterLookupState("failed");
    }
  }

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
    if (row.manualPercentage !== undefined && row.manualPercentage.trim() !== "") {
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
  const reviewCount = useMemo(
    () =>
      extractedRows.filter((row) => {
        const pct = effectiveRowPercentage(row);
        const known = idMasterPercentages.some(
          (item) => item.idName.trim().toUpperCase() === row.username.trim().toUpperCase(),
        );
        return (
          pct.percentage === null ||
          formatClientPLColumns(row.rawAmount) === null ||
          (masterLookupState === "ready" && !known)
        );
      }).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [extractedRows, idMasterPercentages, masterLookupState, pattern],
  );

  const canContinue =
    extractedRows.length > 0 &&
    duplicateRows === 0 &&
    masterLookupState !== "loading" &&
    !persistingScreenshots &&
    extractedRows.every((row) => {
      const pct = effectiveRowPercentage(row);
      return (
        validateUsernameCell(row.username).valid &&
        formatClientPLColumns(row.rawAmount) !== null &&
        pct.percentage !== null
      );
    });

  const previewImage = images.find((image) => image.id === previewImageId) ?? null;
  const calibratingImage = images.find((image) => image.id === calibratingImageId) ?? null;

  async function addFiles(fileList: FileList | File[]) {
    if (busy) return;
    const incoming = Array.from(fileList);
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
    setImages((current) => [...current, ...additions]);
    setExtractedRows([]);
    setSkippedRows([]);
    setExtractionWarnings([]);
    setExtractionErrors([]);
  }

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
          : String(row.embeddedPercentage ?? 0),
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
      return mergeExtractedRows(updated, updated);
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

  async function startExtraction() {
    if (!images.length || busy) return;
    setBusy(true);
    setProgress(0);
    setActiveImage(0);
    setExtractedRows([]);
    setSkippedRows([]);
    setExtractionWarnings([]);
    setExtractionErrors([]);
    setNotice("");
    try {
      const result = await runOcrOnScreenshots(images);
      setExtractedRows(mergeExtractedRows(result.rows));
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

  function addManualMissingRow() {
    const sourceImage = images.find((img) => img.id === manualSourceId) ?? images[0];
    const cleanUser = manualUsername.trim().toUpperCase();
    const rawAmt = manualAmount.trim().replace(/\s+/g, "");
    const nextRowNumber =
      extractedRows.filter((r) => r.sourceId === (sourceImage?.id ?? "manual")).reduce((m, r) => Math.max(m, r.sourceRowNumber), 0) + 1;

    const candidate: ParsedScreenshotRow = {
      username: cleanUser,
      rawAmount: rawAmt,
      amount: parseClientPL(rawAmt),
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
    if (!validateUsernameCell(cleanUser).valid) {
      candidate.issues.push("Confirm username format.");
    }
    if (candidate.amount === null) {
      candidate.issues.push("Enter a valid Client(P/L) amount.");
    }
    setExtractedRows((current) => mergeExtractedRows([...current, candidate], current));
    setManualUsername("");
    setManualAmount("");
    setAddRowOpen(false);
  }

  function changeCoordinate(column: "username" | "clientPL", edge: "left" | "right", percent: number) {
    const next = { ...tableCoordinates, [column]: { ...tableCoordinates[column], [edge]: percent / 100 } };
    if (!validateTableCoordinates(next)) return;
    setTableCoordinates(next);
    localStorage.setItem("id-hisab-table-coordinates", JSON.stringify(next));
  }

  async function continueToDailyHisab() {
    if (!canContinue) return;
    setPersistingScreenshots(true);
    setNotice("");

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

    const verifiedRows = extractedRows.map((row) => {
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
        screenshotRefs: [...new Set([row.source])],
      };
    });
    const screenshotRefs = [...new Set(verifiedRows.flatMap((row) => row.screenshotRefs))];
    const customerName = reportName.trim() || "MANOJ";
    const reportDateISO = localDate();
    const title = dailyHisabHeading(`${customerName} JI`, reportDateISO);
    try {
      const saveResponse = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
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
      const saved = await saveResponse.json() as { success: boolean; data?: { _id: string; title: string; clientName: string; reportDate: string; rows: ExportReport["rows"] }; message?: string };
      if (!saveResponse.ok || !saved.success || !saved.data) throw new Error(saved.message || "Could not save the invoice.");

      let brand: { businessName: string; address: string; contactDetails: string; logoDataUrl: string } | undefined;
      try {
        const settingsResponse = await fetch("/api/business-settings", { cache: "no-store" });
        const settingsResult = await settingsResponse.json() as { success: boolean; data?: { businessName: string; address: string; contactDetails: string; logoDataUrl: string } };
        if (settingsResult.success) brand = settingsResult.data;
      } catch { /* Use the standard invoice branding if settings are temporarily unavailable. */ }
      const exportReport: ExportReport = {
        title: saved.data.title,
        clientName: saved.data.clientName,
        reportDate: saved.data.reportDate,
        reportNumber: saved.data._id,
        businessName: brand?.businessName,
        businessAddress: brand?.address,
        businessContact: brand?.contactDetails,
        logoDataUrl: brand?.logoDataUrl,
        rows: saved.data.rows,
      };
      const pdf = await createPdfBlob(exportReport);
      const fileName = filenameForReport(exportReport, "pdf");
      const pdfDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Could not prepare the invoice PDF for saving."));
        reader.readAsDataURL(pdf);
      });
      const pdfResponse = await fetch(`/api/reports/${saved.data._id}/pdf`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pdfDataUrl, fileName }),
      });
      const pdfResult = await pdfResponse.json() as { success: boolean; message?: string };
      if (!pdfResponse.ok || !pdfResult.success) throw new Error(pdfResult.message || "Invoice was saved, but its PDF could not be saved.");

      const downloadUrl = URL.createObjectURL(pdf);
      const link = document.createElement("a");
      link.href = downloadUrl;
      link.download = fileName;
      link.click();
      URL.revokeObjectURL(downloadUrl);
      toast("success", "Invoice saved and downloaded.");
      router.push("/invoices");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not save and download the invoice.");
      toast("error", error instanceof Error ? error.message : "Could not save and download the invoice.");
    } finally {
      setPersistingScreenshots(false);
    }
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
                Add account screenshots, review the extracted values in the editable table, and continue to your report.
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
              <p className="mt-1 text-xs text-gray-500">or choose images from your device</p>
              <button
                type="button"
                disabled={busy}
                onClick={() => inputRef.current?.click()}
                className="mt-4 rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-700 shadow-sm hover:border-blue-300 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Browse images
              </button>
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
                <button
                  type="button"
                  onClick={() => void startExtraction()}
                  disabled={!images.length || busy}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-semibold text-white shadow-sm shadow-blue-600/20 hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-300"
                >
                  {busy ? <LoaderCircle size={17} className="animate-spin" /> : <ScanText size={17} />}
                  {busy ? "Extracting..." : "Start extraction"}
                </button>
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
            <section className="dashboard-card mt-6 overflow-hidden">
              <div className="flex flex-col justify-between gap-4 border-b border-gray-100 p-4 sm:flex-row sm:items-center sm:p-5">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-bold text-gray-900">Settlement rows</h3>
                    <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700">
                      {extractedRows.length} rows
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
                  <button
                    type="button"
                    onClick={() => {
                      setManualSourceId(images[0]?.id ?? "");
                      setAddRowOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                  >
                    <Plus size={14} /> Add missing row
                  </button>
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

              {addRowOpen && (
                <div className="border-b border-blue-100 bg-blue-50/40 p-4 sm:px-5">
                  <div className="flex flex-wrap items-end gap-3">
                    {images.length > 0 && (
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
                    <label className="text-xs font-semibold text-gray-600">
                      Username
                      <input
                        value={manualUsername}
                        onChange={(e) => setManualUsername(e.target.value)}
                        placeholder="e.g. 1RGANIL50MJA"
                        className="mt-1 block rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs text-gray-800"
                      />
                    </label>
                    <label className="text-xs font-semibold text-gray-600">
                      Client (P/L)
                      <input
                        value={manualAmount}
                        onChange={(e) => setManualAmount(e.target.value)}
                        placeholder="e.g. -2,450.00"
                        className="mt-1 block rounded-lg border border-gray-200 bg-white px-3 py-2 font-mono text-xs text-gray-800"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={addManualMissingRow}
                      disabled={!manualUsername.trim() && !manualAmount.trim()}
                      className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      Insert row
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddRowOpen(false)}
                      className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-gray-600"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {extractedRows.length === 0 && !busy && <p className="px-5 py-10 text-center text-sm text-slate-500">No account rows are ready yet. Add a screenshot to begin.</p>}

              {extractedRows.length > 0 && (
                <OcrReviewTable
                  rows={extractedRows}
                  mappings={idMasterPercentages}
                  pattern={pattern}
                  onChangeName={(id, value) => updateRow(id, "username", value)}
                  onChangeAmount={(id, value) => updateRow(id, "rawAmount", value)}
                  onChangePercentage={(id, manualPercentage) =>
                    setExtractedRows((current) => current.map((row) => (row.id === id ? { ...row, manualPercentage, verified: false } : row)))
                  }
                  onChangeCommission={(id, manualCommissionPercent) =>
                    setExtractedRows((current) => current.map((row) => (row.id === id ? { ...row, manualCommissionPercent, verified: false } : row)))
                  }
                  reportName={reportName}
                  reportDate={reportDate}
                  onChangeReportName={setReportName}
                  onAddRow={() => setAddRowOpen(true)}
                  onRemove={removeExtractedRow}
                />
              )}


              {extractedRows.length > 0 && (
                <div className="flex flex-col gap-3 border-t border-gray-100 bg-white p-4 text-xs text-gray-500 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                  <span className="flex items-start gap-2">
                    <ShieldCheck size={15} className="mt-0.5 shrink-0 text-blue-600" />
                    {duplicateRows
                      ? `Resolve ${duplicateRows} repeated ID entr${duplicateRows === 1 ? "y" : "ies"} before continuing.`
                      : reviewCount
                      ? `${reviewCount} row${reviewCount === 1 ? "" : "s"} need a valid ID, amount, or percentage before continuing.`
                      : "Review the extracted values, then continue to the report workspace."}
                  </span>
                  <button
                    type="button"
                    onClick={() => void continueToDailyHisab()}
                    disabled={!canContinue}
                    className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-300"
                  >
                    {persistingScreenshots && <LoaderCircle size={15} className="animate-spin" />}
                    {persistingScreenshots ? "Saving invoice..." : "Save & Download PDF"}
                    {!persistingScreenshots && <Download size={16} />}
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
