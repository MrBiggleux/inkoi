import type { TableData } from "./table";

/**
 * Séparateur `;` : Excel en locale française utilise la virgule comme séparateur décimal et attend `;`
 * dans les CSV. Le BOM UTF-8 lui fait lire les accents correctement. Fins de ligne CRLF (RFC 4180).
 */
export const CSV_SEPARATOR = ";";
export const CSV_BOM = "﻿";

/** Guillemets si la valeur contient le séparateur, un guillemet ou un saut de ligne (RFC 4180). */
export function csvField(value: string): string {
  return /[;"\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function tableToCsv(table: TableData): string {
  const lines = [table.headers, ...table.rows].map((row) => row.map(csvField).join(CSV_SEPARATOR));
  return CSV_BOM + lines.join("\r\n") + (lines.length ? "\r\n" : "");
}
