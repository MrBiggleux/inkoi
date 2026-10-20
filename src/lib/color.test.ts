import { describe, expect, it } from "vitest";
import { formatColor, hsvaToRgba, parseColor, rgbaToHsva } from "./color";

describe("couleurs", () => {
  it("lit les formats hexadécimaux et rgba", () => {
    expect(parseColor("#7c5cff")).toEqual({ r: 124, g: 92, b: 255, a: 1 });
    expect(parseColor("#fff")).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor("#00000080")).toEqual({ r: 0, g: 0, b: 0, a: 0.5 });
    expect(parseColor("rgba(124, 92, 255, 0.28)")).toEqual({ r: 124, g: 92, b: 255, a: 0.28 });
    expect(parseColor("rgb(10 20 30 / 50%)")).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseColor("pas une couleur")).toBeNull();
  });

  it("écrit #rrggbb si opaque, rgba sinon", () => {
    expect(formatColor({ r: 124, g: 92, b: 255, a: 1 })).toBe("#7c5cff");
    expect(formatColor({ r: 124, g: 92, b: 255, a: 0.28 })).toBe("rgba(124, 92, 255, 0.28)");
  });

  it("aller-retour RVB ↔ TSV sans perte", () => {
    for (const hex of ["#7c5cff", "#21a366", "#eb5757", "#000000", "#ffffff", "#808080"]) {
      const rgba = parseColor(hex)!;
      expect(formatColor(hsvaToRgba(rgbaToHsva(rgba)))).toBe(hex);
    }
  });
});
