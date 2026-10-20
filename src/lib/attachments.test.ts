import { describe, expect, it } from "vitest";
import { attachmentKind, formatSize } from "./attachments";

describe("pièces jointes", () => {
  it("type d'affichage selon le type MIME ou l'extension", () => {
    expect(attachmentKind("application/pdf", "x")).toBe("pdf");
    expect(attachmentKind("", "Compte rendu.PDF")).toBe("pdf");
    expect(attachmentKind("audio/mpeg", "a.bin")).toBe("audio");
    expect(attachmentKind("", "note.m4a")).toBe("audio");
    expect(attachmentKind("video/mp4", "clip")).toBe("video");
    expect(attachmentKind("", "clip.MOV")).toBe("video");
    expect(attachmentKind("application/zip", "archive.zip")).toBe("file");
  });

  it("taille lisible", () => {
    expect(formatSize(830)).toBe("830 o");
    expect(formatSize(2.4 * 1024 * 1024)).toBe("2,4 Mo");
    expect(formatSize(150 * 1024)).toBe("150 Ko");
  });
});
