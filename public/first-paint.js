/*
 * Avant la première image (index.html, script bloquant chargé avant l'application).
 *
 * Le navigateur peint une page vide avant que l'application ne démarre, sur le fond du système,
 * clair ou sombre comme lui (styles/themes.css). Un thème gardé sans « suivre le système » peut
 * être de l'autre luminosité : sombre sous un système clair, ou l'inverse. Ce script lit la copie
 * de l'apparence gardée par le lancement précédent (src/features/theme/boot.ts, même clé et même
 * format : un test les tient alignés) et donne à la page vide la luminosité du thème.
 *
 * Fichier à part, sans dépendance : la politique de sécurité du contenu refuse les scripts en
 * ligne (src-tauri/tauri.conf.json), et un module n'est exécuté qu'après la première image.
 */
(function () {
  // Luminosité de chaque palette (src/features/theme/palettes.ts, un test les tient alignées) :
  // comme `parseTheme`, la luminosité vient de la palette, et une palette inconnue rend la copie
  // illisible.
  var KINDS = {
    'koi-clair': 'light',
    'koi-sombre': 'dark',
    pivoine: 'light',
    figue: 'dark',
    nenuphar: 'light',
    etang: 'dark',
    'papeterie-clair': 'light',
    'papeterie-sombre': 'dark',
    'lanterne-sombre': 'dark',
    'lanterne-clair': 'light',
    brume: 'light',
    ardoise: 'dark',
    'contraste-clair': 'light',
    'contraste-sombre': 'dark',
  };
  /** Des couleurs personnalisées, au moins une (`pickColors` ignore un objet vide). */
  var hasColors = function (colors) {
    if (!colors || typeof colors !== 'object') return false;
    for (var key in colors) if (typeof colors[key] === 'string') return true;
    return false;
  };
  try {
    var copy = JSON.parse(window.localStorage.getItem('inkoi.theme.boot'));
    var theme = copy && copy.v === 1 ? copy.theme : null;
    var kind = theme && KINDS[theme.palette];
    if (!kind) return;
    // Le thème suit le système : la page vide aussi, d'elle-même. Des couleurs personnalisées
    // fixent la famille (comme `shownTheme`), le thème ne change alors pas avec le système ; sauf
    // celles de la copie d'un thème personnel affiché sur la palette de celle-ci.
    var mine = copy.personal;
    var fixed =
      hasColors(theme.colors) && !(mine && mine.id === theme.id && mine.palette === theme.palette);
    if (copy.followSystem !== false && !fixed) return;
    document.documentElement.setAttribute('data-boot-kind', kind);
  } catch (error) {
    // Pas de copie, copie illisible ou stockage refusé : la page vide suit le système.
  }
})();
