export type AllowedReceiptMime = "image/jpeg" | "image/png" | "image/webp";

export interface PreparedReceiptImage {
  name: string;
  dataUrl: string;
  base64: string;
  mimeType: AllowedReceiptMime;
  originalBytes: number;
  processedBytes: number;
  width: number;
  height: number;
  rotation: number;
}

const MAX_INPUT_BYTES = 15 * 1024 * 1024;
const MAX_OUTPUT_BASE64_LEN = 5_400_000;
const MAX_DIMENSION = 1600;
const KEEP_ORIGINAL_PNG_LIMIT = 450 * 1024;

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function normalizeReceiptMime(raw: string): AllowedReceiptMime | null {
  const lower = raw.toLowerCase();
  if (lower === "image/jpeg" || lower === "image/jpg") return "image/jpeg";
  if (lower === "image/png") return "image/png";
  if (lower === "image/webp") return "image/webp";
  return null;
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Không đọc được ảnh đã chọn."));
    reader.readAsDataURL(file);
  });
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Không giải mã được định dạng ảnh."));
    img.src = src;
  });
}

function estimateBase64Bytes(base64: string): number {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

function renderToCanvas(
  img: HTMLImageElement,
  rotationDeg: number,
  targetMime: AllowedReceiptMime,
  quality: number,
): {
  dataUrl: string;
  base64: string;
  mimeType: AllowedReceiptMime;
  width: number;
  height: number;
} {
  const normalizedRot = ((rotationDeg % 360) + 360) % 360;
  const swap = normalizedRot === 90 || normalizedRot === 270;
  const srcW = img.naturalWidth || img.width || 1;
  const srcH = img.naturalHeight || img.height || 1;

  const scale = Math.min(1, MAX_DIMENSION / Math.max(srcW, srcH));
  const drawW = Math.max(1, Math.round(srcW * scale));
  const drawH = Math.max(1, Math.round(srcH * scale));
  const outW = swap ? drawH : drawW;
  const outH = swap ? drawW : drawH;

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Trình duyệt không hỗ trợ xử lý ảnh.");

  if (targetMime === "image/jpeg") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outW, outH);
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.translate(outW / 2, outH / 2);
  ctx.rotate((normalizedRot * Math.PI) / 180);
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);

  let mimeType: AllowedReceiptMime = targetMime;
  let dataUrl = canvas.toDataURL(mimeType, quality);
  if (mimeType === "image/webp" && !dataUrl.startsWith("data:image/webp")) {
    mimeType = "image/jpeg";
    dataUrl = canvas.toDataURL(mimeType, quality);
  }
  const base64 = dataUrl.split(",")[1] ?? "";
  return { dataUrl, base64, mimeType, width: outW, height: outH };
}

export async function prepareReceiptImage(
  file: File,
  rotationDeg = 0,
): Promise<PreparedReceiptImage> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Vui lòng chọn tệp ảnh hợp lệ (JPEG, PNG hoặc WebP).");
  }
  if (file.size > MAX_INPUT_BYTES) {
    throw new Error("Ảnh quá lớn (tối đa 15 MB).");
  }

  const normalizedMime = normalizeReceiptMime(file.type);
  const rawDataUrl = await readAsDataUrl(file);
  const rawBase64 = rawDataUrl.split(",")[1] ?? "";

  try {
    const img = await loadHtmlImage(rawDataUrl);
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    const needsRotate = ((rotationDeg % 360) + 360) % 360 !== 0;
    const isSmallCrispPng =
      normalizedMime === "image/png" &&
      !needsRotate &&
      file.size <= KEEP_ORIGINAL_PNG_LIMIT &&
      Math.max(srcW, srcH) <= MAX_DIMENSION &&
      rawBase64.length <= MAX_OUTPUT_BASE64_LEN;

    if (isSmallCrispPng) {
      return {
        name: file.name || "hoa-don.png",
        dataUrl: rawDataUrl,
        base64: rawBase64,
        mimeType: "image/png",
        originalBytes: file.size,
        processedBytes: file.size,
        width: srcW,
        height: srcH,
        rotation: 0,
      };
    }

    let rendered = renderToCanvas(img, rotationDeg, "image/jpeg", 0.86);
    if (rendered.base64.length > MAX_OUTPUT_BASE64_LEN) {
      rendered = renderToCanvas(img, rotationDeg, "image/jpeg", 0.72);
    }
    if (rendered.base64.length > MAX_OUTPUT_BASE64_LEN) {
      throw new Error("Ảnh sau khi nén vẫn vượt giới hạn 4 MB.");
    }

    return {
      name: file.name || "hoa-don.jpg",
      dataUrl: rendered.dataUrl,
      base64: rendered.base64,
      mimeType: rendered.mimeType,
      originalBytes: file.size,
      processedBytes: estimateBase64Bytes(rendered.base64),
      width: rendered.width,
      height: rendered.height,
      rotation: ((rotationDeg % 360) + 360) % 360,
    };
  } catch (err) {
    if (
      normalizedMime &&
      rotationDeg === 0 &&
      rawBase64.length >= 4 &&
      rawBase64.length <= MAX_OUTPUT_BASE64_LEN
    ) {
      return {
        name: file.name || "hoa-don",
        dataUrl: rawDataUrl,
        base64: rawBase64,
        mimeType: normalizedMime,
        originalBytes: file.size,
        processedBytes: file.size,
        width: 0,
        height: 0,
        rotation: 0,
      };
    }
    throw err instanceof Error
      ? err
      : new Error("Không xử lý được ảnh hóa đơn.");
  }
}
