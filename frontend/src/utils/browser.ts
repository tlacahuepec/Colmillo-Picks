/** Isolated so tests can replace a full page reload, which jsdom cannot perform. */
export function reloadPage(): void {
  window.location.reload();
}
