# SpellBee Studio

Interactive **voice dictation & revision platform** built for the **Kenbridge School Kalaburagi — Spelling Bee Competition (2026–27), Secondary School (Grades IX–XII)** word list (**1,538 unique words**, cleaned from the 10-page PDF).

## Features

- **Voice Dictation Quiz Stage**: Speaks each word aloud using Web Speech API (with voice selector and normal/slow speed). Type the spelling and get instant right/wrong feedback with letter-by-letter diff highlighting.
- **Interactive Spelling Bee Judge**: Ask questions by clicking buttons, typing, or using your microphone (`SpeechRecognition`):
  - Meaning / Definition
  - Origin / Etymology
  - Use in a Sentence
  - Part of Speech
  - Letter Count / Repeat Slowly
  - The judge automatically **masks the target word** in clues so it doesn't spoil the spelling.
- **Meanings & Origins for All Words**: Fetches definitions, phonetics, examples, and etymologies on demand from **Free Dictionary API** and **Wiktionary**, caching them permanently in `localStorage`. Includes a **batch-fetcher** in the Word Bank tab to cache words ahead of time.
- **Revision Lab**: Tracks missed, bookmarked, mastered, and unseen words. Includes one-click **Quiz Missed Words** and interactive **flip flashcards**.
- **Word Bank Explorer**: Search and filter all 1,538 words by letter, status, or cached definitions. Click any word to view its full meaning, origin, pronunciation, and example.
- **Progress & Backup**: Accuracy, streaks, per-letter mastery chart, sound chimes, and JSON export/import backup.

## Word List Cleanup Notes

From the original 1,540-row school PDF:
- Removed `#1333 "WORDS"` (copy-paste header artifact in the PDF).
- Deduplicated `#1205 "Quinoa"` (already listed at `#1194`).
- Normalized `#1425 "synchronisation"` capitalization.
- Total unique words: **1,538**.

## Running / Hosting

No build step required! Just open `index.html` in a modern browser (Chrome or Edge recommended for the best voice dictation and microphone support).

### Deploy with GitHub Pages
1. Go to your repo **Settings → Pages**.
2. Under **Build and deployment**, select **Deploy from a branch**.
3. Choose `main` and `/ (root)`, then click **Save**.
4. Your live app will be available at `https://smpneel0212-commits.github.io/Spellbee/`.
