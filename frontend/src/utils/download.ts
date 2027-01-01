const REVOKE_DELAY_MS = 1000;

/** Saves a blob as a file download without leaking the temporary object URL. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  // Some browsers ignore clicks on links that are not part of the document.
  document.body.appendChild(link);
  link.click();
  link.remove();
  // The download has started well before this fires; releasing the URL frees the blob from memory.
  window.setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}
