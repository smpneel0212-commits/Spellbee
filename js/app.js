// SpellBee Studio — Main Application Controller

(function () {
  const WORDS = window.SPELLBEE_WORDS || [];
  const PAGE_SIZE = 40;

  const state = {
    queue: [],
    index: 0,
    sessionCorrect: 0,
    sessionAnswered: 0,
    currentWord: null,
    currentEntry: null,
    answered: false,
    // Flashcards
    fcList: [],
    fcIndex: 0,
    // Explorer
    explorerPage: 1,
    filteredWords: WORDS.slice(),
    // Batch fetcher
    fetching: false,
    stopFetch: false,
    // Modal
    modalWord: null
  };

  const $ = (id) => document.getElementById(id);

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add("hidden"), 2600);
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function buildCharDiff(typed, target) {
    const a = typed.trim().toLowerCase();
    const b = target.toLowerCase();
    const maxLen = Math.max(a.length, b.length);
    const chips = [];
    for (let i = 0; i < maxLen; i++) {
      const tc = a[i];
      const ec = b[i];
      if (tc === ec) {
        chips.push(`<span class="diff-char ok">${escapeHtml(ec)}</span>`);
      } else if (tc === undefined) {
        chips.push(`<span class="diff-char miss" title="Missing letter">${escapeHtml(ec)}</span>`);
      } else if (ec === undefined) {
        chips.push(`<span class="diff-char bad" title="Extra letter">${escapeHtml(tc)}</span>`);
      } else {
        chips.push(`<span class="diff-char bad" title="Expected '${escapeHtml(ec)}'">${escapeHtml(tc)}</span>`);
      }
    }
    return chips.join("");
  }

  // ==================== TABS ====================
  function switchTab(tabName) {
    document.querySelectorAll(".nav-tab").forEach((btn) => {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    document.querySelectorAll(".tab-panel").forEach((panel) => {
      panel.classList.toggle("active", panel.id === `tab-${tabName}`);
    });
    if (tabName === "revise") refreshRevisionTab();
    if (tabName === "explorer") refreshExplorer();
    if (tabName === "stats") refreshStatsTab();
  }

  function updateHeaderStats() {
    const prog = window.SpellStorage.getProgress();
    const counts = window.SpellStorage.getSummaryCounts(WORDS);
    $("total-words-badge").textContent = WORDS.length.toLocaleString();
    $("hdr-streak").textContent = prog.streak;
    $("hdr-mastered").textContent = counts.mastered;
    $("missed-count-pill").textContent = counts.missed;
  }

  // ==================== LETTER DROPDOWNS ====================
  function populateLetters() {
    const letters = [...new Set(WORDS.map((item) => item.w[0].toUpperCase()))].sort();
    const qSel = $("quiz-letter");
    const eSel = $("explorer-letter");
    qSel.innerHTML = "";
    eSel.innerHTML = `<option value="ALL">All Letters</option>`;
    for (const l of letters) {
      qSel.insertAdjacentHTML("beforeend", `<option value="${l}">${l}</option>`);
      eSel.insertAdjacentHTML("beforeend", `<option value="${l}">${l}</option>`);
    }
  }

  // ==================== QUIZ STAGE ====================
  function buildQueueFromControls() {
    const mode = $("quiz-mode").value;
    const size = parseInt($("session-size").value, 10) || 20;
    let pool = WORDS.slice();

    if (mode === "unseen") {
      pool = pool.filter((x) => window.SpellStorage.getRecord(x.w).status === "unseen");
      pool = shuffle(pool);
    } else if (mode === "missed") {
      pool = pool.filter((x) => window.SpellStorage.getRecord(x.w).status === "missed");
      pool = shuffle(pool);
    } else if (mode === "bookmarked") {
      pool = pool.filter((x) => window.SpellStorage.getRecord(x.w).bookmarked);
      pool = shuffle(pool);
    } else if (mode === "letter") {
      const letter = $("quiz-letter").value;
      pool = pool.filter((x) => x.w[0].toUpperCase() === letter);
      pool = shuffle(pool);
    } else if (mode === "range") {
      const s = parseInt($("range-start").value, 10) || 1;
      const e = parseInt($("range-end").value, 10) || 1540;
      pool = pool.filter((x) => x.n >= Math.min(s, e) && x.n <= Math.max(s, e));
    } else if (mode === "all") {
      pool = shuffle(pool);
    }

    return pool.slice(0, size);
  }

  function saveActiveSession() {
    if (!state.queue || state.queue.length === 0) return;
    window.SpellStorage.saveSession({
      queue: state.queue,
      index: state.index,
      sessionCorrect: state.sessionCorrect,
      sessionAnswered: state.sessionAnswered,
      label: $("session-label")?.textContent || ""
    });
  }

  function startSession(customQueue = null, label = null) {
    state.queue = customQueue || buildQueueFromControls();
    state.index = 0;
    state.sessionCorrect = 0;
    state.sessionAnswered = 0;

    if (state.queue.length === 0) {
      showToast("No words match that filter yet!");
      $("session-label").textContent = "No words found for selected mode";
      return;
    }

    $("session-label").textContent = label || `Active session · ${state.queue.length} words`;
    saveActiveSession();
    loadCurrentWord();
    updateSessionProgress();
  }

  function updateSessionProgress() {
    const total = state.queue.length || 1;
    const pct = Math.min(100, Math.round((state.sessionAnswered / total) * 100));
    $("session-progress-fill").style.width = `${pct}%`;
    $("session-score").textContent = `${state.sessionCorrect} / ${state.sessionAnswered} correct`;
  }

  async function loadCurrentWord() {
    const item = state.queue[state.index];
    if (!item) {
      $("session-label").textContent = `Session complete! Score: ${state.sessionCorrect}/${state.sessionAnswered}`;
      showToast(`Session complete! You got ${state.sessionCorrect} of ${state.sessionAnswered} right.`);
      return;
    }

    state.currentWord = item;
    state.currentEntry = null;
    state.answered = false;

    const rec = window.SpellStorage.getRecord(item.w);
    $("q-serial").textContent = `#${item.n}`;
    $("q-count").textContent = `${state.index + 1} / ${state.queue.length}`;
    $("q-pos-badge").textContent = "Loading clues...";
    $("btn-bookmark").classList.toggle("active", rec.bookmarked);
    $("btn-bookmark").textContent = rec.bookmarked ? "★" : "☆";
    $("hint-line").textContent = "";

    $("spelling-input").value = "";
    $("spelling-input").disabled = false;
    $("btn-check").classList.remove("hidden");
    $("btn-next").classList.add("hidden");
    $("result-card").classList.add("hidden");
    $("spelling-input").focus();

    // Reset judge chat for this word
    $("judge-log").innerHTML = "";
    appendJudgeMsg("judge", `Word #${item.n} is ready. Listen carefully, then type your spelling. You can ask me for the meaning, origin, sentence, or part of speech anytime.`);

    if (window.SpellStorage.getSettings().autoSpeak) {
      setTimeout(() => {
        if (state.currentWord?.w === item.w) {
          window.SpellVoice.speakWord(item.w, false);
        }
      }, 150);
    }

    // Preload meaning + origin in background so Judge responds instantaneously
    const entry = await window.SpellDict.lookup(item.w);
    if (state.currentWord?.w === item.w) {
      state.currentEntry = entry;
      $("q-pos-badge").textContent = entry.partOfSpeech ? entry.partOfSpeech : "Ready";
    }
  }

  function appendJudgeMsg(role, text) {
    const log = $("judge-log");
    const div = document.createElement("div");
    div.className = `chat-msg ${role}`;
    div.innerHTML = `<span class="chat-role">${role === "judge" ? "Judge" : "You"}</span><p>${escapeHtml(text)}</p>`;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }

  async function ensureEntry() {
    if (!state.currentWord) return null;
    if (state.currentEntry) return state.currentEntry;
    const entry = await window.SpellDict.lookup(state.currentWord.w);
    state.currentEntry = entry;
    $("q-pos-badge").textContent = entry.partOfSpeech || "Ready";
    return entry;
  }

  async function handleJudgeAsk(rawQuestion) {
    if (!state.currentWord) return;
    const q = (rawQuestion || "").trim();
    if (!q) return;

    appendJudgeMsg("user", q);
    const low = q.toLowerCase();
    const word = state.currentWord.w;
    const speakJudge = window.SpellStorage.getSettings().judgeVoice;

    let answer = "";

    if (low === "repeat" || /repeat|again|say it|pronounc|hear/.test(low)) {
      const slow = /slow/.test(low);
      answer = slow ? "Sure, I'll say the word slowly." : "Here is the word again.";
      appendJudgeMsg("judge", answer);
      window.SpellVoice.speakWord(word, slow);
      return;
    }

    if (low === "length" || /how many letter|length|count/.test(low)) {
      answer = `This word has ${word.length} letters.`;
      appendJudgeMsg("judge", answer);
      if (speakJudge) window.SpellVoice.speak(answer);
      return;
    }

    const entry = await ensureEntry();
    const mask = (t) => (state.answered ? t : window.SpellDict.maskWord(t, word));

    if (low === "meaning" || /mean|defin|what is it|explain|hint/.test(low)) {
      answer = `Meaning: ${mask(entry.definition)}`;
    } else if (low === "origin" || /origin|etymol|root|come from|language|deriv/.test(low)) {
      answer = `Origin: ${mask(entry.origin)}`;
    } else if (low === "sentence" || /sentence|example|use it|context/.test(low)) {
      if (entry.example) {
        answer = `Example: ${mask(entry.example)}`;
      } else {
        answer = `No example sentence is available yet. Here is the meaning instead: ${mask(entry.definition)}`;
      }
    } else if (low === "pos" || /part of speech|noun|verb|adjective|adverb|grammar/.test(low)) {
      answer = entry.partOfSpeech
        ? `The part of speech is: ${entry.partOfSpeech}.`
        : `Part of speech is not specified for this word.`;
    } else {
      answer = `I heard "${q}". Try asking for the meaning, origin, sentence, part of speech, letter count, or repeat!`;
    }

    appendJudgeMsg("judge", answer);
    if (speakJudge) {
      window.SpellVoice.speak(answer.replace(/_____/g, "blank"));
    }
  }

  async function checkSpelling() {
    if (!state.currentWord || state.answered) return;
    const typed = $("spelling-input").value.trim();
    if (!typed) {
      showToast("Type your spelling first, or click Skip.");
      return;
    }

    const target = state.currentWord.w;
    const isCorrect = typed.toLowerCase() === target.toLowerCase();
    state.answered = true;
    state.sessionAnswered += 1;
    if (isCorrect) state.sessionCorrect += 1;

    window.SpellStorage.recordAttempt(target, isCorrect, typed);
    saveActiveSession();
    updateHeaderStats();
    updateSessionProgress();

    if (isCorrect) window.SpellVoice.playCorrect();
    else window.SpellVoice.playWrong();

    $("spelling-input").disabled = true;
    $("btn-check").classList.add("hidden");
    $("btn-next").classList.remove("hidden");

    const banner = $("result-banner");
    banner.className = `result-banner ${isCorrect ? "correct" : "wrong"}`;
    $("result-icon").textContent = isCorrect ? "✅" : "❌";
    $("result-title").textContent = isCorrect ? "Correct spelling!" : "Not quite — keep revising this one!";
    $("result-subtitle").textContent = isCorrect
      ? `Great job! "${target}" has been moved to Mastered.`
      : `You typed "${typed}". Added to your Missed Words revision queue.`;

    $("diff-box").innerHTML = buildCharDiff(typed, target);
    $("reveal-word").textContent = target;
    $("result-card").classList.remove("hidden");

    const entry = await ensureEntry();
    $("reveal-phonetic").textContent = entry.phonetic || "";
    $("reveal-pos").textContent = entry.partOfSpeech || "—";
    $("reveal-meaning").textContent = entry.definition || "—";
    $("reveal-origin").textContent = entry.origin || "—";
    $("reveal-example").textContent = entry.example || "No example sentence available.";
    $("reveal-example-wrap").classList.toggle("hidden", !entry.example);

    $("btn-next").focus();
  }

  function nextWord() {
    if (state.index < state.queue.length - 1) {
      state.index += 1;
      saveActiveSession();
      loadCurrentWord();
    } else {
      window.SpellStorage.clearSession();
      showToast(`Finished all ${state.queue.length} words! Score: ${state.sessionCorrect}/${state.sessionAnswered}`);
      $("session-label").textContent = `Session complete · ${state.sessionCorrect}/${state.sessionAnswered} correct`;
    }
  }

  // ==================== REVISION LAB & FLASHCARDS ====================
  function refreshRevisionTab() {
    const counts = window.SpellStorage.getSummaryCounts(WORDS);
    $("rev-missed-count").textContent = counts.missed;
    $("rev-bookmarked-count").textContent = counts.bookmarked;
    $("rev-mastered-count").textContent = counts.mastered;
    $("rev-mastered-pct").textContent = `${Math.round((counts.mastered / WORDS.length) * 100)}% of ${WORDS.length.toLocaleString()}`;
    $("rev-cached-count").textContent = window.SpellStorage.getCachedCount();

    const missed = WORDS.filter((x) => window.SpellStorage.getRecord(x.w).status === "missed");
    const listEl = $("missed-list");
    if (missed.length === 0) {
      listEl.className = "word-chip-list empty-state";
      listEl.textContent = "No missed words yet. Start a quiz to build your revision list!";
    } else {
      listEl.className = "word-chip-list";
      listEl.innerHTML = missed
        .map((x) => `<button class="word-chip" data-open="${escapeHtml(x.w)}">#${x.n} ${escapeHtml(x.w)}</button>`)
        .join("");
      listEl.querySelectorAll("[data-open]").forEach((btn) => {
        btn.addEventListener("click", () => openWordModal(btn.dataset.open));
      });
    }

    loadFlashcardDeck();
  }

  function loadFlashcardDeck() {
    const src = $("fc-source").value;
    let list = WORDS.slice();
    if (src === "missed") list = list.filter((x) => window.SpellStorage.getRecord(x.w).status === "missed");
    else if (src === "bookmarked") list = list.filter((x) => window.SpellStorage.getRecord(x.w).bookmarked);
    else if (src === "mastered") list = list.filter((x) => window.SpellStorage.getRecord(x.w).status === "mastered");
    state.fcList = list;
    state.fcIndex = 0;
    renderFlashcard();
  }

  async function renderFlashcard() {
    const card = $("flashcard");
    card.classList.remove("flipped");
    const item = state.fcList[state.fcIndex];
    if (!item) {
      $("fc-word").textContent = "No words in this deck yet";
      $("fc-word-back").textContent = "";
      $("fc-phonetic").textContent = "";
      $("fc-meaning").textContent = "—";
      $("fc-origin").textContent = "—";
      $("fc-example").textContent = "—";
      $("fc-counter").textContent = "0 / 0";
      return;
    }

    $("fc-badge").textContent = `#${item.n}`;
    $("fc-word").textContent = item.w;
    $("fc-word-back").textContent = item.w;
    $("fc-phonetic").textContent = "Loading...";
    $("fc-meaning").textContent = "Loading...";
    $("fc-origin").textContent = "Loading...";
    $("fc-example").textContent = "—";
    $("fc-counter").textContent = `${state.fcIndex + 1} / ${state.fcList.length}`;

    const rec = window.SpellStorage.getRecord(item.w);
    $("btn-fc-bookmark").textContent = rec.bookmarked ? "★ Bookmarked" : "☆ Bookmark";

    const entry = await window.SpellDict.lookup(item.w);
    if (state.fcList[state.fcIndex]?.w === item.w) {
      $("fc-phonetic").textContent = entry.phonetic || "";
      $("fc-back-pos").textContent = entry.partOfSpeech || "Meaning & Origin";
      $("fc-meaning").textContent = entry.definition || "—";
      $("fc-origin").textContent = entry.origin || "—";
      $("fc-example").textContent = entry.example || "—";
    }
  }

  // ==================== WORD BANK / EXPLORER ====================
  function getGoodCachedCount() {
    let count = 0;
    for (const item of WORDS) {
      const k = item.w.toLowerCase();
      const extra = window.SPELLBEE_EXTRA_DICT?.[k];
      const c = window.SpellStorage.getCached(k);
      if ((extra && extra.definition) || window.SpellDict.hasGoodDefinition(c)) {
        count += 1;
      }
    }
    return count;
  }

  function updateFetchProgress() {
    const cached = getGoodCachedCount();
    const pct = Math.min(100, Math.round((cached / WORDS.length) * 100));
    $("fetch-progress-fill").style.width = `${pct}%`;
    $("fetch-status").textContent = `${cached.toLocaleString()} of ${WORDS.length.toLocaleString()} words have meanings cached locally (${pct}%).`;
  }

  async function startBatchFetch() {
    if (state.fetching) return;
    const limit = parseInt($("fetch-batch-size").value, 10) || 50;
    const uncached = WORDS.filter((x) => {
      const k = x.w.toLowerCase();
      if (window.SPELLBEE_EXTRA_DICT?.[k]) return false;
      const c = window.SpellStorage.getCached(k);
      return !window.SpellDict.hasGoodDefinition(c);
    }).slice(0, limit);

    if (uncached.length === 0) {
      showToast("All words are already cached!");
      return;
    }

    state.fetching = true;
    state.stopFetch = false;
    $("btn-batch-fetch").classList.add("hidden");
    $("btn-stop-fetch").classList.remove("hidden");

    let done = 0;
    for (const item of uncached) {
      if (state.stopFetch) break;
      await window.SpellDict.lookup(item.w);
      done += 1;
      updateFetchProgress();
      $("fetch-status").textContent = `Fetching "${item.w}" (${done}/${uncached.length})... ${window.SpellStorage.getCachedCount()} total cached.`;
      await new Promise((r) => setTimeout(r, 120));
    }

    state.fetching = false;
    $("btn-batch-fetch").classList.remove("hidden");
    $("btn-stop-fetch").classList.add("hidden");
    updateFetchProgress();
    refreshExplorer();
    showToast(state.stopFetch ? `Paused after caching ${done} words.` : `Fetched ${done} words!`);
  }

  function refreshExplorer() {
    updateFetchProgress();
    const query = $("explorer-search").value.trim().toLowerCase();
    const letter = $("explorer-letter").value;
    const status = $("explorer-status").value;

    state.filteredWords = WORDS.filter((item) => {
      if (letter !== "ALL" && item.w[0].toUpperCase() !== letter) return false;
      if (query && !item.w.toLowerCase().includes(query) && String(item.n) !== query) return false;
      const rec = window.SpellStorage.getRecord(item.w);
      if (status === "mastered" && rec.status !== "mastered") return false;
      if (status === "missed" && rec.status !== "missed") return false;
      if (status === "bookmarked" && !rec.bookmarked) return false;
      if (status === "unseen" && rec.status !== "unseen") return false;
      if (status === "cached" && !window.SpellStorage.getCached(item.w)) return false;
      return true;
    });

    const totalPages = Math.max(1, Math.ceil(state.filteredWords.length / PAGE_SIZE));
    if (state.explorerPage > totalPages) state.explorerPage = 1;
    $("explorer-count").textContent = `${state.filteredWords.length.toLocaleString()} words`;

    const start = (state.explorerPage - 1) * PAGE_SIZE;
    const slice = state.filteredWords.slice(start, start + PAGE_SIZE);
    const tbody = $("explorer-tbody");

    tbody.innerHTML = slice
      .map((item) => {
        const rec = window.SpellStorage.getRecord(item.w);
        const cached = window.SpellStorage.getCached(item.w);
        let statusBadge = `<span class="badge badge-soft">Unseen</span>`;
        if (rec.status === "mastered") statusBadge = `<span class="badge badge-ok">Mastered</span>`;
        else if (rec.status === "missed") statusBadge = `<span class="badge badge-miss">Missed</span>`;
        if (rec.bookmarked) statusBadge += ` <span class="badge badge-star">★</span>`;

        const preview = cached?.definition ? escapeHtml(cached.definition) : "Click word to fetch meaning & origin";
        return `
          <tr>
            <td>${item.n}</td>
            <td><button class="word-link" data-open="${escapeHtml(item.w)}">${escapeHtml(item.w)}</button></td>
            <td>${statusBadge}</td>
            <td class="preview-text">${preview}</td>
            <td>
              <button class="btn btn-ghost btn-sm" data-speak="${escapeHtml(item.w)}" title="Hear word">🔊</button>
              <button class="btn btn-ghost btn-sm" data-quiz="${escapeHtml(item.w)}" title="Quiz this word">Quiz</button>
            </td>
          </tr>
        `;
      })
      .join("");

    tbody.querySelectorAll("[data-open]").forEach((b) =>
      b.addEventListener("click", () => openWordModal(b.dataset.open))
    );
    tbody.querySelectorAll("[data-speak]").forEach((b) =>
      b.addEventListener("click", () => window.SpellVoice.speakWord(b.dataset.speak, false))
    );
    tbody.querySelectorAll("[data-quiz]").forEach((b) =>
      b.addEventListener("click", () => {
        const found = WORDS.find((x) => x.w === b.dataset.quiz);
        if (found) {
          switchTab("quiz");
          startSession([found], `Single word practice · ${found.w}`);
        }
      })
    );

    const pag = $("explorer-pagination");
    pag.innerHTML = `
      <button class="btn btn-ghost btn-sm" id="pg-prev" ${state.explorerPage <= 1 ? "disabled" : ""}>← Prev</button>
      <span class="badge badge-soft">Page ${state.explorerPage} / ${totalPages}</span>
      <button class="btn btn-ghost btn-sm" id="pg-next" ${state.explorerPage >= totalPages ? "disabled" : ""}>Next →</button>
    `;
    $("pg-prev")?.addEventListener("click", () => {
      if (state.explorerPage > 1) {
        state.explorerPage -= 1;
        refreshExplorer();
      }
    });
    $("pg-next")?.addEventListener("click", () => {
      if (state.explorerPage < totalPages) {
        state.explorerPage += 1;
        refreshExplorer();
      }
    });
  }

  // ==================== WORD DETAIL MODAL ====================
  async function openWordModal(wordName) {
    const item = WORDS.find((x) => x.w.toLowerCase() === wordName.toLowerCase());
    if (!item) return;
    state.modalWord = item;
    const rec = window.SpellStorage.getRecord(item.w);

    $("modal-serial").textContent = `#${item.n}`;
    $("modal-word-title").textContent = item.w;
    $("modal-phonetic").textContent = "";
    $("modal-pos").textContent = "Loading...";
    $("modal-meaning").textContent = "Loading from dictionary...";
    $("modal-origin").textContent = "Loading etymology...";
    $("modal-example").textContent = "—";
    $("modal-btn-bookmark").textContent = rec.bookmarked ? "★ Bookmarked" : "☆ Bookmark";
    $("word-modal").classList.remove("hidden");

    const entry = await window.SpellDict.lookup(item.w);
    if (state.modalWord?.w !== item.w) return;
    $("modal-phonetic").textContent = entry.phonetic || "";
    $("modal-pos").textContent = entry.partOfSpeech || "—";
    $("modal-meaning").textContent = entry.definition || "—";
    $("modal-origin").textContent = entry.origin || "—";
    $("modal-example").textContent = entry.example || "No example sentence available.";
  }

  // ==================== STATS & SETTINGS ====================
  function populateVoices() {
    const sel = $("voice-select");
    const voices = window.SpellVoice.getVoices();
    const settings = window.SpellStorage.getSettings();
    sel.innerHTML = `<option value="">Auto (Best English Voice)</option>`;
    for (const v of voices) {
      const opt = document.createElement("option");
      opt.value = v.voiceURI;
      opt.textContent = `${v.name} (${v.lang})`;
      if (v.voiceURI === settings.voiceURI) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  function refreshStatsTab() {
    const prog = window.SpellStorage.getProgress();
    const acc = prog.totalAttempts ? Math.round((prog.totalCorrect / prog.totalAttempts) * 100) : 0;
    $("st-attempts").textContent = prog.totalAttempts;
    $("st-accuracy").textContent = `${acc}%`;
    $("st-streak").textContent = prog.streak;
    $("st-best-streak").textContent = prog.bestStreak;

    // Per-letter mastery
    const map = {};
    for (const item of WORDS) {
      const l = item.w[0].toUpperCase();
      if (!map[l]) map[l] = { total: 0, mastered: 0 };
      map[l].total += 1;
      if (window.SpellStorage.getRecord(item.w).status === "mastered") map[l].mastered += 1;
    }

    $("letter-bars").innerHTML = Object.keys(map)
      .sort()
      .map((l) => {
        const { total, mastered } = map[l];
        const pct = Math.round((mastered / total) * 100);
        return `
          <div class="letter-bar-row">
            <span class="letter-bar-label">${l}</span>
            <div class="letter-bar-track"><div class="letter-bar-fill" style="width:${pct}%"></div></div>
            <span class="letter-bar-num">${mastered}/${total}</span>
          </div>
        `;
      })
      .join("");

    populateVoices();
  }

  // ==================== EVENT WIRING ====================
  function init() {
    populateLetters();
    updateHeaderStats();

    // Load saved settings into controls
    const settings = window.SpellStorage.getSettings();
    $("chk-autospeak").checked = settings.autoSpeak;
    $("chk-judge-voice").checked = settings.judgeVoice;
    $("chk-sound-fx").checked = settings.soundFx;
    $("rate-range").value = settings.rate;
    $("rate-val").textContent = `${Number(settings.rate).toFixed(2)}x`;

    // Nav tabs
    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    // Mode change visibility
    $("quiz-mode").addEventListener("change", () => {
      const mode = $("quiz-mode").value;
      $("letter-filter-group").classList.toggle("hidden", mode !== "letter");
      $("range-filter-group").classList.toggle("hidden", mode !== "range");
    });

    $("btn-start-session").addEventListener("click", () => startSession());
    $("btn-speak").addEventListener("click", () => state.currentWord && window.SpellVoice.speakWord(state.currentWord.w, false));
    $("btn-speak-slow").addEventListener("click", () => state.currentWord && window.SpellVoice.speakWord(state.currentWord.w, true));
    $("btn-skip").addEventListener("click", nextWord);

    $("btn-show-hint").addEventListener("click", () => {
      if (!state.currentWord) return;
      const w = state.currentWord.w;
      const hint = w[0].toUpperCase() + " " + Array(w.length - 1).fill("_").join(" ");
      $("hint-line").textContent = `${hint} (${w.length} letters)`;
    });

    $("btn-bookmark").addEventListener("click", () => {
      if (!state.currentWord) return;
      const marked = window.SpellStorage.toggleBookmark(state.currentWord.w);
      $("btn-bookmark").classList.toggle("active", marked);
      $("btn-bookmark").textContent = marked ? "★" : "☆";
      showToast(marked ? "Bookmarked for revision" : "Removed bookmark");
    });

    $("spelling-form").addEventListener("submit", (e) => {
      e.preventDefault();
      if (state.answered) nextWord();
      else checkSpelling();
    });
    $("btn-next").addEventListener("click", nextWord);
    $("btn-next-bottom").addEventListener("click", nextWord);
    $("btn-mark-mastered").addEventListener("click", () => {
      if (!state.currentWord) return;
      window.SpellStorage.setStatus(state.currentWord.w, "mastered");
      updateHeaderStats();
      showToast(`"${state.currentWord.w}" marked as Mastered!`);
    });
    $("btn-retry-word").addEventListener("click", () => loadCurrentWord());

    // Judge Q&A
    document.querySelectorAll(".chip-btn[data-ask]").forEach((btn) => {
      btn.addEventListener("click", () => handleJudgeAsk(btn.dataset.ask));
    });
    $("judge-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const val = $("judge-input").value;
      $("judge-input").value = "";
      handleJudgeAsk(val);
    });

    $("btn-mic").addEventListener("click", () => {
      const btn = $("btn-mic");
      if (!window.SpellVoice.supportsRecognition()) {
        showToast("Voice input isn't supported in this browser — type your question instead.");
        return;
      }
      btn.classList.add("listening");
      window.SpellVoice.listenOnce(
        (text) => handleJudgeAsk(text),
        (err) => showToast(err),
        () => btn.classList.remove("listening")
      );
    });

    // Settings toggles
    $("chk-autospeak").addEventListener("change", (e) => window.SpellStorage.updateSettings({ autoSpeak: e.target.checked }));
    $("chk-judge-voice").addEventListener("change", (e) => window.SpellStorage.updateSettings({ judgeVoice: e.target.checked }));
    $("chk-sound-fx").addEventListener("change", (e) => window.SpellStorage.updateSettings({ soundFx: e.target.checked }));
    $("voice-select").addEventListener("change", (e) => window.SpellStorage.updateSettings({ voiceURI: e.target.value }));
    $("rate-range").addEventListener("input", (e) => {
      const val = parseFloat(e.target.value);
      $("rate-val").textContent = `${val.toFixed(2)}x`;
      window.SpellStorage.updateSettings({ rate: val });
    });
    $("btn-test-voice").addEventListener("click", () => window.SpellVoice.speakWord("Welcome to the Kenbridge Spelling Bee. Your word is Accommodate."));
    document.addEventListener("spellbee:voicesready", populateVoices);

    // Revision actions
    $("btn-quiz-missed").addEventListener("click", () => {
      const missed = WORDS.filter((x) => window.SpellStorage.getRecord(x.w).status === "missed");
      if (!missed.length) return showToast("No missed words yet!");
      switchTab("quiz");
      startSession(shuffle(missed), `Revising missed words (${missed.length})`);
    });
    $("btn-quiz-bookmarked").addEventListener("click", () => {
      const bm = WORDS.filter((x) => window.SpellStorage.getRecord(x.w).bookmarked);
      if (!bm.length) return showToast("No bookmarked words yet!");
      switchTab("quiz");
      startSession(shuffle(bm), `Bookmarked words (${bm.length})`);
    });
    $("btn-go-fetch").addEventListener("click", () => switchTab("explorer"));

    // Flashcards
    $("fc-source").addEventListener("change", loadFlashcardDeck);
    $("flashcard").addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      $("flashcard").classList.toggle("flipped");
    });
    $("btn-fc-speak").addEventListener("click", () => {
      const item = state.fcList[state.fcIndex];
      if (item) window.SpellVoice.speakWord(item.w, false);
    });
    $("btn-fc-prev").addEventListener("click", () => {
      if (!state.fcList.length) return;
      state.fcIndex = (state.fcIndex - 1 + state.fcList.length) % state.fcList.length;
      renderFlashcard();
    });
    $("btn-fc-next").addEventListener("click", () => {
      if (!state.fcList.length) return;
      state.fcIndex = (state.fcIndex + 1) % state.fcList.length;
      renderFlashcard();
    });
    $("btn-fc-master").addEventListener("click", () => {
      const item = state.fcList[state.fcIndex];
      if (!item) return;
      window.SpellStorage.setStatus(item.w, "mastered");
      updateHeaderStats();
      showToast(`"${item.w}" marked Mastered`);
      refreshRevisionTab();
    });
    $("btn-fc-bookmark").addEventListener("click", () => {
      const item = state.fcList[state.fcIndex];
      if (!item) return;
      const bm = window.SpellStorage.toggleBookmark(item.w);
      $("btn-fc-bookmark").textContent = bm ? "★ Bookmarked" : "☆ Bookmark";
    });

    // Explorer & Batch Fetcher
    $("explorer-search").addEventListener("input", () => {
      state.explorerPage = 1;
      refreshExplorer();
    });
    $("explorer-letter").addEventListener("change", () => {
      state.explorerPage = 1;
      refreshExplorer();
    });
    $("explorer-status").addEventListener("change", () => {
      state.explorerPage = 1;
      refreshExplorer();
    });
    $("btn-batch-fetch").addEventListener("click", startBatchFetch);
    $("btn-stop-fetch").addEventListener("click", () => (state.stopFetch = true));

    // Modal
    $("btn-close-modal").addEventListener("click", () => $("word-modal").classList.add("hidden"));
    $("word-modal").addEventListener("click", (e) => {
      if (e.target === $("word-modal")) $("word-modal").classList.add("hidden");
    });
    $("modal-btn-refresh")?.addEventListener("click", async () => {
      if (!state.modalWord) return;
      $("modal-meaning").textContent = "Re-fetching from all sources...";
      $("modal-origin").textContent = "Searching etymology...";
      const entry = await window.SpellDict.lookup(state.modalWord.w, true);
      if (state.modalWord) {
        $("modal-phonetic").textContent = entry.phonetic || "";
        $("modal-pos").textContent = entry.partOfSpeech || "—";
        $("modal-meaning").textContent = entry.definition || "—";
        $("modal-origin").textContent = entry.origin || "—";
        $("modal-example").textContent = entry.example || "No example sentence available.";
        refreshExplorer();
        showToast(`Refreshed "${state.modalWord.w}"`);
      }
    });
    $("modal-btn-speak").addEventListener("click", () => state.modalWord && window.SpellVoice.speakWord(state.modalWord.w, false));
    $("modal-btn-bookmark").addEventListener("click", () => {
      if (!state.modalWord) return;
      const bm = window.SpellStorage.toggleBookmark(state.modalWord.w);
      $("modal-btn-bookmark").textContent = bm ? "★ Bookmarked" : "☆ Bookmark";
      refreshExplorer();
    });
    $("modal-btn-master").addEventListener("click", () => {
      if (!state.modalWord) return;
      window.SpellStorage.setStatus(state.modalWord.w, "mastered");
      updateHeaderStats();
      showToast(`"${state.modalWord.w}" marked Mastered`);
      refreshExplorer();
    });
    $("modal-btn-quiz").addEventListener("click", () => {
      if (!state.modalWord) return;
      $("word-modal").classList.add("hidden");
      switchTab("quiz");
      startSession([state.modalWord], `Single word practice · ${state.modalWord.w}`);
    });

    // Backup & Reset
    $("btn-export-data").addEventListener("click", () => {
      const data = window.SpellStorage.exportAll();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `spellbee-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("Backup downloaded!");
    });
    $("input-import-data").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          window.SpellStorage.importAll(JSON.parse(reader.result));
          updateHeaderStats();
          refreshStatsTab();
          showToast("Backup imported successfully!");
        } catch {
          showToast("Invalid backup JSON file.");
        }
      };
      reader.readAsText(file);
    });
    $("btn-reset-progress").addEventListener("click", () => {
      if (!confirm("Reset all spelling progress and streaks? (Cached meanings & origins will be kept.)")) return;
      window.SpellStorage.resetProgress();
      updateHeaderStats();
      refreshStatsTab();
      showToast("Progress reset.");
    });

    // Keyboard shortcuts
    document.addEventListener("keydown", (e) => {
      if (e.altKey && e.key.toLowerCase() === "p" && state.currentWord) {
        e.preventDefault();
        window.SpellVoice.speakWord(state.currentWord.w, e.shiftKey);
      } else if (e.altKey && e.key.toLowerCase() === "m" && state.currentWord) {
        e.preventDefault();
        handleJudgeAsk("meaning");
      } else if (e.altKey && e.key.toLowerCase() === "o" && state.currentWord) {
        e.preventDefault();
        handleJudgeAsk("origin");
      }
    });

    document.addEventListener("spellbee:storageready", () => {
      updateHeaderStats();
      updateFetchProgress();
    });

    // Restore saved quiz session after hard refresh (or start fresh if none exists)
    window.SpellStorage.ready().then(() => {
      const saved = window.SpellStorage.getSession();
      if (saved && Array.isArray(saved.queue) && saved.queue.length > 0 && saved.index < saved.queue.length) {
        state.queue = saved.queue;
        state.index = saved.index;
        state.sessionCorrect = saved.sessionCorrect || 0;
        state.sessionAnswered = saved.sessionAnswered || 0;
        $("session-label").textContent = saved.label || `Resumed session · ${state.queue.length} words`;
        updateHeaderStats();
        updateSessionProgress();
        loadCurrentWord();
      } else {
        startSession();
      }
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
