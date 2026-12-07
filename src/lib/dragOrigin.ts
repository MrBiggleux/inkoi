/**
 * D'où vient ce qu'on dépose ? Un glisser parti de la fenêtre d'Inkoi n'est jamais un fichier à
 * importer.
 *
 * WebKit (le moteur de l'application sous macOS) met l'image elle-même, en type `Files`, dans
 * tout glisser qui part d'un `<img>` : un clic qui bouge un peu sur la vignette d'un papier
 * devenait un fichier SVG déposé, et le carnet l'ajoutait à la page comme une image. Chromium en
 * fait autant pour une image distante. Un glisser venu du Finder ou d'une autre application, lui,
 * n'émet aucun `dragstart` dans la fenêtre : c'est ce qui les distingue, dans les deux moteurs.
 *
 * Un marqueur posé dans le `DataTransfer` au départ dirait la même chose, mais un type à nous
 * n'est rendu au dépôt que sous conditions (même origine, moteur) : l'état tenu ici ne dépend de
 * rien de tel.
 *
 * L'état revient à zéro dès que le glisser est fini ou n'a pas eu lieu :
 * - `dragend`, à la fin d'un glisser, écouté sur l'élément tiré lui-même. Si cet élément a quitté
 *   la page entre-temps (une fenêtre refermée, une liste redessinée), le document ne voit plus
 *   passer `dragend` : Chromium (donc WebView2 sous Windows) l'envoie encore à l'élément seul ;
 *   WebKit (macOS) ne l'envoie pas toujours, et alors à personne (selon la page et le geste dans
 *   le WebKit de Playwright, sans cause isolée) ;
 * - un `dragstart` annulé (`preventDefault`, ce que fait dnd-kit pendant ses glisser) : aucun
 *   glisser n'a lieu, le geste finit par `pointerup`, sans `dragend` ;
 * - `pointerup` : il n'arrive jamais pendant un vrai glisser (mesuré dans WebKit et Chromium), il
 *   finit un geste qui n'en était pas un ;
 * - en dernier recours, quand `dragend` n'arrive pas : `drop`, après que tous ses gestionnaires
 *   l'ont lu, et `pointerdown`, qui précède tout `dragstart`.
 *
 * Cas qui reste, sous WebKit (macOS) : l'élément tiré quitte la page pendant le glisser, qui est
 * lâché hors de la fenêtre (ni `dragend` ni `drop` ici), puis un fichier vient du Finder sans que
 * l'on ait cliqué dans la fenêtre entre-temps. Ce premier dépôt est ignoré ; le suivant passe.
 */

let fromApp = false;

/** Vrai pendant un glisser commencé dans la fenêtre (un `dragstart` a été vu). */
export const draggedFromApp = () => fromApp;

/**
 * Fichiers d'un dépôt venus d'ailleurs (Finder, autre application) ; aucun pour un glisser parti
 * de la fenêtre, quoi que le moteur y ait mis.
 */
export const droppedFiles = (data: DataTransfer | null | undefined): File[] =>
  fromApp || !data ? [] : [...data.files];

const stop = () => {
  fromApp = false;
};
const start = (event: Event) => {
  fromApp = true;
  // Sur l'élément tiré, en capture : avant ses propres écouteurs, qui ne peuvent donc pas le
  // cacher, et même s'il n'est plus dans la page à la fin du glisser (Chromium).
  // Un écouteur resté sur un élément dont le départ a été annulé ne gêne pas : le même ne
  // s'ajoute pas deux fois, et l'élément ne reçoit `dragend` qu'après un vrai glisser.
  event.target?.addEventListener('dragend', stop, { capture: true, once: true });
  // Annulé ou non, on ne le sait qu'une fois l'évènement passé par tous ses gestionnaires.
  setTimeout(() => {
    if (event.defaultPrevented) stop();
  }, 0);
};

if (typeof document !== 'undefined') {
  // Phase de capture : un composant qui arrête la propagation ne cache ni le départ ni la fin.
  document.addEventListener('dragstart', start, true);
  window.addEventListener('drop', () => setTimeout(stop, 0), true);
  document.addEventListener('pointerup', stop, true);
  document.addEventListener('pointerdown', stop, true);
}
