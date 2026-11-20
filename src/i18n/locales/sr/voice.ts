import type { Messages } from '../../index';

export const voice: Messages['voice'] = {
  record: 'Snimi',
  pause: 'Pauza',
  resume: 'Nastavi',
  stop: 'Završi',
  cancel: 'Otkaži snimanje',
  saving: 'Čuvanje zvuka…',
  recording: 'Snimanje je u toku',
  paused: 'Snimanje je pauzirano',
  elapsed: 'Snimljeno vreme',
  level: 'Nivo mikrofona',
  microphone: 'Mikrofon',
  defaultMicrophone: 'Podrazumevani mikrofon',
  microphoneN: 'Mikrofon {n}',
  defaultName: 'Glasovna beleška od {date}',
  errors: {
    denied:
      'Pristup mikrofonu je odbijen. Dozvolite Inkoi u sistemskim podešavanjima privatnosti (Mikrofon), pa pokušajte ponovo.',
    missing: 'Mikrofon nije pronađen: priključite ga ili izaberite drugi.',
    unsupported: 'Snimanje zvuka nije dostupno na ovom sistemu.',
    other: 'Mikrofon nije mogao da se pokrene.',
  },
  player: {
    speed: 'Brzina reprodukcije',
  },
  recovery: {
    title: {
      one: 'Pronađen je prekinut snimak',
      few: 'Pronađena su {count} prekinuta snimka',
      other: 'Pronađeno je {count} prekinutih snimaka',
    },
    hint: {
      one: 'Prekinut je (zatvaranje ili pad) pre završetka. Ništa nije izgubljeno: vratite ga u stranicu ili ga odbacite.',
      few: 'Prekinuta su (zatvaranje ili pad) pre završetka. Ništa nije izgubljeno: vratite ih u stranicu ili ih odbacite.',
      other:
        'Prekinuti su (zatvaranje ili pad) pre završetka. Ništa nije izgubljeno: vratite ih u stranicu ili ih odbacite.',
    },
    item: '{date} · {size}',
    recover: 'Vrati',
    discard: 'Odbaci',
    later: 'Kasnije',
    pageTitle: 'Vraćena glasovna beleška — {date}',
    recovered: {
      one: 'Snimak je vraćen',
      few: '{count} snimka su vraćena',
      other: '{count} snimaka je vraćeno',
    },
  },
  import: {
    title: 'Uvoz snimaka (diktafon)',
    hint: 'Izaberite ili prevucite audio datoteke (MP3, M4A, WAV, OGG, FLAC…): jedna beleška po datoteci, datirana prema datoteci, u izabranoj fascikli.',
    choose: 'Izaberi audio datoteke',
    drop: 'ili ih prevucite ovde',
    folder: 'Odredišna fascikla',
    newFolder: 'Nova fascikla „Glasovne beleške”',
    folderTitle: 'Glasovne beleške',
    recordedOn: 'Snimljeno {date}.',
    importing: 'Uvoz {done} od {count}…',
    done: {
      one: '{count} glasovna beleška je uvezena',
      few: '{count} glasovne beleške su uvezene',
      other: '{count} glasovnih beleški je uvezeno',
    },
    noAudio: 'U ovom izboru nema audio datoteka.',
  },
};
