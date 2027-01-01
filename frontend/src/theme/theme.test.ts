import { describe, expect, it } from "vitest";
import { decomposeColor, getContrastRatio, recomposeColor } from "@mui/material/styles";
import { darkTheme, surfaceColors } from "./theme";

/** WCAG 2.1 AA minimum for normal-size text. */
const AA = 4.5;

/** The color a translucent tint produces once composited over an opaque surface. */
const tintedSurface = (surface: string, tint: string, opacity: number) => {
  const base = decomposeColor(surface).values;
  const overlay = decomposeColor(tint).values;
  const values = base.map((channel, index) => Math.round(channel * (1 - opacity) + overlay[index] * opacity));
  return recomposeColor({ type: "rgb", values: values as [number, number, number] });
};

describe("dark theme contrast (WCAG 2.1 AA)", () => {
  it("keeps informational text readable on every surface", () => {
    const { palette } = darkTheme;
    const foregrounds = {
      "text.primary": palette.text.primary,
      "text.secondary": palette.text.secondary,
      "text.disabled": palette.text.disabled,
      "primary.main": palette.primary.main,
      "success.main": palette.success.main,
      "warning.main": palette.warning.main,
      "error.main": palette.error.main,
    };

    for (const [surfaceName, surface] of Object.entries(surfaceColors)) {
      for (const [name, color] of Object.entries(foregrounds)) {
        expect(getContrastRatio(color, surface), `${name} on ${surfaceName}`).toBeGreaterThanOrEqual(AA);
      }
    }
  });

  it("keeps status chip text readable on the chip's own tinted background", () => {
    const { palette } = darkTheme;
    // Chips fill with 15% of the status color. Red text only reaches 4.06:1 on that tint over a card, so error chips use the lighter rose.
    const chips = [
      { name: "success.main", text: palette.success.main, tint: palette.success.main },
      { name: "warning.main", text: palette.warning.main, tint: palette.warning.main },
      { name: "error.light", text: palette.error.light, tint: palette.error.main },
    ];

    for (const [surfaceName, surface] of Object.entries(surfaceColors)) {
      for (const { name, text, tint } of chips) {
        expect(getContrastRatio(text, tintedSurface(surface, tint, 0.15)), `${name} chip on ${surfaceName}`).toBeGreaterThanOrEqual(AA);
      }
    }
  });

  it("uses legible text on every filled palette color", () => {
    for (const color of ["primary", "secondary", "success", "warning", "error", "info"] as const) {
      const { main, contrastText } = darkTheme.palette[color];
      expect(getContrastRatio(contrastText, main), `${color} contrast text`).toBeGreaterThanOrEqual(AA);
    }
  });

  it("keeps primary button text readable across the resting and hover gradients", () => {
    const { primary, secondary } = darkTheme.palette;
    for (const [name, background] of Object.entries({
      "primary.main": primary.main,
      "secondary.main": secondary.main,
      "primary.light": primary.light,
      "secondary.light": secondary.light,
    })) {
      expect(getContrastRatio(primary.contrastText, background), name).toBeGreaterThanOrEqual(AA);
    }
  });
});
