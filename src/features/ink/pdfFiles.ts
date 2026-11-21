/** Fichiers PDF d'une liste (sélecteur, dépôt), sans charger pdf.js (#108). */
export const pdfFiles = (files: FileList | readonly File[] | null | undefined): File[] =>
  [...(files ?? [])].filter(
    (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'),
  );
