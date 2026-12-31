import { describe, expect, it } from "vitest";

import {
  isStorageSizeError,
  storageUploadErrorMessage,
} from "@/lib/api/storage-upload-error";

describe("storage upload errors", () => {
  it("recognizes provider-specific oversized-object responses", () => {
    expect(isStorageSizeError({ status: 413 })).toBe(true);
    expect(isStorageSizeError({ statusCode: "413" })).toBe(true);
    expect(
      isStorageSizeError({
        message: "The object exceeded the maximum allowed size",
      }),
    ).toBe(true);
    expect(
      isStorageSizeError({ message: "The file size limit has been reached" }),
    ).toBe(true);
    expect(
      isStorageSizeError({ status: 500, message: "upstream unavailable" }),
    ).toBe(false);
  });

  it("turns size failures into an actionable limit message", () => {
    expect(
      storageUploadErrorMessage(
        { message: "Payload too large" },
        "Upload failed",
        "2 MB",
      ),
    ).toBe("File is too large (max 2 MB)");
    expect(
      storageUploadErrorMessage(
        { message: "row-level security violation" },
        "Upload failed",
        "512 KB",
      ),
    ).toBe("row-level security violation");
    expect(storageUploadErrorMessage(null, "Upload failed", "2 MB")).toBe(
      "Upload failed",
    );
  });
});
