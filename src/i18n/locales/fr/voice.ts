/** Notes vocales (#321) : enregistreur, lecteur, reprise après interruption, import de dictaphone. */
export const voice = {
  record: 'Enregistrer',
  pause: 'Pause',
  resume: 'Reprendre',
  stop: 'Terminer',
  cancel: 'Annuler l’enregistrement',
  saving: 'Enregistrement du son…',
  recording: 'Enregistrement en cours',
  paused: 'Enregistrement en pause',
  elapsed: 'Durée enregistrée',
  level: 'Niveau du micro',
  microphone: 'Micro',
  defaultMicrophone: 'Micro par défaut',
  microphoneN: 'Micro {n}',
  defaultName: 'Note vocale du {date}',
  errors: {
    denied:
      'Accès au micro refusé. Autorisez Inkoi dans les réglages de confidentialité du système (Micro), puis réessayez.',
    missing: 'Aucun micro trouvé : branchez-en un ou choisissez-en un autre.',
    unsupported: 'L’enregistrement du son n’est pas disponible sur ce système.',
    other: 'Le micro n’a pas pu démarrer.',
  },
  player: {
    speed: 'Vitesse de lecture',
  },
  recovery: {
    title: {
      one: 'Un enregistrement interrompu a été retrouvé',
      other: '{count} enregistrements interrompus ont été retrouvés',
    },
    hint: {
      one: 'Il a été coupé (fermeture ou plantage) avant d’être terminé. Rien n’est perdu : récupérez-le dans une page, ou jetez-le.',
      other:
        'Ils ont été coupés (fermeture ou plantage) avant d’être terminés. Rien n’est perdu : récupérez-les dans une page, ou jetez-les.',
    },
    item: '{date} · {size}',
    recover: 'Récupérer',
    discard: 'Jeter',
    later: 'Plus tard',
    pageTitle: 'Note vocale récupérée — {date}',
    recovered: { one: 'Enregistrement récupéré', other: '{count} enregistrements récupérés' },
  },
  import: {
    title: 'Importer des enregistrements (dictaphone)',
    hint: 'Choisissez ou déposez des fichiers audio (MP3, M4A, WAV, OGG, FLAC…) : une note par fichier, datée d’après le fichier, rangée dans le dossier choisi.',
    choose: 'Choisir des fichiers audio',
    drop: 'ou déposez-les ici',
    folder: 'Dossier de destination',
    newFolder: 'Nouveau dossier « Notes vocales »',
    folderTitle: 'Notes vocales',
    recordedOn: 'Enregistré le {date}.',
    importing: 'Import de {done} sur {count}…',
    done: { one: '{count} note vocale importée', other: '{count} notes vocales importées' },
    noAudio: 'Aucun fichier audio dans ce choix.',
  },
};
