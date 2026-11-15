import type { Messages } from '../../index';

export const trash: Messages['trash'] = {
  title: 'Korpa',
  open: 'Otvori korpu',
  empty: 'Korpa je prazna.',
  intro: {
    one: 'Obrisane stranice ostaju ovde {count} dan, sa podstranicama, pre trajnog brisanja.',
    few: 'Obrisane stranice ostaju ovde {count} dana, sa podstranicama, pre trajnog brisanja.',
    other: 'Obrisane stranice ostaju ovde {count} dana, sa podstranicama, pre trajnog brisanja.',
  },
  introNever: 'Obrisane stranice ostaju ovde, sa podstranicama, dok ne ispraznite korpu.',
  untitled: 'Bez naslova',
  deletedAt: 'Brisanje: {date}',
  restore: 'Vrati',
  restored: '„{title}” je ponovo tu',
  deleteForever: 'Obriši trajno',
  deleteForeverTitle: 'Trajno obrisati „{title}”?',
  deleteForeverBody: 'Ova stranica i njene podstranice više neće moći da se vrate.',
  emptyTrash: 'Isprazni korpu',
  emptyTitle: 'Isprazniti korpu?',
  emptyBody: 'Sve stranice iz korpe biće trajno obrisane.',
  retention: 'Čuvanje',
  retentionDays: { one: '{count} dan', few: '{count} dana', other: '{count} dana' },
  retentionNever: 'Do ručnog pražnjenja',
  moved: '„{title}” je u korpi',
  undo: 'Poništi',
};
