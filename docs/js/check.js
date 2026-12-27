// Spelling and grammar, checked on this device by Harper. Nothing you write is sent anywhere.
let engine, known = new Set();
const OWN = ('Onshape Thonny Fusion PETG PLA TPU ABS ASA filament NeoPixel NeoPixels MicroPython CircuitPython Arduino ESP32 Raspberry GPIO PWM I2C SPI UART LEDs LED PCB PSU MOSFET MOSFETs STL STLs CAD GitHub README repo repos firmware microcontroller microcontrollers breadboard servo servos stepper steppers heatset countersunk ok kHz').split(' ');

function load() {
  return engine ||= (async () => {
    const [{ LocalLinter, Dialect }, { slimBinary }] = await Promise.all([import('../spell/harper.js'), import('../spell/slimBinary.js')]);
    const l = new LocalLinter({ binary: slimBinary, dialect: Dialect.Australian }); // the closest it has to New Zealand spelling
    await l.setup();
    return l;
  })().catch(e => { engine = null; console.warn(e); throw new Error('The checker couldn’t load. Check your connection and try again.'); });
}

// Mistakes only. Anything about style, tone or wording is left out, so it never rewrites you.
const MISTAKES = new Set(['Spelling', 'Typo', 'Agreement', 'BoundaryError', 'Capitalization', 'Eggcorn', 'Grammar', 'Malapropism', 'Nonstandard', 'Punctuation', 'Repetition']);
function isMistake(kind, message, word) {
  if (kind === 'WordChoice') return /`have` rather than `of`/.test(message);
  if (kind === 'Miscellaneous') return /indefinite article/.test(message);
  if (!MISTAKES.has(kind)) return false;
  if (kind !== 'Spelling') return true;
  // Codes, part numbers, product names and words with macrons aren't spelling mistakes.
  return !/[0-9_]|[A-Z].*[A-Z]|[^\x00-\x7f‘’]/.test(word) && !/`okay`/.test(message);
}

export async function check(text, words) {
  if (!text.trim()) return [];
  const l = await load();
  const fresh = [...OWN, ...words].flatMap(w => w.split(/[^\p{L}\p{N}'’]+/u)).filter(w => w && !known.has(w));
  if (fresh.length) { await l.importWords(fresh); fresh.forEach(w => known.add(w)); }
  const code = [...text.matchAll(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g)].map(m => [m.index, m.index + m[0].length]);
  const out = [];
  for (const x of await l.lint(text, { language: 'plaintext' })) {
    const s = x.span(), start = s.start, end = s.end, word = text.slice(start, end), kind = x.lint_kind(), message = x.message();
    if (word !== x.get_problem_text() /* never touch the wrong word */ || !isMistake(kind, message, word) || code.some(([a, b]) => start < b && end > a)) continue;
    const fixes = x.suggestions().map(q => q.kind() === 1 ? '' : q.kind() === 2 ? word + q.get_replacement_text() : q.get_replacement_text());
    out.push({ start, end, word, kind, message, fixes: [...new Set(fixes.map(f => f.trimEnd()))].filter(f => f !== word).slice(0, 3) });
  }
  return out.filter(f => f.fixes.length || f.kind === 'Spelling').sort((a, b) => a.start - b.start);
}
