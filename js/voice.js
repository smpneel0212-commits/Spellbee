// Voice dictation (SpeechSynthesis), mic Q&A (SpeechRecognition), and sound chimes

(function () {
  let voices = [];
  let audioCtx = null;

  function loadVoices() {
    if (!("speechSynthesis" in window)) return [];
    const all = window.speechSynthesis.getVoices() || [];
    // Prioritize English voices
    voices = all.filter((v) => /^en/i.test(v.lang));
    if (voices.length === 0) voices = all;
    return voices;
  }

  function pickVoice(preferredURI) {
    if (voices.length === 0) loadVoices();
    if (preferredURI) {
      const exact = voices.find((v) => v.voiceURI === preferredURI);
      if (exact) return exact;
    }
    const preferredOrder = ["en-IN", "en-GB", "en-US"];
    for (const lang of preferredOrder) {
      const match = voices.find((v) => v.lang.toLowerCase().startsWith(lang.toLowerCase()));
      if (match) return match;
    }
    return voices[0] || null;
  }

  function speak(text, opts = {}) {
    if (!("speechSynthesis" in window) || !text) return;
    window.speechSynthesis.cancel();
    const settings = window.SpellStorage.getSettings();
    const utter = new SpeechSynthesisUtterance(text);
    const voice = pickVoice(settings.voiceURI);
    if (voice) {
      utter.voice = voice;
      utter.lang = voice.lang;
    } else {
      utter.lang = "en-GB";
    }
    utter.rate = opts.rate || settings.rate || 0.9;
    utter.pitch = opts.pitch || 1;
    window.speechSynthesis.speak(utter);
  }

  function playTone(type) {
    const settings = window.SpellStorage.getSettings();
    if (!settings.soundFx) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const now = audioCtx.currentTime;

      if (type === "correct") {
        [523.25, 659.25, 783.99].forEach((freq, i) => {
          const osc = audioCtx.createOscillator();
          const gain = audioCtx.createGain();
          osc.type = "sine";
          osc.frequency.value = freq;
          gain.gain.setValueAtTime(0.08, now + i * 0.08);
          gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.08 + 0.22);
          osc.connect(gain);
          gain.connect(audioCtx.destination);
          osc.start(now + i * 0.08);
          osc.stop(now + i * 0.08 + 0.24);
        });
      } else {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(220, now);
        osc.frequency.linearRampToValueAtTime(160, now + 0.24);
        gain.gain.setValueAtTime(0.11, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.28);
      }
    } catch {
      // Ignore audio errors on restricted devices
    }
  }

  function supportsRecognition() {
    return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  function listenOnce(onResult, onError, onEnd) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      if (onError) onError("Speech recognition is not supported in this browser. Please type your question.");
      return null;
    }
    const rec = new SR();
    rec.lang = "en-US";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript || "";
      if (onResult) onResult(transcript);
    };
    rec.onerror = (e) => {
      if (onError) onError(e.error === "not-allowed" ? "Microphone permission denied." : "Could not hear your question. Try again.");
    };
    rec.onend = () => {
      if (onEnd) onEnd();
    };
    rec.start();
    return rec;
  }

  if ("speechSynthesis" in window) {
    window.speechSynthesis.onvoiceschanged = () => {
      loadVoices();
      document.dispatchEvent(new Event("spellbee:voicesready"));
    };
  }

  window.SpellVoice = {
    getVoices: loadVoices,
    speak,
    speakWord(word, slow = false) {
      const settings = window.SpellStorage.getSettings();
      const rate = slow ? Math.max(0.5, (settings.rate || 0.9) - 0.3) : (settings.rate || 0.9);
      speak(word, { rate });
    },
    stop() {
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    },
    playCorrect: () => playTone("correct"),
    playWrong: () => playTone("wrong"),
    supportsRecognition,
    listenOnce
  };
})();
