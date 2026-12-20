// Durable storage layer for SpellBee Studio
// Dual-layer persistence: localStorage (instant sync) + IndexedDB (large quota, survives hard refresh & cache clears)
// Also requests navigator.storage.persist() so the browser protects saved data.

(function () {
  const PROGRESS_KEY = "spellbee_progress_v1";
  const CACHE_KEY = "spellbee_dict_cache_v1";
  const SETTINGS_KEY = "spellbee_settings_v1";
  const SESSION_KEY = "spellbee_session_v1";

  const DB_NAME = "spellbee_studio_db";
  const DB_VERSION = 1;
  const STORE_NAME = "kv";

  let dbPromise = null;

  const defaultProgress = () => ({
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

  function safeReadLS(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback();
    } catch {
      return fallback();
    }
  }

  function safeWriteLS(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      // Expected if cache grows beyond ~5MB; IndexedDB holds the full copy safely.
      if (key !== CACHE_KEY) {
        console.warn("localStorage write warning:", e);
      }
    }
  }

  function openDB() {
    if (dbPromise) return dbPromise;
    if (!("indexedDB" in window)) return Promise.resolve(null);
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function idbGet(key) {
    const db = await openDB();
    if (!db) return undefined;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
  }

  async function idbSet(key, value) {
    const db = await openDB();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  function persist(key, value) {
    safeWriteLS(key, value);
    // Fire-and-forget durable IndexedDB mirror
    idbSet(key, value);
  }

  const state = {
    progress: safeReadLS(PROGRESS_KEY, defaultProgress),
    cache: safeReadLS(CACHE_KEY, () => ({})),
    settings: Object.assign(defaultSettings(), safeReadLS(SETTINGS_KEY, defaultSettings)),
    session: safeReadLS(SESSION_KEY, () => null)
  };

  function getWordRecord(word) {
    const k = word.toLowerCase();
    if (!state.progress.words[k]) {
      state.progress.words[k] = {
        attempts: 0,
        correct: 0,
        wrong: 0,
        status: "unseen",
        bookmarked: false,
        lastSeen: null,
        lastTyped: ""
      };
    }
    return state.progress.words[k];
  }

  // Hydrate from IndexedDB on startup so even if localStorage was trimmed or full,
  // every single word, progress record, cache entry, and session is safely restored.
  const readyPromise = (async () => {
    try {
      if (navigator.storage && navigator.storage.persist) {
        navigator.storage.persist().catch(() => {});
      }

      const [idbProgress, idbCache, idbSettings, idbSession] = await Promise.all([
        idbGet(PROGRESS_KEY),
        idbGet(CACHE_KEY),
        idbGet(SETTINGS_KEY),
        idbGet(SESSION_KEY)
      ]);

      let updated = false;

      if (idbProgress && typeof idbProgress === "object") {
        const idbAttempts = idbProgress.totalAttempts || 0;
        const lsAttempts = state.progress.totalAttempts || 0;
        if (idbAttempts > lsAttempts) {
          state.progress = Object.assign(defaultProgress(), idbProgress);
          safeWriteLS(PROGRESS_KEY, state.progress);
          updated = true;
        } else if (lsAttempts > idbAttempts) {
          idbSet(PROGRESS_KEY, state.progress);
        }
      } else {
        idbSet(PROGRESS_KEY, state.progress);
      }

      if (idbCache && typeof idbCache === "object") {
        const merged = Object.assign({}, idbCache, state.cache);
        if (Object.keys(merged).length > Object.keys(state.cache).length) {
          state.cache = merged;
          updated = true;
        }
        idbSet(CACHE_KEY, state.cache);
      } else {
        idbSet(CACHE_KEY, state.cache);
      }

      if (idbSettings && typeof idbSettings === "object" && !localStorage.getItem(SETTINGS_KEY)) {
        state.settings = Object.assign(defaultSettings(), idbSettings);
        safeWriteLS(SETTINGS_KEY, state.settings);
        updated = true;
      } else {
        idbSet(SETTINGS_KEY, state.settings);
      }

      if (idbSession && !state.session) {
        state.session = idbSession;
        safeWriteLS(SESSION_KEY, state.session);
        updated = true;
      } else if (state.session) {
        idbSet(SESSION_KEY, state.session);
      }

      if (updated) {
        document.dispatchEvent(new Event("spellbee:storageready"));
      }
    } catch {
      // Ignore storage hydration errors
    }
  })();

  window.SpellStorage = {
    ready: () => readyPromise,

    getProgress() {
      return state.progress;
    },

    getSettings() {
      return state.settings;
    },

    updateSettings(patch) {
      Object.assign(state.settings, patch);
      persist(SETTINGS_KEY, state.settings);
    },

    getSession() {
      return state.session;
    },

    saveSession(session) {
      state.session = session;
      persist(SESSION_KEY, state.session);
    },

    clearSession() {
      state.session = null;
      try { localStorage.removeItem(SESSION_KEY); } catch {}
      idbSet(SESSION_KEY, null);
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
      persist(PROGRESS_KEY, state.progress);
      return rec;
    },

    setStatus(word, status) {
      const rec = getWordRecord(word);
      rec.status = status;
      rec.lastSeen = Date.now();
      persist(PROGRESS_KEY, state.progress);
      return rec;
    },

    toggleBookmark(word) {
      const rec = getWordRecord(word);
      rec.bookmarked = !rec.bookmarked;
      persist(PROGRESS_KEY, state.progress);
      return rec.bookmarked;
    },

    getCached(word) {
      return state.cache[word.toLowerCase()] || null;
    },

    setCached(word, entry) {
      state.cache[word.toLowerCase()] = entry;
      persist(CACHE_KEY, state.cache);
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
        persist(PROGRESS_KEY, state.progress);
      }
      if (data.cache && typeof data.cache === "object") {
        state.cache = Object.assign({}, state.cache, data.cache);
        persist(CACHE_KEY, state.cache);
      }
      if (data.settings) {
        state.settings = Object.assign(defaultSettings(), data.settings);
        persist(SETTINGS_KEY, state.settings);
      }
    },

    resetProgress() {
      state.progress = defaultProgress();
      persist(PROGRESS_KEY, state.progress);
    }
  };
})();
