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
  try {
    var copy = JSON.parse(window.localStorage.getItem('inkoi.theme.boot'));
    var theme = copy && copy.v === 1 ? copy.theme : null;
    if (!theme || typeof theme.dark !== 'boolean') return;
    // Le thème suit le système : la page vide aussi, d'elle-même. Des couleurs personnalisées
    // fixent la famille (comme `firstTheme`), le thème ne change alors pas avec le système.
    if (copy.followSystem !== false && !theme.colors) return;
    document.documentElement.setAttribute('data-boot-kind', theme.dark ? 'dark' : 'light');
  } catch (error) {
    // Pas de copie, copie illisible ou stockage refusé : la page vide suit le système.
  }
})();
