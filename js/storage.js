// Local storage layer for SpellBee Studio

(function () {
  const PROGRESS_KEY = "spellbee_progress_v1";
  const CACHE_KEY = "spellbee_dict_cache_v1";
  const SETTINGS_KEY = "spellbee_settings_v1";

  const defaultProgress = () => ({
    // key = lowercase word
    words: {},
    totalAttempts: 0,
    totalCorrect: 0,
    streak: 0,
    bestStreak: 0
  });

  const defaultSettings = () => ({
    voiceURI: "",
    rate: 0.9,
    autoSpeak: true,
    judgeVoice: true,
    soundFx: true
  });

  function safeRead(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback();
    } catch {
      return fallback();
    }
  }

  function safeWrite(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      console.warn("Storage write failed:", e);
    }
  }

  const state = {
    progress: safeRead(PROGRESS_KEY, defaultProgress),
    cache: safeRead(CACHE_KEY, () => ({})),
    settings: Object.assign(defaultSettings(), safeRead(SETTINGS_KEY, defaultSettings))
  };

  function getWordRecord(word) {
    const k = word.toLowerCase();
    if (!state.progress.words[k]) {
      state.progress.words[k] = {
        attempts: 0,
        correct: 0,
        wrong: 0,
        status: "unseen", // unseen | mastered | missed
        bookmarked: false,
        lastSeen: null,
        lastTyped: ""
      };
    }
    return state.progress.words[k];
  }

  window.SpellStorage = {
    getProgress() {
      return state.progress;
    },

    getSettings() {
      return state.settings;
    },

    updateSettings(patch) {
      Object.assign(state.settings, patch);
      safeWrite(SETTINGS_KEY, state.settings);
    },

    getRecord(word) {
      const k = word.toLowerCase();
      return state.progress.words[k] || {
        attempts: 0,
        correct: 0,
        wrong: 0,
        status: "unseen",
        bookmarked: false,
        lastSeen: null,
        lastTyped: ""
      };
    },

    recordAttempt(word, isCorrect, typed) {
      const rec = getWordRecord(word);
      rec.attempts += 1;
      rec.lastSeen = Date.now();
      rec.lastTyped = typed || "";

      state.progress.totalAttempts += 1;
      if (isCorrect) {
        rec.correct += 1;
        rec.status = "mastered";
        state.progress.totalCorrect += 1;
        state.progress.streak += 1;
        if (state.progress.streak > state.progress.bestStreak) {
          state.progress.bestStreak = state.progress.streak;
        }
      } else {
        rec.wrong += 1;
        rec.status = "missed";
        state.progress.streak = 0;
      }
      safeWrite(PROGRESS_KEY, state.progress);
      return rec;
    },

    setStatus(word, status) {
      const rec = getWordRecord(word);
      rec.status = status;
      rec.lastSeen = Date.now();
      safeWrite(PROGRESS_KEY, state.progress);
      return rec;
    },

    toggleBookmark(word) {
      const rec = getWordRecord(word);
      rec.bookmarked = !rec.bookmarked;
      safeWrite(PROGRESS_KEY, state.progress);
      return rec.bookmarked;
    },

    getCached(word) {
      return state.cache[word.toLowerCase()] || null;
    },

    setCached(word, entry) {
      state.cache[word.toLowerCase()] = entry;
      safeWrite(CACHE_KEY, state.cache);
    },

    getCachedCount() {
      return Object.keys(state.cache).length;
    },

    getSummaryCounts(allWords) {
      let mastered = 0;
      let missed = 0;
      let bookmarked = 0;
      let unseen = 0;

      for (const item of allWords) {
        const rec = this.getRecord(item.w);
        if (rec.status === "mastered") mastered++;
        else if (rec.status === "missed") missed++;
        else unseen++;
        if (rec.bookmarked) bookmarked++;
      }

      return { mastered, missed, bookmarked, unseen };
    },

    exportAll() {
      return {
        version: 1,
        exportedAt: new Date().toISOString(),
        progress: state.progress,
        cache: state.cache,
        settings: state.settings
      };
    },

    importAll(data) {
      if (!data || typeof data !== "object") throw new Error("Invalid backup file.");
      if (data.progress) {
        state.progress = Object.assign(defaultProgress(), data.progress);
        safeWrite(PROGRESS_KEY, state.progress);
      }
      if (data.cache && typeof data.cache === "object") {
        state.cache = Object.assign({}, state.cache, data.cache);
        safeWrite(CACHE_KEY, state.cache);
      }
      if (data.settings) {
        state.settings = Object.assign(defaultSettings(), data.settings);
        safeWrite(SETTINGS_KEY, state.settings);
      }
    },

    resetProgress() {
      state.progress = defaultProgress();
      safeWrite(PROGRESS_KEY, state.progress);
    }
  };
})();
