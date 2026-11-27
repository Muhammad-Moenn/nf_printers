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

    const response = await fetch(fileUrl, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new DesignReferenceError();
    const bytes = await readBoundedFile(response);
    const hint = hintsByKey.get(key);
    const name = sanitizeDesignFileName(hint?.name ?? key.split("/").pop() ?? "design");
    const mimeType = normalizeDesignFileMimeType(hint?.type ?? "") ??
      normalizeDesignFileMimeType(response.headers.get("content-type") ?? "") ??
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
