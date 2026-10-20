// Polices standard PDF fournies par pdfmake 0.3 (non typées par @types/pdfmake).
declare module "pdfmake/build/standard-fonts/Courier" {
  import type { TFontDictionary } from "pdfmake/interfaces";

  const fontContainer: { standardFonts: unknown[]; fonts: TFontDictionary };
  export default fontContainer;
}

declare module "pdfmake/build/standard-fonts/Helvetica" {
  import type { TFontDictionary } from "pdfmake/interfaces";

  const fontContainer: { standardFonts: unknown[]; fonts: TFontDictionary };
  export default fontContainer;
}
