import "server-only";

import { UTApi } from "uploadthing/server";

import type { DesignFileMimeType } from "@/lib/ai/requirements/design-file";
import type { RequirementDesignFile } from "@/lib/ai/requirements/schema";
import {
  hasValidDesignFileSignature,
  inferDesignFileMimeType,
  isDesignFileSizeAllowed,
  normalizeDesignFileMimeType,
  sanitizeDesignFileName,
} from "@/lib/ai/requirements/design-file";
import { prisma } from "@/lib/prisma";

const utapi = new UTApi();

export class DesignReferenceError extends Error {
  constructor() {
    super("The selected design file cannot be analyzed.");
    this.name = "DesignReferenceError";
  }
}

function isUploadThingUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      (url.hostname === "utfs.io" || url.hostname.endsWith(".ufs.sh"));
  } catch {
    return false;
  }
}

function mimeFromFileName(name: string) {
  const extension = name.split(".").pop()?.toLowerCase();
  if (extension === "pdf") return "application/pdf";
  if (extension === "png") return "image/png";
  if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
  return null;
}

async function readBoundedFile(response: Response) {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > 10 * 1024 * 1024) {
    throw new DesignReferenceError();
  }
  if (!response.body) throw new DesignReferenceError();

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 10 * 1024 * 1024) {
      await reader.cancel();
      throw new DesignReferenceError();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

const DESIGN_FILE_FETCH_TIMEOUT_MS = 30_000;
const DESIGN_FILE_FETCH_ATTEMPTS = 2;
const DESIGN_FILE_FETCH_RETRY_DELAY_MS = 750;

/** Raised when a stored design file cannot be fetched from UploadThing. */
export class DesignFileUnavailableError extends Error {
  constructor(cause?: unknown) {
    super("The design file could not be loaded.", { cause });
    this.name = "DesignFileUnavailableError";
  }
}

async function downloadDesignFile(fileUrl: string) {
  let lastError: unknown;
  for (let attempt = 1; attempt <= DESIGN_FILE_FETCH_ATTEMPTS; attempt += 1) {
    const startedAt = Date.now();
    try {
      const response = await fetch(fileUrl, {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(DESIGN_FILE_FETCH_TIMEOUT_MS),
      });
      if (!response.ok) throw new DesignReferenceError();
      const contentType = response.headers.get("content-type");
      const bytes = await readBoundedFile(response);
      return { bytes, contentType };
    } catch (error) {
      if (error instanceof DesignReferenceError) throw error;
      lastError = error;
      console.warn("Design file download failed.", {
        attempt,
        maxAttempts: DESIGN_FILE_FETCH_ATTEMPTS,
        durationMs: Date.now() - startedAt,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      if (attempt < DESIGN_FILE_FETCH_ATTEMPTS) {
        await new Promise((resolve) =>
          setTimeout(resolve, DESIGN_FILE_FETCH_RETRY_DELAY_MS),
        );
      }
    }
  }
  throw new DesignFileUnavailableError(lastError);
}

type DesignMetadataHint = { key: string; name?: string; type?: string };

/** Reads existing, owner-scoped UploadThing files for Gemini without uploading duplicates. */
export async function readOwnedDesignFiles(
  keys: readonly string[],
  userId: string,
  metadataHints: readonly DesignMetadataHint[] = [],
) {
  if (keys.length > 3 || new Set(keys).size !== keys.length) {
    throw new DesignReferenceError();
  }

  if (keys.length === 0) return [];
  const [designs, temporaryUploads] = await Promise.all([
    prisma.designs.findMany({
      where: { key: { in: [...keys] }, userId },
      select: { url: true, key: true, size: true },
    }),
    prisma.uploadedFile.findMany({
      where: { key: { in: [...keys] }, userId },
      select: { key: true },
    }),
  ]);
  const designsByKey = new Map(designs.map((design) => [design.key, design]));
  const uploadsByKey = new Map(temporaryUploads.map((file) => [file.key, file]));
  if (keys.some((key) => !designsByKey.has(key) && !uploadsByKey.has(key))) {
    throw new DesignReferenceError();
  }
  const keysNeedingUrls = keys.filter((key) => !designsByKey.get(key)?.url);
  const uploadedUrls = keysNeedingUrls.length
    ? (await utapi.getFileUrls([...keysNeedingUrls])).data
    : [];
  const urlsByKey = new Map(uploadedUrls.map((file) => [file.key, file.url]));
  const hintsByKey = new Map(metadataHints.map((file) => [file.key, file]));

  const files = await Promise.all(keys.map(async (key) => {
    const design = designsByKey.get(key);
    const fileUrl = design?.url ?? urlsByKey.get(key);
    if (!fileUrl || !isUploadThingUrl(fileUrl)) throw new DesignReferenceError();

    const { bytes, contentType } = await downloadDesignFile(fileUrl);
    const hint = hintsByKey.get(key);
    const name = sanitizeDesignFileName(hint?.name ?? key.split("/").pop() ?? "design");
    const mimeType = normalizeDesignFileMimeType(hint?.type ?? "") ??
      normalizeDesignFileMimeType(contentType ?? "") ??
      inferDesignFileMimeType(name) ?? mimeFromFileName(name);
    if (
      !mimeType ||
      !isDesignFileSizeAllowed(bytes.byteLength) ||
      !hasValidDesignFileSignature(bytes, mimeType)
    ) {
      throw new DesignReferenceError();
    }

    return {
      key,
      bytes,
      mimeType: mimeType as DesignFileMimeType,
      metadata: {
        name,
        mimeType,
        size: bytes.byteLength,
      } satisfies RequirementDesignFile,
    };
  }));

  if (files.reduce((total, file) => total + file.bytes.byteLength, 0) > 10 * 1024 * 1024) {
    throw new DesignReferenceError();
  }

  return files;
}
