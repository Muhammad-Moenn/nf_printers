export const MAX_DESIGN_FILE_BYTES = 10 * 1024 * 1024;

export const DESIGN_FILE_MIME_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
] as const;

export type DesignFileMimeType = (typeof DESIGN_FILE_MIME_TYPES)[number];

export const DESIGN_FILE_EXTENSIONS: Record<
  DesignFileMimeType,
  readonly string[]
> = {
  "application/pdf": ["pdf"],
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg"],
};

export const DESIGN_FILE_ACCEPT = [
  ...DESIGN_FILE_MIME_TYPES,
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
].join(",");

const MIME_ALIASES: Record<string, DesignFileMimeType> = {
  "image/jpg": "image/jpeg",
  "image/pjpeg": "image/jpeg",
};

export function normalizeDesignFileMimeType(
  value: string,
): DesignFileMimeType | null {
  const normalized = value.trim().toLowerCase();
  if (normalized in MIME_ALIASES) return MIME_ALIASES[normalized];
  return DESIGN_FILE_MIME_TYPES.find((mime) => mime === normalized) ?? null;
}

export function inferDesignFileMimeType(fileName: string): DesignFileMimeType | null {
  const extension = designFileExtension(fileName);
  if (extension === "pdf") return "application/pdf";
  if (extension === "png") return "image/png";
  if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
  return null;
}

export function designFileExtension(fileName: string) {
  const base = fileName.split(/[\\/]/).pop()?.trim() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

export function hasMatchingDesignFileExtension(
  fileName: string,
  mimeType: DesignFileMimeType,
) {
  return DESIGN_FILE_EXTENSIONS[mimeType].includes(designFileExtension(fileName));
}

export function isDesignFileSizeAllowed(size: number) {
  return Number.isInteger(size) && size > 0 && size <= MAX_DESIGN_FILE_BYTES;
}

/**
 * Keeps only a safe display/storage name. The extension is preserved so the
 * stored reference stays recognizable, but every other character is restricted
 * to a conservative ASCII set.
 */
export function sanitizeDesignFileName(fileName: string) {
  const base = fileName.split(/[\\/]/).pop()?.trim() ?? "";
  const dot = base.lastIndexOf(".");
  const rawStem = dot > 0 ? base.slice(0, dot) : base;
  const rawExtension = dot > 0 ? base.slice(dot + 1) : "";

  const stem =
    rawStem
      .replace(/[^A-Za-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "design";
  const extension = rawExtension
    .replace(/[^A-Za-z0-9]+/g, "")
    .toLowerCase()
    .slice(0, 8);

  return extension ? `${stem}.${extension}` : stem;
}

/**
 * Magic-byte check so a renamed executable or mismatched file cannot pass the
 * MIME and extension checks. Works on both server and client byte arrays.
 */
export function hasValidDesignFileSignature(
  bytes: Uint8Array,
  mimeType: DesignFileMimeType,
) {
  if (mimeType === "application/pdf") {
    return (
      bytes.length >= 5 &&
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46 &&
      bytes[4] === 0x2d
    );
  }

  if (mimeType === "image/png") {
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    return (
      bytes.length >= signature.length &&
      signature.every((value, index) => bytes[index] === value)
    );
  }

  if (mimeType === "image/jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }

  return false;
}

export type DesignFileSelectionResult =
  | { success: true; mimeType: DesignFileMimeType }
  | { success: false; reason: "type" | "extension" | "size" };

/** Client-side pre-check. The server repeats every check authoritatively. */
export function validateDesignFileSelection(file: {
  name: string;
  type: string;
  size: number;
}): DesignFileSelectionResult {
  const mimeType = normalizeDesignFileMimeType(file.type) ?? inferDesignFileMimeType(file.name);
  if (!mimeType) return { success: false, reason: "type" };
  if (!hasMatchingDesignFileExtension(file.name, mimeType)) {
    return { success: false, reason: "extension" };
  }
  if (!isDesignFileSizeAllowed(file.size)) {
    return { success: false, reason: "size" };
  }
  return { success: true, mimeType };
}
