import type { Messages } from '../../index';

export const voice: Messages['voice'] = {
  record: 'Record',
  pause: 'Pause',
  resume: 'Resume',
  stop: 'Finish',
  cancel: 'Cancel recording',
  saving: 'Saving the sound…',
  recording: 'Recording',
  paused: 'Recording paused',
  elapsed: 'Recorded time',
  level: 'Microphone level',
  microphone: 'Microphone',
  defaultMicrophone: 'Default microphone',
  microphoneN: 'Microphone {n}',
  defaultName: 'Voice note of {date}',
  errors: {
    denied:
      'Microphone access denied. Allow Inkoi in the system privacy settings (Microphone), then try again.',
    missing: 'No microphone found: plug one in or choose another one.',
    unsupported: 'Sound recording is not available on this system.',
    other: 'The microphone could not start.',
  },
  player: {
    speed: 'Playback speed',
  },
  recovery: {
    title: {
      one: 'An interrupted recording was found',
      other: '{count} interrupted recordings were found',
    },
    hint: {
      one: 'It was cut off (closing or crash) before being finished. Nothing is lost: recover it into a page, or discard it.',
      other:
        'They were cut off (closing or crash) before being finished. Nothing is lost: recover them into a page, or discard them.',
    },
    item: '{date} · {size}',
    recover: 'Recover',
    discard: 'Discard',
    later: 'Later',
    pageTitle: 'Recovered voice note — {date}',
    recovered: { one: 'Recording recovered', other: '{count} recordings recovered' },
  },
  import: {
    title: 'Import recordings (voice recorder)',
    hint: 'Choose or drop audio files (MP3, M4A, WAV, OGG, FLAC…): one note per file, dated from the file, stored in the chosen folder.',
    choose: 'Choose audio files',
    drop: 'or drop them here',
    folder: 'Destination folder',
    newFolder: 'New “Voice notes” folder',
    folderTitle: 'Voice notes',
    recordedOn: 'Recorded on {date}.',
    importing: 'Importing {done} of {count}…',
    done: { one: '{count} voice note imported', other: '{count} voice notes imported' },
    noAudio: 'No audio file in this selection.',
  },
};
