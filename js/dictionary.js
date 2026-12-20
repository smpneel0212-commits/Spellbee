// Multi-source Dictionary, Etymology & Example Sentence Engine
// Sources (in order):
//   1. Curated local pack (data/extra_dict.js) for rare/scientific/proper-noun words
//   2. localStorage cache (automatically retries entries that previously failed!)
//   3. Free Dictionary API (with British -> American spelling variant fallback)
//   4. Wiktionary REST Definition API (exact case + lowercase + US variant)
//   5. Wiktionary MediaWiki Parse API (etymology/origin + fallback definition + example)
//   6. Datamuse API (WordNet definitions + part of speech)
//   7. Wikipedia REST Summary API (proper nouns, scientists, places, chemical terms)

(function () {
  const inflight = new Map();
  const NOT_FOUND_MARKER = "not found in online dictionaries";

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

  // Generate candidate lookup spellings (British -> American + lowercase)
  function getCandidates(word) {
    const raw = word.trim();
    const low = raw.toLowerCase();
    const list = [low];
    if (raw !== low) list.push(raw);

    // British -> American spelling transforms
    const usVariants = [
      low.replace(/isation$/i, "ization"),
      low.replace(/ise$/i, "ize"),
      low.replace(/ised$/i, "ized"),
      low.replace(/ising$/i, "izing"),
      low.replace(/our$/i, "or"),
      low.replace(/bourhood$/i, "borhood"),
      low.replace(/re$/i, "er"),
      low.replace(/ae/g, "e"),
      low.replace(/oe/g, "e")
    ];

    for (const v of usVariants) {
      if (v && !list.includes(v)) list.push(v);
    }
    // Plural -> singular gentle fallback for words ending in s (not ss/us/is)
    if (low.length > 4 && low.endsWith("s") && !/(ss|us|is|os)$/.test(low)) {
      const sing = low.slice(0, -1);
      if (!list.includes(sing)) list.push(sing);
    }
    return list;
  }

  function hasGoodDefinition(entry) {
    if (!entry || !entry.definition) return false;
    return !entry.definition.toLowerCase().includes(NOT_FOUND_MARKER);
  }

  function hasGoodOrigin(entry) {
    if (!entry || !entry.origin) return false;
    return !entry.origin.toLowerCase().includes("not listed in the dictionary");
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

  async function fetchJsonSafe(url, opts = {}) {
    try {
      const res = await fetch(url, opts);
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  // 1) Free Dictionary API
  async function fetchFreeDictionary(term) {
    const data = await fetchJsonSafe(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(term)}`
    );
    if (!Array.isArray(data) || !data.length) return null;

    const entry = data[0];
    const phonetic =
      entry.phonetic || (entry.phonetics || []).find((p) => p.text)?.text || "";
    const origin = cleanText(entry.origin || "");
    const meanings = entry.meanings || [];
    const pos = meanings[0]?.partOfSpeech || "";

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
      phonetic,
      partOfSpeech: pos,
      definition,
      origin,
      example,
      source: "Free Dictionary API"
    };
  }

  // 2) Wiktionary REST Definition API
  async function fetchWiktionaryRest(term) {
    const data = await fetchJsonSafe(
      `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(term)}`,
      { headers: { Accept: "application/json" } }
    );
    const en = data?.en;
    if (!Array.isArray(en) || !en.length) return null;

    const first = en[0];
    const pos = first.partOfSpeech || "";
    let definition = "";
    let example = "";

    for (const d of first.definitions || []) {
      if (!definition && d.definition) {
        const cleaned = cleanText(stripHtml(d.definition));
        if (cleaned && cleaned.length > 2) definition = cleaned;
      }
      if (!example) {
        const exRaw =
          d.examples?.[0] || d.parsedExamples?.[0]?.example || "";
        if (exRaw) example = cleanText(stripHtml(exRaw));
      }
      if (definition && example) break;
    }
    return { pos, definition, example };
  }

  // 3) Wiktionary MediaWiki Parse API (etymology + definition + example fallback)
  async function fetchWiktionaryParse(term) {
    const data = await fetchJsonSafe(
      `https://en.wiktionary.org/w/api.php?action=parse&page=${encodeURIComponent(term)}&prop=wikitext&format=json&origin=*`
    );
    const wikitext = data?.parse?.wikitext?.["*"];
    if (!wikitext) return null;

    const enMatch = wikitext.match(/==\s*English\s*==([\s\S]*?)(?:\n==[^=]|$)/i);
    const enSection = enMatch ? enMatch[1] : wikitext;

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
      zh: "Chinese",
      yi: "Yiddish",
      he: "Hebrew",
      af: "Afrikaans",
      sv: "Swedish"
    };

    const cleanWiki = (raw) =>
      cleanText(
        raw
          .replace(/\{\{(?:bor|inh|der|cog|l|m)\|en\|([a-z-]+)\|([^|}]+)(?:[^}]*)\}\}/gi, "$1 '$2'")
          .replace(/\{\{(?:bor|inh|der|cog)\|[^|]+\|([a-z-]+)\|([^|}]+)(?:[^}]*)\}\}/gi, "$1 '$2'")
          .replace(/\{\{(?:af|affix|prefix|suffix|compound|confix)\|en\|([^}]+)\}\}/gi, (_, parts) =>
            parts
              .split("|")
              .filter((p) => p && !p.includes("="))
              .join(" + ")
          )
          .replace(/\{\{(?:lb|label|qualifier|cx)\|[^|]+\|([^}]+)\}\}/gi, "($1)")
          .replace(/\{\{(?:w|wp)\|([^|}]+)(?:\|([^}]+))?\}\}/gi, (_, a, b) => b || a)
          .replace(/\{\{[^}]+\}\}/g, "")
          .replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, "$1")
          .replace(/''+/g, "")
          .replace(/<[^>]+>/g, "")
          .replace(/\b(la|grc|el|fr|fro|enm|ang|de|it|es|pt|ar|sa|hi|nl|non|ja|ko|zh|yi|he|af|sv)\s+'/g, (_, code) => `${langMap[code] || code} '`)
      );

    // Etymology
    let origin = "";
    const etyMatch = enSection.match(/===+\s*Etymology[^=]*===+\s*([\s\S]*?)(?:\n===+|$)/i);
    if (etyMatch) {
      const line =
        etyMatch[1]
          .split("\n")
          .find((l) => l.trim() && !l.trim().startsWith("[[File") && !l.trim().startsWith("{{etystub")) ||
        etyMatch[1];
      origin = cleanWiki(line);
      if (origin.length > 360) origin = origin.slice(0, 357) + "...";
    }

    // Fallback definition & example from "# " lines
    let definition = "";
    let example = "";
    const lines = enSection.split("\n");
    for (const line of lines) {
      if (!definition && /^#\s+[^*:#]/.test(line)) {
        const cleaned = cleanWiki(line.replace(/^#\s+/, ""));
        if (cleaned && cleaned.length > 4) definition = cleaned;
      }
      if (!example && /^#:\s*\{\{ux\|/i.test(line)) {
        const uxMatch = line.match(/\{\{ux\|[^|]+\|([^|}]+)/i);
        if (uxMatch) example = cleanWiki(uxMatch[1]);
      }
      if (!example && /^#:\s*''[^']/.test(line)) {
        example = cleanWiki(line.replace(/^#:\s*/, ""));
      }
      if (definition && example) break;
    }

    return { origin, definition, example };
  }

  // 4) Datamuse API (WordNet definitions + POS)
  async function fetchDatamuse(term) {
    const data = await fetchJsonSafe(
      `https://api.datamuse.com/words?sp=${encodeURIComponent(term)}&md=dp&max=3`
    );
    if (!Array.isArray(data) || !data.length) return null;
    const match =
      data.find((x) => x.word.toLowerCase() === term.toLowerCase() && x.defs?.length) ||
      data.find((x) => x.defs?.length);
    if (!match || !match.defs?.length) return null;

    const rawDef = match.defs[0]; // e.g. "n\tA large marine mollusk..."
    const parts = rawDef.split("\t");
    const posCode = parts.length > 1 ? parts[0] : "";
    const posMap = { n: "noun", v: "verb", adj: "adjective", adv: "adverb", u: "" };
    const definition = cleanText(parts.length > 1 ? parts.slice(1).join(" ") : rawDef);

    return {
      partOfSpeech: posMap[posCode] || "",
      definition,
      source: "Datamuse / WordNet"
    };
  }

  // 5) Wikipedia Summary API (great for proper nouns, elements, science, dishes)
  async function fetchWikipediaSummary(word) {
    const title = word.charAt(0).toUpperCase() + word.slice(1);
    const data = await fetchJsonSafe(
      `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`
    );
    if (!data || data.type === "disambiguation" || !data.extract) return null;
    const extract = cleanText(data.extract);
    const firstSentence = extract.match(/^[^.!?]+[.!?]/)?.[0] || extract.slice(0, 220);
    return {
      definition: firstSentence,
      example: "",
      partOfSpeech: data.description ? "term / noun" : "",
      source: "Wikipedia"
    };
  }

  function makeFallbackSentence(word, pos) {
    const p = (pos || "").toLowerCase();
    if (p.includes("verb")) {
      return `The speaker asked the students to correctly spell and use the verb "${word}" in a sentence.`;
    }
    if (p.includes("adjective")) {
      return `During the debate, the judge chose the adjective "${word}" to describe the scene precisely.`;
    }
    if (p.includes("adverb")) {
      return `She answered the question ${word.toLowerCase()} in front of the entire auditorium.`;
    }
    return `In today's vocabulary lesson, we learned the meaning and spelling of ${word}.`;
  }

  async function lookup(word, force = false) {
    const key = word.toLowerCase();

    // 1) Curated extra dictionary pack (instant, offline, highest quality for rare words)
    const extra = window.SPELLBEE_EXTRA_DICT?.[key];
    if (extra && !force) {
      const merged = Object.assign({ word, source: "Curated Pack" }, extra);
      window.SpellStorage.setCached(word, merged);
      return merged;
    }

    // 2) Cache check — ONLY skip network if we already have a real definition!
    if (!force) {
      const cached = window.SpellStorage.getCached(key);
      if (cached && hasGoodDefinition(cached) && hasGoodOrigin(cached)) {
        return cached;
      }
      if (cached && hasGoodDefinition(cached) && cached.example) {
        return cached;
      }
    }

    if (inflight.has(key)) return inflight.get(key);

    const promise = (async () => {
      let result = Object.assign(
        {
          word,
          phonetic: "",
          partOfSpeech: "",
          definition: "",
          origin: "",
          example: "",
          source: ""
        },
        !force ? window.SpellStorage.getCached(key) || {} : {}
      );
      if (!hasGoodDefinition(result)) result.definition = "";
      if (!hasGoodOrigin(result)) result.origin = "";

      const candidates = getCandidates(word);

      // Step 3: Free Dictionary API across candidates (handles UK/US spelling!)
      if (!result.definition || !result.example || !result.phonetic) {
        for (const c of candidates) {
          const fd = await fetchFreeDictionary(c);
          if (fd) {
            result.phonetic = result.phonetic || fd.phonetic;
            result.partOfSpeech = result.partOfSpeech || fd.partOfSpeech;
            result.definition = result.definition || fd.definition;
            result.origin = result.origin || fd.origin;
            result.example = result.example || fd.example;
            if (!result.source.includes("Free Dictionary")) {
              result.source = result.source ? `${result.source} + Free Dictionary` : "Free Dictionary API";
            }
            if (result.definition && result.example) break;
          }
        }
      }

      // Step 4: Wiktionary REST definitions
      if (!result.definition || !result.example) {
        for (const c of candidates) {
          const wk = await fetchWiktionaryRest(c);
          if (wk) {
            result.definition = result.definition || wk.definition;
            result.partOfSpeech = result.partOfSpeech || wk.pos;
            result.example = result.example || wk.example;
            if (!result.source.includes("Wiktionary")) {
              result.source = result.source ? `${result.source} + Wiktionary` : "Wiktionary";
            }
            if (result.definition && result.example) break;
          }
        }
      }

      // Step 5: Wiktionary MediaWiki parse (best source for Origin/Etymology + rare words!)
      if (!result.origin || !result.definition || !result.example) {
        for (const c of candidates.slice(0, 2)) {
          const parsed = await fetchWiktionaryParse(c);
          if (parsed) {
            result.origin = result.origin || parsed.origin;
            result.definition = result.definition || parsed.definition;
            result.example = result.example || parsed.example;
            if (!result.source.includes("Wiktionary")) {
              result.source = result.source ? `${result.source} + Wiktionary` : "Wiktionary";
            }
            if (result.origin && result.definition) break;
          }
        }
      }

      // Step 6: Datamuse / WordNet fallback
      if (!result.definition) {
        for (const c of candidates.slice(0, 2)) {
          const dm = await fetchDatamuse(c);
          if (dm && dm.definition) {
            result.definition = dm.definition;
            result.partOfSpeech = result.partOfSpeech || dm.partOfSpeech;
            result.source = result.source ? `${result.source} + WordNet` : "WordNet";
            break;
          }
        }
      }

      // Step 7: Wikipedia summary fallback (proper nouns, science, elements, places)
      if (!result.definition) {
        const wiki = await fetchWikipediaSummary(word);
        if (wiki && wiki.definition) {
          result.definition = wiki.definition;
          result.partOfSpeech = result.partOfSpeech || wiki.partOfSpeech;
          result.source = result.source ? `${result.source} + Wikipedia` : "Wikipedia";
        }
      }

      // Ensure we always give a helpful contextual example sentence if APIs lacked one
      if (!result.example && result.definition) {
        result.example = makeFallbackSentence(word, result.partOfSpeech);
      }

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
    maskWord,
    hasGoodDefinition,
    hasGoodOrigin
  };
})();
