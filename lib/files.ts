import { ACCEPTED_FILE_EXTENSIONS } from "./constants";
import { formatBytes, getFileExtension, looksBinary } from "./utils";

export interface FileValidation {
  ok: boolean;
  error?: string;
}

export function validateLogFile(file: File, maxFileSizeMb: number): FileValidation {
  const extension = getFileExtension(file.name);
  const mime = (file.type || "").toLowerCase();
  const extensionAccepted = (ACCEPTED_FILE_EXTENSIONS as readonly string[]).includes(extension);
  const mimeAccepted =
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "application/xml" ||
    mime === "application/x-yaml" ||
    mime === "application/yaml" ||
    mime === "application/octet-stream";

  if (!extensionAccepted && !mimeAccepted) {
    return {
      ok: false,
      error: `${file.name}: unsupported file type. Use a text-based log (${ACCEPTED_FILE_EXTENSIONS.slice(0, 6).join(", ")}, and similar).`,
    };
  }

  const maxBytes = maxFileSizeMb * 1024 * 1024;
  if (file.size > maxBytes) {
    return {
      ok: false,
      error: `${file.name}: ${formatBytes(file.size)} exceeds the ${maxFileSizeMb} MB per-file limit.`,
    };
  }
  if (file.size === 0) {
    return { ok: false, error: `${file.name}: the file is empty.` };
  }
  return { ok: true };
}

export async function readLogFile(file: File): Promise<{ ok: true; content: string; name: string } | { ok: false; error: string }> {
  let content: string;
  try {
    content = await file.text();
  } catch {
    return { ok: false, error: `${file.name}: the file could not be read.` };
  }

  content = content.replace(/^\uFEFF/, "");
  if (!content.trim()) {
    return { ok: false, error: `${file.name}: the file contains no readable text.` };
  }
  if (looksBinary(content)) {
    return {
      ok: false,
      error: `${file.name}: this looks like a binary file. DevProof only accepts text logs and never executes files.`,
    };
  }

  return { ok: true, content, name: file.name.slice(0, 120) };
}
