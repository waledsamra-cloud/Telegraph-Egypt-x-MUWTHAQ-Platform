/**
 * Lightweight Arabic Contextual Shaper + Visual RTL line reorderer for PDFKit + DejaVuSans.ttf.
 * Converts standard Arabic Unicode (0621-064A) into Presentation Forms-B (FE80-FEFC)
 * with Lam-Alef ligatures and reverses RTL runs for PDF engines lacking HarfBuzz.
 */

// [isolated, final, initial, medial]
const FORMS: Record<number, [number, number, number?, number?]> = {
  0x0621: [0xfe80, 0xfe80], // HAMZA
  0x0622: [0xfe81, 0xfe82], // ALEF MADDA
  0x0623: [0xfe83, 0xfe84], // ALEF HAMZA ABOVE
  0x0624: [0xfe85, 0xfe86], // WAW HAMZA
  0x0625: [0xfe87, 0xfe88], // ALEF HAMZA BELOW
  0x0626: [0xfe89, 0xfe8a, 0xfe8b, 0xfe8c], // YEH HAMZA
  0x0627: [0xfe8d, 0xfe8e], // ALEF
  0x0628: [0xfe8f, 0xfe90, 0xfe91, 0xfe92], // BEH
  0x0629: [0xfe93, 0xfe94], // TEH MARBUTA
  0x062a: [0xfe95, 0xfe96, 0xfe97, 0xfe98], // TEH
  0x062b: [0xfe99, 0xfe9a, 0xfe9b, 0xfe9c], // THEH
  0x062c: [0xfe9d, 0xfe9e, 0xfe9f, 0xfea0], // JEEM
  0x062d: [0xfea1, 0xfea2, 0xfea3, 0xfea4], // HAH
  0x062e: [0xfea5, 0xfea6, 0xfea7, 0xfea8], // KHAH
  0x062f: [0xfea9, 0xfeaa], // DAL
  0x0630: [0xfeab, 0xfeac], // THAL
  0x0631: [0xfead, 0xfeae], // REH
  0x0632: [0xfeaf, 0xfeb0], // ZAIN
  0x0633: [0xfeb1, 0xfeb2, 0xfeb3, 0xfeb4], // SEEN
  0x0634: [0xfeb5, 0xfeb6, 0xfeb7, 0xfeb8], // SHEEN
  0x0635: [0xfeb9, 0xfeba, 0xfebb, 0xfebc], // SAD
  0x0636: [0xfebd, 0xfebe, 0xfebf, 0xfec0], // DAD
  0x0637: [0xfec1, 0xfec2, 0xfec3, 0xfec4], // TAH
  0x0638: [0xfec5, 0xfec6, 0xfec7, 0xfec8], // ZAH
  0x0639: [0xfec9, 0xfeca, 0xfecb, 0xfecc], // AIN
  0x063a: [0xfecd, 0xfece, 0xfecf, 0xfed0], // GHAIN
  0x0640: [0x0640, 0x0640, 0x0640, 0x0640], // TATWEEL
  0x0641: [0xfed1, 0xfed2, 0xfed3, 0xfed4], // FEH
  0x0642: [0xfed5, 0xfed6, 0xfed7, 0xfed8], // QAF
  0x0643: [0xfed9, 0xfeda, 0xfedb, 0xfedc], // KAF
  0x0644: [0xfedd, 0xfede, 0xfedf, 0xfee0], // LAM
  0x0645: [0xfee1, 0xfee2, 0xfee3, 0xfee4], // MEEM
  0x0646: [0xfee5, 0xfee6, 0xfee7, 0xfee8], // NOON
  0x0647: [0xfee9, 0xfeea, 0xfeeb, 0xfeec], // HEH
  0x0648: [0xfeed, 0xfeee], // WAW
  0x0649: [0xfeef, 0xfef0], // ALEF MAKSURA
  0x064a: [0xfef1, 0xfef2, 0xfef3, 0xfef4], // YEH
};

const LAM_ALEF: Record<number, [number, number]> = {
  0x0622: [0xfef5, 0xfef6],
  0x0623: [0xfef7, 0xfef8],
  0x0625: [0xfef9, 0xfefa],
  0x0627: [0xfefb, 0xfefc],
};

function connectsAfter(code: number): boolean {
  const f = FORMS[code];
  return Boolean(f && f[2] !== undefined);
}

function isArabicChar(code: number): boolean {
  return (code >= 0x0600 && code <= 0x06ff) || (code >= 0xfe70 && code <= 0xfefc);
}

export function shapeArabicWord(word: string): string {
  const codes = Array.from(word).map((ch) => ch.charCodeAt(0));
  const out: number[] = [];

  for (let i = 0; i < codes.length; i++) {
    const curr = codes[i];
    const form = FORMS[curr];
    if (!form) {
      out.push(curr);
      continue;
    }
    const prev = i > 0 ? codes[i - 1] : 0;
    const next = i + 1 < codes.length ? codes[i + 1] : 0;
    const joinedPrev = connectsAfter(prev);

    // Lam-Alef ligature
    if (curr === 0x0644 && LAM_ALEF[next]) {
      const lig = LAM_ALEF[next];
      out.push(joinedPrev ? lig[1] : lig[0]);
      i++;
      continue;
    }

    const joinedNext = Boolean(FORMS[next]) && connectsAfter(curr);
    if (joinedPrev && joinedNext && form[3]) {
      out.push(form[3]);
    } else if (joinedPrev) {
      out.push(form[1]);
    } else if (joinedNext && form[2]) {
      out.push(form[2]);
    } else {
      out.push(form[0]);
    }
  }
  return String.fromCharCode(...out);
}

/**
 * Shapes Arabic text and applies visual RTL ordering for PDFKit rendering.
 * Preserves LTR Latin/number tokens intact while reordering RTL Arabic runs.
 */
export function preparePdfText(text: string): string {
  if (!text) return '';
  const hasArabic = Array.from(text).some((ch) => isArabicChar(ch.charCodeAt(0)));
  if (!hasArabic) return text;

  const tokens = text.split(/(\s+)/);
  const shapedTokens = tokens.map((tok) => {
    if (!tok || /^\s+$/.test(tok)) return tok;
    const tokHasArabic = Array.from(tok).some((ch) => isArabicChar(ch.charCodeAt(0)));
    if (!tokHasArabic) return tok;
    const shaped = shapeArabicWord(tok);
    return Array.from(shaped).reverse().join('');
  });

  return shapedTokens.reverse().join('');
}
