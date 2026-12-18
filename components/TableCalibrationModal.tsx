"use client";

import { useRef, useState } from "react";
import { RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { DEFAULT_TABLE_COORDINATES, type NormalizedColumnCoordinates } from "@/lib/ocr-parser";
import { validateTableCoordinates } from "@/lib/table-layout";

type DragHandle =
  | { kind: "username-left" }
  | { kind: "username-right" }
  | { kind: "client-left" }
  | { kind: "client-right" }
  | { kind: "table-top" }
  | { kind: "table-bottom" }
  | null;

export default function TableCalibrationModal({
  imageSrc,
  imageName,
  coordinates,
  onApply,
  onClose,
}: {
  imageSrc: string;
  imageName: string;
  coordinates: NormalizedColumnCoordinates;
  onApply: (next: NormalizedColumnCoordinates, reprocess: boolean) => void;
  onClose: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<NormalizedColumnCoordinates>(() => ({
    username: { ...coordinates.username },
    clientPL: { ...coordinates.clientPL },
    tableTop: coordinates.tableTop ?? 0,
    tableBottom: coordinates.tableBottom ?? 1,
  }));
  const [drag, setDrag] = useState<DragHandle>(null);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [error, setError] = useState("");

  function updateCoords(candidate: NormalizedColumnCoordinates) {
    if (!validateTableCoordinates(candidate)) {
      setError("Column ranges must stay within 0–100% and must not overlap.");
      return;
    }
    setError("");
    setDraft(candidate);
  }

  function handlePointerMove(clientX: number, clientY: number) {
    if (!drag || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(0, Math.min(1, Number(((clientX - rect.left) / rect.width).toFixed(4))));
    const ny = Math.max(0, Math.min(1, Number(((clientY - rect.top) / rect.height).toFixed(4))));

    const next: NormalizedColumnCoordinates = {
      username: { ...draft.username },
      clientPL: { ...draft.clientPL },
      tableTop: draft.tableTop ?? 0,
      tableBottom: draft.tableBottom ?? 1,
    };

    if (drag.kind === "username-left") next.username.left = Math.min(nx, next.username.right - 0.02);
    else if (drag.kind === "username-right") next.username.right = Math.min(next.clientPL.left, Math.max(nx, next.username.left + 0.02));
    else if (drag.kind === "client-left") next.clientPL.left = Math.max(next.username.right, Math.min(nx, next.clientPL.right - 0.02));
    else if (drag.kind === "client-right") next.clientPL.right = Math.max(nx, next.clientPL.left + 0.02);
    else if (drag.kind === "table-top") next.tableTop = Math.min(ny, (next.tableBottom ?? 1) - 0.05);
    else if (drag.kind === "table-bottom") next.tableBottom = Math.max(ny, (next.tableTop ?? 0) + 0.05);

    if (validateTableCoordinates(next)) {
      setError("");
      setDraft(next);
    }
  }

  function updateNumeric(
    target: "username" | "clientPL",
    edge: "left" | "right",
    percentValue: number,
  ) {
    if (!Number.isFinite(percentValue)) return;
    const clamped = Math.max(0, Math.min(1, percentValue / 100));
    updateCoords({
      ...draft,
      [target]: { ...draft[target], [edge]: clamped },
    });
  }

  function updateVertical(edge: "tableTop" | "tableBottom", percentValue: number) {
    if (!Number.isFinite(percentValue)) return;
    const clamped = Math.max(0, Math.min(1, percentValue / 100));
    updateCoords({ ...draft, [edge]: clamped });
  }

  const topPct = (draft.tableTop ?? 0) * 100;
  const bottomPct = (draft.tableBottom ?? 1) * 100;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="calibration-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-3 sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex max-h-[95vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <SlidersHorizontal size={18} />
            </div>
            <div>
              <h3 id="calibration-title" className="text-base font-bold text-gray-900">
                Calibrate Normalized Table Columns
              </h3>
              <p className="text-xs text-gray-500">
                {imageName}
                {naturalSize ? ` · ${naturalSize.width}×${naturalSize.height}px` : ""} · Saved as resolution-independent percentages
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close calibration"
            className="rounded-lg p-2 text-gray-500 hover:bg-gray-100"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-auto p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-100 bg-blue-50/60 px-4 py-2.5 text-xs text-blue-900">
            <span>
              Drag the vertical handles to align <strong className="text-blue-700">User Name</strong> (blue) and{" "}
              <strong className="text-emerald-700">Client (P/L)</strong> (green). Drag top/bottom handles to crop headers or footers.
            </span>
            <button
              type="button"
              onClick={() => updateCoords({ ...DEFAULT_TABLE_COORDINATES })}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-1.5 font-semibold text-blue-700 hover:bg-blue-50"
            >
              <RotateCcw size={13} /> Reset defaults
            </button>
          </div>

          <div
            ref={containerRef}
            onPointerMove={(e) => handlePointerMove(e.clientX, e.clientY)}
            onPointerUp={() => setDrag(null)}
            onPointerLeave={() => setDrag(null)}
            className="relative mx-auto w-full select-none overflow-hidden rounded-xl border border-gray-300 bg-slate-900 touch-none"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={imageSrc}
              alt={`Calibration target ${imageName}`}
              onLoad={(e) => setNaturalSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
              className="block h-auto w-full select-none pointer-events-none"
              draggable={false}
            />

            {/* Excluded top / bottom bands */}
            {topPct > 0 && (
              <div
                style={{ height: `${topPct}%` }}
                className="pointer-events-none absolute inset-x-0 top-0 bg-slate-950/45"
              />
            )}
            {bottomPct < 100 && (
              <div
                style={{ top: `${bottomPct}%`, bottom: 0 }}
                className="pointer-events-none absolute inset-x-0 bg-slate-950/45"
              />
            )}

            {/* Top & Bottom horizontal region handles */}
            <div
              onPointerDown={(e) => { e.preventDefault(); setDrag({ kind: "table-top" }); }}
              style={{ top: `${topPct}%` }}
              className="absolute inset-x-0 z-20 -translate-y-1/2 cursor-ns-resize py-1.5"
            >
              <div className="h-0.5 w-full bg-amber-400 shadow" />
              <span className="ml-2 inline-block rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                Top {topPct.toFixed(1)}%
              </span>
            </div>

            <div
              onPointerDown={(e) => { e.preventDefault(); setDrag({ kind: "table-bottom" }); }}
              style={{ top: `${bottomPct}%` }}
              className="absolute inset-x-0 z-20 -translate-y-1/2 cursor-ns-resize py-1.5"
            >
              <div className="h-0.5 w-full bg-amber-400 shadow" />
              <span className="ml-2 inline-block rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                Bottom {bottomPct.toFixed(1)}%
              </span>
            </div>

            {/* User Name Column Box */}
            <div
              style={{
                left: `${draft.username.left * 100}%`,
                width: `${(draft.username.right - draft.username.left) * 100}%`,
                top: `${topPct}%`,
                height: `${bottomPct - topPct}%`,
              }}
              className="absolute z-10 border-2 border-blue-500 bg-blue-500/15"
            >
              <span className="inline-block rounded-br bg-blue-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                User Name
              </span>
              <div
                onPointerDown={(e) => { e.preventDefault(); setDrag({ kind: "username-left" }); }}
                className="absolute inset-y-0 -left-1.5 w-3 cursor-ew-resize bg-blue-500/40 hover:bg-blue-500/80"
                title="Drag User Name left edge"
              />
              <div
                onPointerDown={(e) => { e.preventDefault(); setDrag({ kind: "username-right" }); }}
                className="absolute inset-y-0 -right-1.5 w-3 cursor-ew-resize bg-blue-500/40 hover:bg-blue-500/80"
                title="Drag User Name right edge"
              />
            </div>

            {/* Client (P/L) Column Box */}
            <div
              style={{
                left: `${draft.clientPL.left * 100}%`,
                width: `${(draft.clientPL.right - draft.clientPL.left) * 100}%`,
                top: `${topPct}%`,
                height: `${bottomPct - topPct}%`,
              }}
              className="absolute z-10 border-2 border-emerald-500 bg-emerald-500/15"
            >
              <span className="inline-block rounded-br bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                Client (P/L)
              </span>
              <div
                onPointerDown={(e) => { e.preventDefault(); setDrag({ kind: "client-left" }); }}
                className="absolute inset-y-0 -left-1.5 w-3 cursor-ew-resize bg-emerald-500/40 hover:bg-emerald-500/80"
                title="Drag Client (P/L) left edge"
              />
              <div
                onPointerDown={(e) => { e.preventDefault(); setDrag({ kind: "client-right" }); }}
                className="absolute inset-y-0 -right-1.5 w-3 cursor-ew-resize bg-emerald-500/40 hover:bg-emerald-500/80"
                title="Drag Client (P/L) right edge"
              />
            </div>
          </div>

          {/* Numeric precision controls */}
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <fieldset className="rounded-xl border border-gray-200 p-3">
              <legend className="px-1 text-xs font-bold text-blue-700">User Name (%)</legend>
              <div className="flex gap-3">
                <label className="text-xs text-gray-600">
                  Left
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.2"
                    value={(draft.username.left * 100).toFixed(1)}
                    onChange={(e) => updateNumeric("username", "left", Number(e.target.value))}
                    className="mt-1 block w-24 rounded-lg border border-gray-200 px-2 py-1 text-xs"
                  />
                </label>
                <label className="text-xs text-gray-600">
                  Right
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.2"
                    value={(draft.username.right * 100).toFixed(1)}
                    onChange={(e) => updateNumeric("username", "right", Number(e.target.value))}
                    className="mt-1 block w-24 rounded-lg border border-gray-200 px-2 py-1 text-xs"
                  />
                </label>
              </div>
            </fieldset>

            <fieldset className="rounded-xl border border-gray-200 p-3">
              <legend className="px-1 text-xs font-bold text-emerald-700">Client (P/L) (%)</legend>
              <div className="flex gap-3">
                <label className="text-xs text-gray-600">
                  Left
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.2"
                    value={(draft.clientPL.left * 100).toFixed(1)}
                    onChange={(e) => updateNumeric("clientPL", "left", Number(e.target.value))}
                    className="mt-1 block w-24 rounded-lg border border-gray-200 px-2 py-1 text-xs"
                  />
                </label>
                <label className="text-xs text-gray-600">
                  Right
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.2"
                    value={(draft.clientPL.right * 100).toFixed(1)}
                    onChange={(e) => updateNumeric("clientPL", "right", Number(e.target.value))}
                    className="mt-1 block w-24 rounded-lg border border-gray-200 px-2 py-1 text-xs"
                  />
                </label>
              </div>
            </fieldset>

            <fieldset className="rounded-xl border border-gray-200 p-3">
              <legend className="px-1 text-xs font-bold text-amber-700">Vertical Table Band (%)</legend>
              <div className="flex gap-3">
                <label className="text-xs text-gray-600">
                  Top
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    value={topPct.toFixed(1)}
                    onChange={(e) => updateVertical("tableTop", Number(e.target.value))}
                    className="mt-1 block w-24 rounded-lg border border-gray-200 px-2 py-1 text-xs"
                  />
                </label>
                <label className="text-xs text-gray-600">
                  Bottom
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    value={bottomPct.toFixed(1)}
                    onChange={(e) => updateVertical("tableBottom", Number(e.target.value))}
                    className="mt-1 block w-24 rounded-lg border border-gray-200 px-2 py-1 text-xs"
                  />
                </label>
              </div>
            </fieldset>
          </div>
          {error && <p className="mt-3 text-xs font-semibold text-red-600">{error}</p>}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-gray-100 bg-gray-50 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={Boolean(error)}
            onClick={() => onApply(draft, false)}
            className="rounded-lg border border-blue-200 bg-white px-4 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50"
          >
            Save layout
          </button>
          <button
            type="button"
            disabled={Boolean(error)}
            onClick={() => onApply(draft, true)}
            className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            Save &amp; reprocess screenshot
          </button>
        </div>
      </div>
    </div>
  );
}
