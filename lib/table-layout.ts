import {
  DEFAULT_TABLE_COORDINATES,
  normalizeHeaderToken,
  type NormalizedColumnCoordinates,
  type NormalizedRowBox,
  type OcrWord,
} from "./ocr-parser";

export type PixelRect = { left: number; right: number; top: number; bottom: number };

export type DetectedHeaderLayout = {
  username: PixelRect;
  clientPL: PixelRect;
  cr?: PixelRect;
  balance?: PixelRect;
  exposure?: PixelRect;
  headerTop: number;
  headerBottom: number;
  matchedColumns: number;
};

export type RowBand = { top: number; bottom: number; usernameBadge?: boolean };

export type ResolvedColumns = {
  username: { left: number; right: number };
  clientPL: { left: number; right: number };
  source: "recognized-header-and-rules" | "recognized-header-coordinates" | "configured-fallback";
};

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

export function validateTableCoordinates(value: NormalizedColumnCoordinates) {
  const ranges = [value.username, value.clientPL];
  const validCols = ranges.every(
    (range) =>
      Number.isFinite(range.left) &&
      Number.isFinite(range.right) &&
      range.left >= 0 &&
      range.right <= 1 &&
      range.left < range.right,
  ) && (value.username.right <= value.clientPL.left || value.clientPL.right <= value.username.left);
  if (!validCols) return false;

  const top = value.tableTop ?? 0;
  const bottom = value.tableBottom ?? 1;
  return Number.isFinite(top) && Number.isFinite(bottom) && top >= 0 && bottom <= 1 && top < bottom;
}

/** Convert RGBA pixel data to single-channel luminance grayscale. */
export function rgbaToGrayscale(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const count = width * height;
  const gray = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) {
    const offset = i * 4;
    gray[i] = Math.round(rgba[offset] * 0.299 + rgba[offset + 1] * 0.587 + rgba[offset + 2] * 0.114);
  }
  return gray;
}

function percentile(histogram: Uint32Array, target: number, total: number) {
  let count = 0;
  for (let i = 0; i < histogram.length; i += 1) {
    count += histogram[i];
    if (count >= total * target) return i;
  }
  return 255;
}

/** Stretch contrast using 2nd-98th percentiles without destroying 1px lines or thin font strokes. */
export function contrastStretchGrayscale(gray: Uint8Array): Uint8Array {
  const count = gray.length;
  if (!count) return gray;
  const histogram = new Uint32Array(256);
  for (let i = 0; i < count; i += 1) histogram[gray[i]] += 1;
  const low = percentile(histogram, 0.02, count);
  const high = percentile(histogram, 0.98, count);
  const span = high - low;
  if (span < 12) return gray.slice();
  const out = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) {
    out[i] = clamp(Math.round(((gray[i] - low) * 255) / span), 0, 255);
  }
  return out;
}

/** Upscale a grayscale crop using bilinear interpolation so small UI fonts match OCR glyph heights. */
export function upscaleGrayscaleBilinear(
  gray: Uint8Array,
  width: number,
  height: number,
  scale: number,
): { gray: Uint8Array; width: number; height: number } {
  if (width <= 0 || height <= 0) return { gray: new Uint8Array(0), width: 0, height: 0 };
  if (scale <= 1.05) return { gray: gray.slice(), width, height };
  const outW = Math.max(1, Math.round(width * scale));
  const outH = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(outW * outH);
  const xRatio = width > 1 ? (width - 1) / Math.max(1, outW - 1) : 0;
  const yRatio = height > 1 ? (height - 1) / Math.max(1, outH - 1) : 0;

  for (let y = 0; y < outH; y += 1) {
    const sy = y * yRatio;
    const y0 = Math.floor(sy);
    const y1 = Math.min(height - 1, y0 + 1);
    const wy = sy - y0;
    for (let x = 0; x < outW; x += 1) {
      const sx = x * xRatio;
      const x0 = Math.floor(sx);
      const x1 = Math.min(width - 1, x0 + 1);
      const wx = sx - x0;
      const v00 = gray[y0 * width + x0];
      const v10 = gray[y0 * width + x1];
      const v01 = gray[y1 * width + x0];
      const v11 = gray[y1 * width + x1];
      const top = v00 + (v10 - v00) * wx;
      const bottom = v01 + (v11 - v01) * wx;
      out[y * outW + x] = clamp(Math.round(top + (bottom - top) * wy), 0, 255);
    }
  }
  return { gray: out, width: outW, height: outH };
}

/**
 * Detect whether a cropped cell contains a dark pill/badge button (white text on dark fill
 * surrounded by a lighter table cell), or uniform light/dark background, and binarize into
 * crisp dark ink (`0`) on pure white (`255`) with generous white padding.
 */
export function prepareCellForOcr(
  grayCrop: Uint8Array,
  width: number,
  height: number,
  scale = 2.8,
  pad = 16,
  inkThreshold?: number,
): { binary: Uint8Array; width: number; height: number; isBlank: boolean } {
  if (width <= 0 || height <= 0) {
    return { binary: new Uint8Array(0), width: 0, height: 0, isBlank: true };
  }

  // Strip 2px outer border pixels when evaluating interior ink so 1px cell borders on
  // empty summary cells never get contrast-stretched into false OCR characters.
  const marginX = width > 10 ? 2 : 0;
  const marginY = height > 10 ? 2 : 0;
  const innerGray = grayCrop.slice();
  if (marginX > 0 || marginY > 0) {
    const interiorSamples: number[] = [];
    for (let y = marginY; y < height - marginY; y += 1) {
      for (let x = marginX; x < width - marginX; x += 1) {
        interiorSamples.push(grayCrop[y * width + x]);
      }
    }
    interiorSamples.sort((a, b) => a - b);
    const fill = interiorSamples[Math.floor(interiorSamples.length * 0.85)] ?? 250;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (y < marginY || y >= height - marginY || x < marginX || x >= width - marginX) {
          innerGray[y * width + x] = fill;
        }
      }
    }
  }

  // Check outer cell border luminance and interior range.
  const borderSamples: number[] = [];
  for (let x = marginX; x < width - marginX; x += 1) {
    borderSamples.push(innerGray[marginY * width + x], innerGray[(height - 1 - marginY) * width + x]);
  }
  const outerBg = median(borderSamples);

  let minVal = 255;
  let maxVal = 0;
  let darkPillPixels = 0;
  const pillMask = new Uint8Array(innerGray.length);
  for (let i = 0; i < innerGray.length; i += 1) {
    const v = innerGray[i];
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
    if (v < 135) {
      darkPillPixels += 1;
      pillMask[i] = 1;
    }
  }

  if (maxVal - minVal < 26) {
    const outW = Math.round(width * scale) + pad * 2;
    const outH = Math.round(height * scale) + pad * 2;
    const blank = new Uint8Array(outW * outH).fill(255);
    return { binary: blank, width: outW, height: outH, isBlank: true };
  }

  // Detect dark pill button with bright/white text inside a light cell (e.g. #494949 pill on #ffffff cell).
  const normalizedInput = new Uint8Array(innerGray.length);
  const darkFraction = darkPillPixels / Math.max(1, innerGray.length);
  let pillBounds: { minX: number; maxX: number; minY: number; maxY: number } | null = null;
  if (outerBg >= 170 && darkFraction >= 0.08 && darkFraction <= 0.85) {
    let pMinX = width;
    let pMaxX = -1;
    let pMinY = height;
    let pMaxY = -1;
    for (let y = marginY; y < height - marginY; y += 1) {
      for (let x = marginX; x < width - marginX; x += 1) {
        if (pillMask[y * width + x]) {
          if (x < pMinX) pMinX = x;
          if (x > pMaxX) pMaxX = x;
          if (y < pMinY) pMinY = y;
          if (y > pMaxY) pMaxY = y;
        }
      }
    }
    if (pMaxX - pMinX >= 10 && pMaxY - pMinY >= 8) {
      // Confirm bright white/light text exists inside the dark pill bounding box.
      let brightInsidePill = 0;
      let pillArea = 0;
      for (let y = pMinY + 1; y < pMaxY; y += 1) {
        for (let x = pMinX + 1; x < pMaxX; x += 1) {
          pillArea += 1;
          if (innerGray[y * width + x] >= 155) brightInsidePill += 1;
        }
      }
      if (pillArea > 0 && brightInsidePill / pillArea >= 0.04) {
        pillBounds = { minX: pMinX, maxX: pMaxX, minY: pMinY, maxY: pMaxY };
      }
    }
  }

  if (pillBounds) {
    // Isolate pill interior and invert so white letters become crisp black (0) and pill fill becomes light (>=165).
    const pillSamples: number[] = [];
    for (let y = pillBounds.minY; y <= pillBounds.maxY; y += 1) {
      for (let x = pillBounds.minX; x <= pillBounds.maxX; x += 1) {
        pillSamples.push(innerGray[y * width + x]);
      }
    }
    pillSamples.sort((a, b) => a - b);
    const pillBg = pillSamples[Math.floor(pillSamples.length * 0.25)] ?? 75;
    const textPeak = pillSamples[Math.floor(pillSamples.length * 0.96)] ?? 245;
    const span = Math.max(30, textPeak - pillBg);

    normalizedInput.fill(255);
    const inset = inkThreshold ? Math.min(5, Math.floor((pillBounds.maxY - pillBounds.minY) / 8)) : 0;
    for (let y = pillBounds.minY; y <= pillBounds.maxY; y += 1) {
      for (let x = pillBounds.minX; x <= pillBounds.maxX; x += 1) {
        const val = innerGray[y * width + x];
        // Map pillBg -> 255 (white) and textPeak -> 0 (black)
        const inverted = clamp(Math.round(((textPeak - val) * 255) / span), 0, 255);
        if (x >= pillBounds.minX + inset && x <= pillBounds.maxX - inset &&
            y >= pillBounds.minY + inset && y <= pillBounds.maxY - inset) {
          normalizedInput[y * width + x] = inverted;
        }
      }
    }

    const scaled = upscaleGrayscaleBilinear(normalizedInput, width, height, scale);
    const outW = scaled.width + pad * 2;
    const outH = scaled.height + pad * 2;
    const binary = new Uint8Array(outW * outH).fill(255);
    let inkPixels = 0;
    for (let y = 0; y < scaled.height; y += 1) {
      for (let x = 0; x < scaled.width; x += 1) {
        if (scaled.gray[y * scaled.width + x] < (inkThreshold ?? 135)) {
          binary[(y + pad) * outW + (x + pad)] = 0;
          inkPixels += 1;
        }
      }
    }
    return { binary, width: outW, height: outH, isBlank: inkPixels < 6 };
  }

  // Standard dark-mode or light-mode cell without inner pill button.
  const invert = outerBg < 115;
  for (let i = 0; i < innerGray.length; i += 1) {
    normalizedInput[i] = invert ? 255 - innerGray[i] : innerGray[i];
  }

  const stretched = contrastStretchGrayscale(normalizedInput);
  const scaled = upscaleGrayscaleBilinear(stretched, width, height, scale);
  const sw = scaled.width;
  const sh = scaled.height;
  if (inkThreshold !== undefined) {
    // For a tightly cropped number, adaptive thresholding can erase a thin minus.
    const outW = sw + pad * 2;
    const outH = sh + pad * 2;
    const binary = new Uint8Array(outW * outH).fill(255);
    let ink = 0;
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        if (scaled.gray[y * sw + x] < inkThreshold) {
          binary[(y + pad) * outW + x + pad] = 0;
          ink++;
        }
      }
    }
    return { binary, width: outW, height: outH, isBlank: ink < 6 };
  }

  // Integral image for fast local adaptive thresholding.
  const stride = sw + 1;
  const integral = new Float64Array((sw + 1) * (sh + 1));
  const integralSq = new Float64Array((sw + 1) * (sh + 1));
  for (let y = 1; y <= sh; y += 1) {
    let rowSum = 0;
    let rowSqSum = 0;
    for (let x = 1; x <= sw; x += 1) {
      const val = scaled.gray[(y - 1) * sw + (x - 1)];
      rowSum += val;
      rowSqSum += val * val;
      integral[y * stride + x] = integral[(y - 1) * stride + x] + rowSum;
      integralSq[y * stride + x] = integralSq[(y - 1) * stride + x] + rowSqSum;
    }
  }

  const radius = Math.max(8, Math.round(Math.min(sw, sh) * 0.35));
  const outW = sw + pad * 2;
  const outH = sh + pad * 2;
  const binary = new Uint8Array(outW * outH).fill(255);
  let inkPixels = 0;

  for (let y = 0; y < sh; y += 1) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(sh - 1, y + radius);
    for (let x = 0; x < sw; x += 1) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(sw - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * stride + (x1 + 1)] -
        integral[y0 * stride + (x1 + 1)] -
        integral[(y1 + 1) * stride + x0] +
        integral[y0 * stride + x0];
      const sqSum =
        integralSq[(y1 + 1) * stride + (x1 + 1)] -
        integralSq[y0 * stride + (x1 + 1)] -
        integralSq[(y1 + 1) * stride + x0] +
        integralSq[y0 * stride + x0];
      const mean = sum / area;
      const variance = Math.max(0, sqSum / area - mean * mean);
      const std = Math.sqrt(variance);
      const threshold = mean * (1 + 0.14 * (std / 128 - 1)) - 4;
      const val = scaled.gray[y * sw + x];
      const isInk = val < threshold && val < 215;
      if (isInk) {
        binary[(y + pad) * outW + (x + pad)] = 0;
        inkPixels += 1;
      }
    }
  }

  return { binary, width: outW, height: outH, isBlank: inkPixels < 6 };
}

function boxForWords(words: OcrWord[]): PixelRect {
  return {
    left: Math.min(...words.map((word) => word.left)),
    right: Math.max(...words.map((word) => word.left + word.width)),
    top: Math.min(...words.map((word) => word.top)),
    bottom: Math.max(...words.map((word) => word.top + word.height)),
  };
}

function clusterWordsIntoHeaderBands(words: OcrWord[], imageHeight: number): OcrWord[][] {
  const candidates = words
    .filter((word) => word.top < imageHeight * 0.65 && word.height > 4)
    .sort((a, b) => a.top - b.top || a.left - b.left);
  if (!candidates.length) return [];
  const medianHeight = median(candidates.map((w) => w.height)) || 14;
  const bands: OcrWord[][] = [];
  for (const word of candidates) {
    const wordCenterY = word.top + word.height / 2;
    const target = bands.find((band) => {
      const bandTop = Math.min(...band.map((item) => item.top));
      const bandBottom = Math.max(...band.map((item) => item.top + item.height));
      return wordCenterY >= bandTop - medianHeight * 0.6 && wordCenterY <= bandBottom + medianHeight * 1.4;
    });
    if (target) target.push(word);
    else bands.push([word]);
  }
  return bands.map((band) => band.sort((a, b) => a.left - b.left));
}

function isClientPLToken(token: string) {
  return (
    token.includes("CLIENTPL") ||
    token.includes("CLIENTP1") ||
    token.includes("CLIENTPI") ||
    token === "CLIENTP"
  );
}

function isPLSuffixToken(token: string) {
  return ["PL", "P", "L", "P1", "PI", "PIL", "1L"].includes(token);
}

/**
 * Detect the 10-column source table header (`User Name`, `CR`, `Balance`, `Client(P/L)`, `Exposure`, ...).
 * Supports single-line and wrapped two-line column headers across top 65% of the screenshot.
 */
export function detectTableHeader10Col(
  words: OcrWord[],
  _imageWidth: number,
  imageHeight: number,
): DetectedHeaderLayout | null {
  const bands = clusterWordsIntoHeaderBands(words, imageHeight);
  let best: DetectedHeaderLayout | null = null;

  for (const band of bands) {
    const tokens = band.map((word) => normalizeHeaderToken(word.text));

    // Locate User Name header (can be adjacent or vertically stacked in the same x-column).
    let usernameWords: OcrWord[] = [];
    for (let i = 0; i < band.length; i += 1) {
      if (tokens[i].includes("USERNAME") || tokens[i] === "USRNAME") {
        usernameWords = [band[i]];
        break;
      }
      if (tokens[i] === "USER" || tokens[i] === "USR") {
        const partner = band.slice(i + 1).find((candidate, offset) => {
          const tok = tokens[i + 1 + offset];
          const closeHorizontally = candidate.left - (band[i].left + band[i].width) < Math.max(40, band[i].height * 2.5);
          const stacked = Math.abs(candidate.left - band[i].left) < Math.max(30, band[i].width);
          return tok === "NAME" && (closeHorizontally || stacked);
        });
        if (partner) {
          usernameWords = [band[i], partner];
          break;
        }
      }
    }

    // Locate Client(P/L) header (handles "Client(P/L)", "Client (P/L)", "Client P/L", wrapped "Client\n(P/L)").
    let clientWords: OcrWord[] = [];
    for (let i = 0; i < band.length; i += 1) {
      if (isClientPLToken(tokens[i])) {
        clientWords = [band[i]];
        const maybeNext = band[i + 1];
        if (maybeNext && isPLSuffixToken(tokens[i + 1]) && maybeNext.left - (band[i].left + band[i].width) < 35) {
          clientWords.push(maybeNext);
        }
        break;
      }
      if (tokens[i] === "CLIENT") {
        const nearby = band
          .map((w, idx) => ({ w, tok: tokens[idx] }))
          .filter(({ w, tok }) => {
            if (w === band[i]) return false;
            const dx = Math.abs(w.left - band[i].left);
            return dx < Math.max(90, band[i].width * 2.2) && isPLSuffixToken(tok);
          })
          .map(({ w }) => w);
        if (nearby.length) {
          clientWords = [band[i], ...nearby.slice(0, 2)];
          break;
        }
      }
    }

    if (!usernameWords.length || !clientWords.length) continue;
    const username = boxForWords(usernameWords);
    const clientPL = boxForWords(clientWords);
    if (username.left >= clientPL.left || username.right >= clientPL.left) continue;

    // Locate optional neighboring anchor columns for precise borderless column splitting.
    let cr: PixelRect | undefined;
    let balance: PixelRect | undefined;
    let exposure: PixelRect | undefined;
    let matchedColumns = 2;

    for (let i = 0; i < band.length; i += 1) {
      const w = band[i];
      const tok = tokens[i];
      if (!cr && tok === "CR" && w.left > username.right - 5 && w.left < clientPL.left) {
        cr = boxForWords([w]);
        matchedColumns += 1;
      } else if (
        !balance &&
        (tok === "BALANCE" || tok === "BAL") &&
        w.left > username.right &&
        w.left + w.width < clientPL.left + 12
      ) {
        balance = boxForWords([w]);
        matchedColumns += 1;
      } else if (
        !exposure &&
        tok === "EXPOSURE" &&
        w.left > clientPL.right - 4 &&
        tokens[i + 1] !== "LIMIT"
      ) {
        exposure = boxForWords([w]);
        matchedColumns += 1;
      } else if (
        tok === "AVAILABLE" ||
        tok === "AVAILABLEBALANCE" ||
        tok === "EXPOSURELIMIT" ||
        tok === "DEFAULT"
      ) {
        matchedColumns += 1;
      }
    }

    const headerTop = Math.min(username.top, clientPL.top);
    const headerBottom = Math.max(
      username.bottom,
      clientPL.bottom,
      cr?.bottom ?? 0,
      balance?.bottom ?? 0,
      exposure?.bottom ?? 0,
    );

    if (!best || matchedColumns > best.matchedColumns) {
      best = { username, clientPL, cr, balance, exposure, headerTop, headerBottom, matchedColumns };
    }
  }

  return best;
}

function clusterPositions(positions: number[], maxGap = 3) {
  const groups: number[][] = [];
  for (const pos of positions) {
    const current = groups[groups.length - 1];
    if (current && pos - current[current.length - 1] <= maxGap) current.push(pos);
    else groups.push([pos]);
  }
  return groups.map((group) => Math.round(group.reduce((sum, v) => sum + v, 0) / group.length));
}

/**
 * Detect horizontal and vertical table grid/zebra-stripe lines directly on grayscale pixels.
 * Uses local vertical contrast + low horizontal variance so 1px light-gray borders and zebra
 * rows are detected without needing heavy dark borders.
 */
export function detectTableGridLines(
  gray: Uint8Array,
  width: number,
  height: number,
  startY: number,
  endY = height,
) {
  const yMin = clamp(Math.floor(startY), 1, height - 1);
  const yMax = clamp(Math.ceil(endY), yMin + 1, height - 1);
  const horizontalCandidates: number[] = [];

  // Sample across interior table span (2% to 98% width) to tolerate outer margins.
  const xStart = Math.max(1, Math.floor(width * 0.02));
  const xEnd = Math.min(width - 1, Math.ceil(width * 0.98));
  const xSpan = Math.max(1, xEnd - xStart);

  for (let y = yMin; y < yMax; y += 1) {
    let uniformBorderPixels = 0;
    let stepTransitionPixels = 0;
    for (let x = xStart; x < xEnd; x += 2) {
      const above = gray[(y - 1) * width + x];
      const curr = gray[y * width + x];
      const below = gray[Math.min(height - 1, y + 1) * width + x];
      // 1px dark/gray horizontal border line against brighter row interiors
      if ((above - curr >= 10 && below - curr >= 10) || curr < 175) {
        if (Math.abs(above - below) <= 22 && (above + below) / 2 - curr >= 8) {
          uniformBorderPixels += 1;
        }
      }
      // Zebra stripe step transition
      if (Math.abs(above - curr) >= 6 && Math.abs(curr - below) <= 3) {
        stepTransitionPixels += 1;
      }
    }
    const sampledCount = Math.ceil(xSpan / 2);
    if (uniformBorderPixels >= sampledCount * 0.45 || stepTransitionPixels >= sampledCount * 0.55) {
      horizontalCandidates.push(y);
    }
  }

  const horizontal = clusterPositions(horizontalCandidates, 3);

  // Vertical lines across active table vertical extent (bounded by last horizontal rule when present).
  const verticalCandidates: number[] = [];
  const vEnd = horizontal.length >= 2 ? Math.min(yMax, horizontal[horizontal.length - 1]) : yMax;
  const ySpan = Math.max(1, vEnd - yMin);
  if (ySpan >= 24) {
    for (let x = 1; x < width - 1; x += 1) {
      let verticalBorderHits = 0;
      for (let y = yMin; y < vEnd; y += 2) {
        const left = gray[y * width + (x - 1)];
        const curr = gray[y * width + x];
        const right = gray[y * width + Math.min(width - 1, x + 1)];
        if ((left + right) / 2 - curr >= 10 && Math.abs(left - right) <= 24) {
          verticalBorderHits += 1;
        }
      }
      if (verticalBorderHits >= Math.ceil(ySpan / 2) * 0.48) {
        verticalCandidates.push(x);
      }
    }
  }

  return {
    horizontal,
    vertical: clusterPositions(verticalCandidates, 3),
  };
}

/**
 * Find the vertical whitespace gutter (minimum ink density) within `[searchLeft, searchRight]`
 * over the data region `[yTop, yBottom]`.
 */
function findVerticalGutter(
  gray: Uint8Array,
  width: number,
  searchLeft: number,
  searchRight: number,
  yTop: number,
  yBottom: number,
  fallbackX: number,
) {
  const left = clamp(Math.floor(searchLeft), 1, width - 2);
  const right = clamp(Math.ceil(searchRight), left + 1, width - 1);
  if (right - left < 4) return clamp(Math.round(fallbackX), 0, width);

  // Estimate row background luminance from 85th percentile at top strip.
  const colInk = new Float64Array(right - left + 1);
  const yStart = clamp(Math.floor(yTop), 0, Math.floor(yBottom));
  const yEnd = Math.max(yStart + 1, Math.floor(yBottom));

  for (let x = left; x <= right; x += 1) {
    let ink = 0;
    for (let y = yStart; y < yEnd; y += 2) {
      const val = gray[y * width + x];
      if (val < 185) ink += 185 - val;
    }
    colInk[x - left] = ink;
  }

  // Smooth with 3px window and pick the lowest-ink center closest to fallbackX.
  let bestX = clamp(Math.round(fallbackX), left, right);
  let bestScore = Number.POSITIVE_INFINITY;
  for (let i = 1; i < colInk.length - 1; i += 1) {
    const x = left + i;
    const smoothInk = colInk[i - 1] + colInk[i] + colInk[i + 1];
    const distPenalty = Math.abs(x - fallbackX) * 0.15;
    const score = smoothInk + distPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestX = x;
    }
  }
  return bestX;
}

export function resolveColumnBoundaries(input: {
  gray: Uint8Array;
  width: number;
  height: number;
  header: DetectedHeaderLayout | null;
  verticalRules: number[];
  coordinates?: NormalizedColumnCoordinates;
}): ResolvedColumns {
  const coords = input.coordinates ?? DEFAULT_TABLE_COORDINATES;
  const fallback = {
    username: {
      left: clamp(Math.round(coords.username.left * input.width), 0, input.width - 1),
      right: clamp(Math.round(coords.username.right * input.width), 1, input.width),
    },
    clientPL: {
      left: clamp(Math.round(coords.clientPL.left * input.width), 0, input.width - 1),
      right: clamp(Math.round(coords.clientPL.right * input.width), 1, input.width),
    },
  };

  if (!input.header) {
    const { verticalRules, width } = input;
    const userCenter = ((coords.username.left + coords.username.right) / 2) * width;
    const clientCenter = ((coords.clientPL.left + coords.clientPL.right) / 2) * width;
    // A missing divider must not expand a calibrated cell into CR or Balance.
    const nearby = (edge: number, center: number) => verticalRules
      .filter(x => Math.abs(x - edge) <= Math.abs(center - edge) * 0.4)
      .sort((a, b) => Math.abs(a - edge) - Math.abs(b - edge))[0];
    const userRight = nearby(fallback.username.right, userCenter);
    const clientLeft = nearby(fallback.clientPL.left, clientCenter);
    const clientRight = nearby(fallback.clientPL.right, clientCenter);

    return {
      username: {
        left: fallback.username.left,
        right: userRight !== undefined && userRight > fallback.username.left
          ? userRight
          : fallback.username.right,
      },
      clientPL: {
        left: clientLeft !== undefined && clientLeft < fallback.clientPL.right
          ? clientLeft
          : fallback.clientPL.left,
        right: clientRight !== undefined && clientRight > fallback.clientPL.left
          ? clientRight
          : coords.clientPL.right === DEFAULT_TABLE_COORDINATES.clientPL.right ? width : fallback.clientPL.right,
      },
      source: "configured-fallback",
    };
  }

  const { header, verticalRules, width, height, gray } = input;
  const userCenter = (header.username.left + header.username.right) / 2;
  const clientCenter = (header.clientPL.left + header.clientPL.right) / 2;

  // Check if detected vertical rules tightly bracket both headers.
  const uLeftRule = verticalRules.filter((x) => x <= userCenter).at(-1);
  const uRightRule = verticalRules.find((x) => x > userCenter);
  const cLeftRule = verticalRules.filter((x) => x <= clientCenter).at(-1);
  const cRightRule = verticalRules.find((x) => x > clientCenter);

  if (
    uLeftRule !== undefined &&
    uRightRule !== undefined &&
    cLeftRule !== undefined &&
    cRightRule !== undefined &&
    uRightRule <= cLeftRule &&
    uRightRule - uLeftRule >= width * 0.05 &&
    uRightRule - uLeftRule <= width * 0.42 &&
    cRightRule - cLeftRule >= width * 0.04 &&
    cRightRule - cLeftRule <= width * 0.25
  ) {
    return {
      username: { left: uLeftRule, right: uRightRule },
      clientPL: { left: cLeftRule, right: cRightRule },
      source: "recognized-header-and-rules",
    };
  }

  // Borderless / light-border tables: compute exact boundaries from neighboring column headers + vertical whitespace gutters!
  const yTop = header.headerBottom + 4;
  const yBottom = Math.min(height - 2, Math.round(height * (coords.tableBottom ?? 1)));
  const userWidth = Math.max(40, header.username.right - header.username.left);
  const clientWidth = Math.max(40, header.clientPL.right - header.clientPL.left);

  const usernameLeft = clamp(
    uLeftRule ?? (header.username.left < width * 0.12 ? 0 : Math.max(0, header.username.left - Math.round(width * 0.03))),
    0,
    header.username.left,
  );
  const nextRightAnchor = header.cr?.left ?? header.balance?.left ?? header.clientPL.left;
  const usernameFallbackRight = Math.min(
    nextRightAnchor - 4,
    Math.max(header.username.right + Math.round(userWidth * 0.65), Math.round((header.username.right + nextRightAnchor) / 2)),
  );
  const usernameRight = uRightRule ?? findVerticalGutter(
    gray,
    width,
    header.username.right + 2,
    nextRightAnchor - 2,
    yTop,
    yBottom,
    usernameFallbackRight,
  );

  const prevLeftAnchor = header.balance?.right ?? header.cr?.right ?? usernameRight;
  const clientFallbackLeft = Math.max(
    prevLeftAnchor + 2,
    Math.min(header.clientPL.left - Math.round(clientWidth * 0.25), Math.round((prevLeftAnchor + header.clientPL.left) / 2)),
  );
  const clientLeft = cLeftRule ?? findVerticalGutter(
    gray,
    width,
    prevLeftAnchor + 2,
    header.clientPL.left + 4,
    yTop,
    yBottom,
    clientFallbackLeft,
  );

  const nextAfterClient = header.exposure?.left ?? Math.min(width - 2, header.clientPL.right + Math.round(clientWidth * 1.1));
  const clientFallbackRight = Math.min(
    nextAfterClient - 2,
    Math.round((header.clientPL.right + nextAfterClient) / 2),
  );
  const clientRight = cRightRule ?? findVerticalGutter(
    gray,
    width,
    header.clientPL.right - 2,
    nextAfterClient - 2,
    yTop,
    yBottom,
    clientFallbackRight,
  );

  if (
    usernameLeft < usernameRight &&
    usernameRight <= clientLeft + 2 &&
    clientLeft < clientRight &&
    usernameRight - usernameLeft >= width * 0.04 &&
    clientRight - clientLeft >= width * 0.03
  ) {
    return {
      username: { left: usernameLeft, right: Math.min(usernameRight, clientLeft) },
      clientPL: { left: clientLeft, right: clientRight },
      source: "recognized-header-coordinates",
    };
  }

  return { ...fallback, source: "configured-fallback" };
}

/**
 * Segment table rows via horizontal projection valleys (text gaps) over the target columns.
 * Used when horizontal grid rules are absent or when splitting oversized bands.
 */
function segmentBandsByInkProjection(
  gray: Uint8Array,
  width: number,
  topY: number,
  bottomY: number,
  usernameBounds: { left: number; right: number },
  clientBounds: { left: number; right: number },
): RowBand[] {
  const yStart = clamp(Math.floor(topY), 0, bottomY);
  const yEnd = clamp(Math.ceil(bottomY), yStart, gray.length / width);
  const rowHeight = yEnd - yStart;
  if (rowHeight < 12) return [];

  // Estimate row background brightness from upper-quartile luminance.
  const samples: number[] = [];
  for (let y = yStart; y < yEnd; y += 3) {
    for (let x = usernameBounds.left; x < clientBounds.right; x += 4) {
      samples.push(gray[y * width + x]);
    }
  }
  samples.sort((a, b) => a - b);
  const bgLum = samples[Math.floor(samples.length * 0.85)] ?? 245;
  const inkCutoff = Math.max(40, bgLum - 26);

  const inkProfile = new Uint16Array(rowHeight);
  for (let y = yStart; y < yEnd; y += 1) {
    let ink = 0;
    for (let x = usernameBounds.left; x < usernameBounds.right; x += 1) {
      if (gray[y * width + x] < inkCutoff) ink += 1;
    }
    for (let x = clientBounds.left; x < clientBounds.right; x += 1) {
      if (gray[y * width + x] < inkCutoff) ink += 1;
    }
    inkProfile[y - yStart] = ink;
  }

  // Group contiguous horizontal active text runs (tolerating 2px internal line gaps).
  const activeRuns: Array<{ start: number; end: number }> = [];
  let runStart: number | null = null;
  let blankStreak = 0;
  for (let i = 0; i < rowHeight; i += 1) {
    if (inkProfile[i] >= 2) {
      if (runStart === null) runStart = i;
      blankStreak = 0;
    } else if (runStart !== null) {
      blankStreak += 1;
      if (blankStreak > 3) {
        const runEnd = i - blankStreak;
        if (runEnd - runStart >= 5) {
          activeRuns.push({ start: yStart + runStart, end: yStart + runEnd });
        }
        runStart = null;
        blankStreak = 0;
      }
    }
  }
  if (runStart !== null && rowHeight - runStart >= 5) {
    activeRuns.push({ start: yStart + runStart, end: yStart + rowHeight - 1 });
  }

  if (!activeRuns.length) return [];
  const stepEstimates = activeRuns.slice(1).map((r, idx) => (r.start + r.end) / 2 - (activeRuns[idx].start + activeRuns[idx].end) / 2);
  const normalStep = median(stepEstimates) || Math.max(22, median(activeRuns.map((r) => r.end - r.start)) * 2);

  return activeRuns
    .map((run, index) => {
      const center = (run.start + run.end) / 2;
      const top =
        index === 0
          ? Math.max(yStart, Math.floor(Math.min(run.start - 4, center - normalStep / 2)))
          : Math.floor((activeRuns[index - 1].end + run.start) / 2);
      const bottom =
        index === activeRuns.length - 1
          ? Math.min(yEnd, Math.ceil(Math.max(run.end + 4, center + normalStep / 2)))
          : Math.ceil((run.end + activeRuns[index + 1].start) / 2);
      return { top, bottom };
    })
    .filter((band) => band.bottom - band.top >= 12);
}

function bandHasColumnInk(
  gray: Uint8Array,
  width: number,
  band: RowBand,
  columns: { username: { left: number; right: number }; clientPL: { left: number; right: number } },
) {
  const y0 = Math.max(0, band.top + 3);
  const y1 = Math.max(y0, band.bottom - 3);
  if (y1 <= y0) return false;
  let darkPixels = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = columns.username.left + 2; x < columns.username.right - 2; x += 2) {
      if (gray[y * width + x] < 180) darkPixels += 1;
    }
    for (let x = columns.clientPL.left + 2; x < columns.clientPL.right - 2; x += 2) {
      if (gray[y * width + x] < 180) darkPixels += 1;
    }
  }
  return darkPixels >= 6;
}

/**
 * Detect data row bands using horizontal grid lines + ink projection + word anchor fallback.
 */
// Dark username badges remain distinct even when resizing blurs the grid lines.
function usernameBadgeBands(gray: Uint8Array, width: number, left: number, right: number, start: number, end: number): RowBand[] {
  const spans: RowBand[] = [];
  const span = right - left;
  let top = start;
  for (let y = start; y <= end; y++) {
    let dark = 0;
    if (y < end) {
      for (let x = left; x < right; x++) {
        if (gray[y * width + x] < 135) dark++;
      }
    }
    if (dark >= span * 0.09 && dark < span * 0.95) continue;
    if (y - top >= 8) spans.push({ top, bottom: y });
    top = y + 1;
  }
  if (spans.length < 2) return [];
  const height = median(spans.map(b => b.bottom - b.top));
  const centers = spans.map(b => (b.top + b.bottom) / 2);
  const gaps = centers.slice(1).map((center, i) => center - centers[i]);
  // Keep the standard detector for irregular layouts or a missing badge.
  if (spans.some(b => Math.abs(b.bottom - b.top - height) > height * 0.35) ||
      gaps.some(g => g < height * 1.05 || g > height * 1.95) ||
      spans[0].top - start > height || end - spans[spans.length - 1].bottom > height) return [];
  const step = median(gaps);
  return centers.map((center, i) => ({
    usernameBadge: true,
    top: Math.max(start, Math.round(center - (gaps[i - 1] ?? step) / 2)),
    bottom: Math.min(end, Math.round(center + (gaps[i] ?? step) / 2)),
  }));
}

export function detectDataRowBands(input: {
  gray: Uint8Array;
  width: number;
  height: number;
  horizontalRules: number[];
  headerBottom: number;
  columns: { username: { left: number; right: number }; clientPL: { left: number; right: number } };
  words: OcrWord[];
  tableTop?: number;
  tableBottom?: number;
}): RowBand[] {
  const minTop = Math.max(
    input.headerBottom > 0 ? input.headerBottom + 1 : 0,
    Math.round((input.tableTop ?? 0) * input.height),
  );
  const maxBottom = Math.min(input.height, Math.round((input.tableBottom ?? 1) * input.height));
  if (maxBottom - minTop < 14) return [];
  if (!input.headerBottom) {
    const { left, right } = input.columns.username;
    const badges = usernameBadgeBands(input.gray, input.width, left, right, minTop, maxBottom);
    if (badges.length) return badges.slice(0, 1000);
  }

  // Candidate 1: Horizontal grid/zebra lines.
  const rules = input.horizontalRules.filter((y) => y >= minTop - 2 && y < maxBottom - 2);
  let ruleBands: RowBand[] = [];
  if (rules.length >= 2) {
    const boundaries = [...rules];
    if (boundaries[0] - minTop > 16 && bandHasColumnInk(input.gray, input.width, { top: minTop, bottom: boundaries[0] }, input.columns)) {
      boundaries.unshift(minTop);
    }
    if (maxBottom - boundaries[boundaries.length - 1] > 16 && bandHasColumnInk(input.gray, input.width, { top: boundaries[boundaries.length - 1], bottom: maxBottom }, input.columns)) {
      boundaries.push(maxBottom);
    }

    const rawBands = boundaries
      .slice(0, -1)
      .map((top, index) => ({ top, bottom: boundaries[index + 1] }))
      .filter((band) => band.bottom - band.top >= 12);

    const heights = rawBands.map((b) => b.bottom - b.top);
    const medHeight = median(heights);
    if (medHeight >= 14 && medHeight <= 140) {
      for (const band of rawBands) {
        // Split oversized bands (e.g. missed border line between two rows) via ink projection.
        if (band.bottom - band.top > medHeight * (input.headerBottom ? 2.1 : 1.7)) {
          const split = segmentBandsByInkProjection(
            input.gray,
            input.width,
            band.top,
            band.bottom,
            input.columns.username,
            input.columns.clientPL,
          );
          if (split.length > 1) ruleBands.push(...split);
          else if (bandHasColumnInk(input.gray, input.width, band, input.columns)) ruleBands.push(band);
        } else {
          ruleBands.push(band);
        }
      }
    }
  }

  // Filter out empty trailing whitespace bands from ruleBands.
  if (ruleBands.length > 0) {
    const projected = segmentBandsByInkProjection(
      input.gray,
      input.width,
      minTop,
      maxBottom,
      input.columns.username,
      input.columns.clientPL,
    );
    if (projected.length > ruleBands.length * 1.3 && ruleBands.length < 3) {
      ruleBands = projected;
    }
  } else {
    ruleBands = segmentBandsByInkProjection(
      input.gray,
      input.width,
      minTop,
      maxBottom,
      input.columns.username,
      input.columns.clientPL,
    );
  }

  if (ruleBands.length > 0) return ruleBands.slice(0, 1000);

  // Fallback: Word anchors inside either User Name or Client(P/L) columns.
  const anchors = input.words
    .filter((word) => {
      const cx = word.left + word.width / 2;
      const inUser = cx >= input.columns.username.left && cx <= input.columns.username.right && /[a-z0-9]/i.test(word.text);
      const inPL = cx >= input.columns.clientPL.left && cx <= input.columns.clientPL.right && /\d/.test(word.text);
      return word.top >= minTop && word.top + word.height <= maxBottom && (inUser || inPL);
    })
    .sort((a, b) => a.top - b.top);

  if (!anchors.length) return [];
  const groups: OcrWord[][] = [];
  for (const word of anchors) {
    const last = groups[groups.length - 1];
    const cy = word.top + word.height / 2;
    const lastCenter = last ? last.reduce((s, item) => s + item.top + item.height / 2, 0) / last.length : 0;
    if (last && Math.abs(cy - lastCenter) <= Math.max(8, word.height * 0.75)) last.push(word);
    else groups.push([word]);
  }
  const centers = groups.map((g) => g.reduce((s, w) => s + w.top + w.height / 2, 0) / g.length);
  const steps = centers.slice(1).map((c, idx) => c - centers[idx]).filter((s) => s > 0);
  const step = median(steps) || median(groups.flatMap((g) => g.map((w) => w.height))) * 2 || 28;
  return centers
    .map((center, index) => ({
      top: Math.max(minTop, Math.floor(index === 0 ? center - step / 2 : (centers[index - 1] + center) / 2)),
      bottom: Math.min(maxBottom, Math.ceil(index === centers.length - 1 ? center + step / 2 : (center + centers[index + 1]) / 2)),
    }))
    .filter((b) => b.bottom - b.top >= 12)
    .slice(0, 1000);
}

export function normalizeRowBox(
  band: RowBand,
  columns: { username: { left: number; right: number }; clientPL: { left: number; right: number } },
  imageWidth: number,
  imageHeight: number,
): NormalizedRowBox {
  const safeW = Math.max(1, imageWidth);
  const safeH = Math.max(1, imageHeight);
  return {
    top: Number((band.top / safeH).toFixed(5)),
    bottom: Number((band.bottom / safeH).toFixed(5)),
    usernameLeft: Number((columns.username.left / safeW).toFixed(5)),
    usernameRight: Number((columns.username.right / safeW).toFixed(5)),
    clientPLLeft: Number((columns.clientPL.left / safeW).toFixed(5)),
    clientPLRight: Number((columns.clientPL.right / safeW).toFixed(5)),
  };
}
