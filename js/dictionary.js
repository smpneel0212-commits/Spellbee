// Hybrid Dictionary & Etymology lookup engine
// Combines localStorage cache + Free Dictionary API + Wiktionary REST/MediaWiki API

(function () {
  const inflight = new Map();

  function stripHtml(html) {
    if (!html) return "";
    const div = document.createElement("div");
    div.innerHTML = html;
    return (div.textContent || div.innerText || "").replace(/\s+/g, " ").trim();
  }

  function cleanText(text) {
    if (!text) return "";
    return text
      .replace(/\[\d+\]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  // Mask target word in quiz clues so judge never spoils the spelling!
  function maskWord(text, word) {
    if (!text || !word) return text || "";
    const base = word.trim();
    const stem = base.length > 5 ? base.slice(0, base.length - 1) : base;
    const patterns = [escapeRegex(base)];
    if (stem.length >= 5) patterns.push(escapeRegex(stem) + "[a-z]*");
    const re = new RegExp(`\\b(${patterns.join("|")})\\b`, "gi");
    return text.replace(re, "_____");
  }

  async function fetchFreeDictionary(word) {
    const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data) || !data.length) return null;

    const entry = data[0];
    const phonetic =
      entry.phonetic ||
      (entry.phonetics || []).find((p) => p.text)?.text ||
      "";
    const origin = cleanText(entry.origin || "");

    const meanings = entry.meanings || [];
    const firstMeaning = meanings[0];
    const pos = firstMeaning?.partOfSpeech || "";

    let definition = "";
    let example = "";
    for (const m of meanings) {
      for (const d of m.definitions || []) {
        if (!definition && d.definition) definition = cleanText(d.definition);
        if (!example && d.example) example = cleanText(d.example);
        if (definition && example) break;
      }
      if (definition && example) break;
    }

    return {
      word,
      phonetic,
      partOfSpeech: pos,
      definition,
      origin,
      example,
      source: "Free Dictionary API"
    };
  }

  async function fetchWiktionaryDefinition(word) {
    const url = `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word.toLowerCase())}`;
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) return null;
    const data = await res.json();
    const en = data.en;
    if (!Array.isArray(en) || !en.length) return null;

    const first = en[0];
    const pos = first.partOfSpeech || "";
    const defObj = (first.definitions || []).find((d) => d.definition);
    const definition = defObj ? cleanText(stripHtml(defObj.definition)) : "";
    const exRaw = defObj?.examples?.[0] || defObj?.parsedExamples?.[0]?.example || "";
    const example = exRaw ? cleanText(stripHtml(exRaw)) : "";

    return { pos, definition, example };
  }

  async function fetchWiktionaryEtymology(word) {
    const target = word.toLowerCase();
    const url =
      `https://en.wiktionary.org/w/api.php?action=parse&page=${encodeURIComponent(target)}` +
      `&prop=wikitext&format=json&origin=*`;
    const res = await fetch(url);
    if (!res.ok) return "";
    const data = await res.json();
    const wikitext = data?.parse?.wikitext?.["*"];
    if (!wikitext) return "";

    // Slice the English section
    const enMatch = wikitext.match(/==\s*English\s*==([\s\S]*?)(?:\n==[^=]|$)/i);
    const enSection = enMatch ? enMatch[1] : wikitext;

    // Extract Etymology block
    const etyMatch = enSection.match(/===+\s*Etymology[^=]*===+\s*([\s\S]*?)(?:\n===+|$)/i);
    if (!etyMatch) return "";

    let raw = etyMatch[1].split("\n").find((line) => line.trim() && !line.trim().startsWith("{{" ) && !line.trim().startsWith("[[File")) || etyMatch[1];
    // Handle common Wiktionary templates cleanly
    raw = raw
      .replace(/\{\{(?:bor|inh|der|cog|l|m)\|en\|([a-z-]+)\|([^|}]+)(?:[^}]*)\}\}/gi, "$1 '$2'")
      .replace(/\{\{(?:bor|inh|der|cog)\|[^|]+\|([a-z-]+)\|([^|}]+)(?:[^}]*)\}\}/gi, "$1 '$2'")
      .replace(/\{\{(?:af|affix|prefix|suffix|compound|confix)\|en\|([^}]+)\}\}/gi, (_, parts) =>
        parts
          .split("|")
          .filter((p) => p && !p.includes("="))
          .join(" + ")
      )
      .replace(/\{\{(?:w|wp)\|([^|}]+)(?:\|([^}]+))?\}\}/gi, (_, a, b) => b || a)
      .replace(/\{\{[^}]+\}\}/g, "")
      .replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, "$1")
      .replace(/''+/g, "")
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim();

    // Expand common language codes for readability
    const langMap = {
      la: "Latin",
      grc: "Ancient Greek",
      el: "Greek",
      fr: "French",
      fro: "Old French",
      enm: "Middle English",
      ang: "Old English",
      de: "German",
      it: "Italian",
      es: "Spanish",
      pt: "Portuguese",
      ar: "Arabic",
      sa: "Sanskrit",
      hi: "Hindi",
      nl: "Dutch",
      non: "Old Norse",
      ja: "Japanese",
      ko: "Korean",
      zh: "Chinese"
    };
    raw = raw.replace(/\b(la|grc|el|fr|fro|enm|ang|de|it|es|pt|ar|sa|hi|nl|non|ja|ko|zh)\s+'/g, (_, code) => `${langMap[code] || code} '`);

    if (raw.length > 360) raw = raw.slice(0, 357) + "...";
    return cleanText(raw);
  }

  async function lookup(word, force = false) {
    const key = word.toLowerCase();
    if (!force) {
      const cached = window.SpellStorage.getCached(key);
      if (cached && cached.definition) return cached;
    }

    if (inflight.has(key)) return inflight.get(key);

    const promise = (async () => {
      let result = {
        word,
        phonetic: "",
        partOfSpeech: "",
        definition: "",
        origin: "",
        example: "",
        source: ""
      };

      // 1) Free Dictionary API
      try {
        const fd = await fetchFreeDictionary(word);
        if (fd) result = Object.assign(result, fd);
      } catch {
        // Fallback below
      }

      // 2) Wiktionary definition fallback (great for biology/chemistry/rare words)
      if (!result.definition) {
        try {
          const wk = await fetchWiktionaryDefinition(word);
          if (wk) {
            result.definition = wk.definition || result.definition;
            result.partOfSpeech = result.partOfSpeech || wk.pos;
            result.example = result.example || wk.example;
            result.source = result.source ? `${result.source} + Wiktionary` : "Wiktionary";
          }
        } catch {
          // Ignore
        }
      }

      // 3) Wiktionary etymology/origin (most words in Free Dictionary lack origin)
      if (!result.origin) {
        try {
          const ety = await fetchWiktionaryEtymology(word);
          if (ety) {
            result.origin = ety;
            if (!result.source.includes("Wiktionary")) {
              result.source = result.source ? `${result.source} + Wiktionary` : "Wiktionary";
            }
          }
        } catch {
          // Ignore
        }
      }

      // Save to cache even if partial so we don't spam APIs on missing entries
      if (!result.definition) {
        result.definition = "Definition not found in online dictionaries. Try viewing on Wiktionary.";
      }
      if (!result.origin) {
        result.origin = "Origin/etymology not listed in the dictionary source for this word.";
      }
      result.fetchedAt = Date.now();
      window.SpellStorage.setCached(word, result);
      return result;
    })();

    inflight.set(key, promise);
    try {
      return await promise;
    } finally {
      inflight.delete(key);
    }
  }

  window.SpellDict = {
    lookup,
    maskWord
  };
})();
