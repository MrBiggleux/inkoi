import { describe, expect, it } from "vitest";
import { formatDay, parseNaturalDate } from "./naturalDate";

// Mercredi 21 octobre 2026, 10 h 15.
const NOW = new Date(2026, 9, 21, 10, 15);
const parse = (s: string) => parseNaturalDate(s, NOW);

describe("dates en langage naturel", () => {
  it("jours relatifs, avec ou sans heure", () => {
    expect(parse("demain 9h")).toEqual({ date: "2026-10-22", time: "09:00" });
    expect(parse("Aujourd’hui à 14:30")).toEqual({ date: "2026-10-21", time: "14:30" });
    expect(parse("après-demain")).toEqual({ date: "2026-10-23", time: null });
    expect(parse("hier")).toEqual({ date: "2026-10-20", time: null });
    expect(parse("dans 3 jours")).toEqual({ date: "2026-10-24", time: null });
    expect(parse("dans 2 semaines midi")).toEqual({ date: "2026-11-04", time: "12:00" });
  });

  it("jours de la semaine : la prochaine occurrence", () => {
    expect(parse("lundi")).toEqual({ date: "2026-10-26", time: null });
    expect(parse("vendredi 18h")).toEqual({ date: "2026-10-23", time: "18:00" });
    expect(parse("mercredi")).toEqual({ date: "2026-10-28", time: null });
  });

  it("dates numériques et nommées", () => {
    expect(parse("25/12")).toEqual({ date: "2026-12-25", time: null });
    expect(parse("5 janv.")).toEqual({ date: "2027-01-05", time: null });
    expect(parse("1er mars 2027 à 9h30")).toEqual({ date: "2027-03-01", time: "09:30" });
    expect(parse("2026-11-02")).toEqual({ date: "2026-11-02", time: null });
    expect(parse("31/02")).toBeNull();
  });

  it("une heure seule : aujourd'hui, ou demain si elle est passée", () => {
    expect(parse("16h")).toEqual({ date: "2026-10-21", time: "16:00" });
    expect(parse("8h")).toEqual({ date: "2026-10-22", time: "08:00" });
  });

  it("ignore ce qui n'est pas une date", () => {
    for (const s of ["", "Marie", "réunion", "25h", "le 40 mars"]) expect(parse(s)).toBeNull();
  });

  it("libellés courts", () => {
    expect(formatDay("2026-10-21", NOW)).toBe("Aujourd'hui");
    expect(formatDay("2026-10-22", NOW)).toBe("Demain");
    expect(formatDay("2026-10-26", NOW)).toMatch(/^lun\.? 26 oct\.?$/);
  });
});
