import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveBlob } from "./download";

describe("saveBlob", () => {
  const createObjectURL = vi.fn(() => "blob:report");
  const revokeObjectURL = vi.fn();
  let click: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(URL, "createObjectURL", { value: createObjectURL, configurable: true, writable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: revokeObjectURL, configurable: true, writable: true });
    click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
  });

  it("starts a download with the given file name and cleans up its helper link", () => {
    let downloadName: string | null = null;
    let attachedWhenClicked = false;
    click.mockImplementation(function (this: HTMLAnchorElement) {
      downloadName = this.getAttribute("download");
      attachedWhenClicked = document.body.contains(this);
    });

    saveBlob(new Blob(["data"]), "report.zip");

    expect(click).toHaveBeenCalledTimes(1);
    expect(downloadName).toBe("report.zip");
    // Firefox only honours the click on a link that is part of the document.
    expect(attachedWhenClicked).toBe(true);
    expect(document.querySelector("a[download]")).toBeNull();
  });

  it("releases the object URL once the browser has had time to start the download", () => {
    saveBlob(new Blob(["data"]), "report.zip");
    expect(revokeObjectURL).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1000);

    expect(revokeObjectURL).toHaveBeenCalledWith("blob:report");
  });
});
