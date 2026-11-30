// Save helpers over the shell bridge: the desktop has no `<a download>` in a
// page — the share card PNG goes to Downloads (`save_to_downloads`); the
// sessions CSV opens the OS save dialog first (`save_file_as`, default folder
// = Desktop) so the operator picks the landing spot. Path sanitization lives
// in the shell, not here. The bridge function is injected (transport invoke)
// so this package carries no @tauri-apps dependency; the viewer's transport
// maps the same two commands to browser downloads (local-viewer-plan §3).

import type { TransportInvoke } from "../transport/types";

export type SaveResult =
  | { status: "saved"; path: string }
  | { status: "cancelled" }
  | { status: "failed" };

/** UTF-8 text → OS save dialog (default Desktop); cancel is not an error. */
export async function saveTextAs(
  invoke: TransportInvoke,
  filename: string,
  text: string,
): Promise<SaveResult> {
  try {
    const path = await invoke<string | null>("save_file_as", {
      filename,
      contents: Array.from(new TextEncoder().encode(text)),
    });

    return path === null ? { status: "cancelled" } : { status: "saved", path };
  } catch {
    return { status: "failed" };
  }
}

/** A `data:image/png` URL (the share card export) → Downloads. */
export async function savePngDataUrlToDownloads(
  invoke: TransportInvoke,
  dataUrl: string,
  filename: string,
): Promise<string> {
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return await invoke<string>("save_to_downloads", {
    filename,
    contents: Array.from(bytes),
  });
}
