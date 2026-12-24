// osascript -l JavaScript picture-text.jxa.js <file...>
//
// One JSON line per picture: the lines of text in it, how tall each is (as a share
// of the picture), and its words, each with 1 when a dictionary knows it. Uses what
// macOS brings along (Vision, NSSpellChecker): nothing to install, nothing leaves
// the machine.

ObjC.import('Vision');
ObjC.import('Foundation');
ObjC.import('AppKit');

function run(files) {
  const checker = $.NSSpellChecker.sharedSpellChecker;
  const available = ObjC.deepUnwrap(checker.availableLanguages);
  const pick = (langs) => langs
    .map((l) => available.find((h) => h === l || h.startsWith(`${l}_`) || h.startsWith(`${l}-`)))
    .filter(Boolean);
  const LATIN = pick(['en', 'fr', 'pl', 'es']);
  const CYRILLIC = pick(['uk', 'ru']);

  // A dictionary passes unread what is written in another alphabet or in capitals,
  // and words glued together with a capital inside. So each word goes to its own
  // alphabet, in small letters or with one capital at the start.
  const known = new Map();
  const passes = (word, lang) => Number(
    checker.checkSpellingOfStringStartingAtLanguageWrapInSpellDocumentWithTagWordCount(word, 0, lang, false, 0, null).length,
  ) === 0;
  const isWord = (word) => {
    if (!known.has(word)) {
      const small = word.toLowerCase();
      const forms = [small, small[0].toUpperCase() + small.slice(1)];
      const langs = /[\u0400-\u04ff]/.test(word) ? CYRILLIC : LATIN;
      known.set(word, forms.some((form) => langs.some((lang) => passes(form, lang))));
    }
    return known.get(word);
  };

  const read = (file) => {
    const record = { file, lines: [] };
    try {
      const handler = $.VNImageRequestHandler.alloc.initWithURLOptions($.NSURL.fileURLWithPath(file), $.NSDictionary.dictionary);
      const request = $.VNRecognizeTextRequest.alloc.init;
      request.recognitionLevel = 0; // accurate
      request.usesLanguageCorrection = false; // a corrected word would look like a real one
      if (!handler.performRequestsError($.NSArray.arrayWithObject(request), Ref())) return { ...record, error: 'could not be read' };
      const found = request.results;
      for (let i = 0; i < Number(found.count); i++) {
        const line = found.objectAtIndex(i);
        const best = line.topCandidates(1).objectAtIndex(0);
        if (Number(best.confidence) < 0.5) continue;
        const text = ObjC.unwrap(best.string);
        record.lines.push({
          text,
          height: Math.round(Number(line.boundingBox.size.height) * 1000) / 1000,
          words: (text.match(/\p{L}{3,}/gu) || []).map((w) => [w, isWord(w) ? 1 : 0]),
        });
      }
    } catch (e) {
      record.error = String(e).slice(0, 120);
    }
    return record;
  };
  return files.map((file) => JSON.stringify(read(file))).join('\n');
}
