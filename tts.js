/* ============================================================
   Polder — tts.js
   Web Speech wrapper: pick a Dutch voice (nl-NL before nl-BE
   before any nl), speak on tap only (iOS needs a user gesture).
   ============================================================ */
'use strict';

window.PolderTTS = (function () {
  let voice = null;
  let ready = false;      // a Dutch voice was found
  let failed = false;     // voices loaded (or timed out) and none is Dutch
  let preferredURI = null;
  const listeners = [];

  function supported() { return 'speechSynthesis' in window; }

  function pickVoice() {
    if (!supported()) { failed = true; notify(); return; }
    const vs = window.speechSynthesis.getVoices();
    if (!vs.length) return; // wait for voiceschanged / timeout
    let v = preferredURI ? vs.find(x => x.voiceURI === preferredURI) : null;
    v = v
      || vs.find(x => /^nl[-_]nl/i.test(x.lang))
      || vs.find(x => /^nl[-_]be/i.test(x.lang))
      || vs.find(x => /^nl/i.test(x.lang));
    if (v) { voice = v; ready = true; failed = false; }
    else { failed = true; }
    notify();
  }

  function notify() { listeners.forEach(fn => { try { fn(); } catch (e) {} }); }

  function init(prefURI) {
    preferredURI = prefURI || null;
    if (!supported()) { failed = true; notify(); return; }
    pickVoice();
    window.speechSynthesis.addEventListener('voiceschanged', pickVoice);
    // Some browsers never fire voiceschanged; settle after 3 s.
    setTimeout(() => { if (!ready && !failed) pickVoice(); if (!ready) { failed = !ready && !window.speechSynthesis.getVoices().some(x => /^nl/i.test(x.lang)); notify(); } }, 3000);
  }

  function speak(text) {
    if (!supported() || !text) return false;
    if (!ready) pickVoice(); // late retry (voices often arrive after first gesture)
    if (!ready) return false;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.voice = voice;
      u.lang = voice ? voice.lang : 'nl-NL';
      u.rate = 0.9;
      window.speechSynthesis.speak(u);
      return true;
    } catch (e) { return false; }
  }

  return {
    init,
    speak,
    onChange(fn) { listeners.push(fn); },
    get ready() { return ready; },
    get failed() { return failed; },
    get voiceName() { return voice ? `${voice.name} (${voice.lang})` : null; },
    get voiceURI() { return voice ? voice.voiceURI : null; },
  };
})();
