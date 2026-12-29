// Android features, with plain browser stand-ins so the page can be tested
const Native = window.Android || {
  load: () => localStorage.getItem('jarvis') || '',
  save: (s) => localStorage.setItem('jarvis', s),
  speak: () => {}, stopSpeaking: () => {}, voices: () => '[]', getVoices: () => {},
  listen: () => window.onSpeech('error', 'voice is only available in the app'),
  stopListening: () => {}, timer: () => {}, keepAwake: () => {},
  contacts: () => '[]', call: () => {}, meeting: () => {}, share: () => {}
};
