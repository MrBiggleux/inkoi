import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, PRESETS, pairedTheme, parseTheme, themeToCssVars } from "./tokens";

describe("themeToCssVars", () => {
  it("convertit les couleurs en kebab-case", () => {
    const vars = themeToCssVars(DEFAULT_THEME);
    expect(vars["--color-surface-alt"]).toBe(DEFAULT_THEME.colors.surfaceAlt);
    expect(vars["--color-accent-text"]).toBe(DEFAULT_THEME.colors.accentText);
  });

  it("désactive les animations quand motion.enabled est faux", () => {
    const vars = themeToCssVars({ ...DEFAULT_THEME, motion: { enabled: false, duration: 1 } });
    expect(vars["--motion-duration"]).toBe("0ms");
  });

  it("applique l'échelle de densité", () => {
    expect(themeToCssVars({ ...DEFAULT_THEME, density: "spacious" })["--space"]).toBe("10px");
  });
});

describe("parseTheme", () => {
  it("complète un thème partiel avec les valeurs par défaut", () => {
    const theme = parseTheme({ name: "Perso", colors: { accent: "#ff0066" } });
    expect(theme.name).toBe("Perso");
    expect(theme.colors.accent).toBe("#ff0066");
    expect(theme.colors.bg).toBe(DEFAULT_THEME.colors.bg);
    expect(theme.layout).toEqual(DEFAULT_THEME.layout);
  });

  it("complète un ancien thème à partir de son préréglage", () => {
    const theme = parseTheme({ id: "papier", colors: { accent: "#123456" } });
    expect(theme.colors.hover).toBe(PRESETS.find((p) => p.id === "papier")!.colors.hover);
    expect(theme.colors.accent).toBe("#123456");
  });

  it("ignore les types invalides et les clés inconnues", () => {
    const theme = parseTheme({ typography: { baseSize: "énorme" }, hack: true });
    expect(theme.typography.baseSize).toBe(DEFAULT_THEME.typography.baseSize);
    expect("hack" in theme).toBe(false);
  });

  it("préserve tous les préréglages à l'identique", () => {
    for (const preset of PRESETS) expect(parseTheme(preset)).toEqual(preset);
  });
});

describe("pairedTheme", () => {
  it("associe chaque préréglage à un préréglage de luminosité opposée", () => {
    for (const preset of PRESETS) expect(pairedTheme(preset).dark).toBe(!preset.dark);
  });
});
