export interface StorageUploadErrorLike {
  message?: unknown;
  status?: unknown;
  statusCode?: unknown;
}

/** Storage providers do not share one oversized-object error shape. */
export function isStorageSizeError(
  error: StorageUploadErrorLike | null | undefined,
): boolean {
  if (!error) return false;
  if (Number(error.status ?? error.statusCode) === 413) return true;
  if (typeof error.message !== "string") return false;

  return /maximum allowed size|file size limit|entity too large|payload too large|exceeded.{0,40}maximum.{0,40}size/i.test(
    error.message,
  );
}

export function storageUploadErrorMessage(
  error: StorageUploadErrorLike | null | undefined,
  fallback: string,
  maxSize: string,
): string {
  if (isStorageSizeError(error)) return `File is too large (max ${maxSize})`;
  if (typeof error?.message === "string" && error.message) return error.message;

  return fallback;
}
