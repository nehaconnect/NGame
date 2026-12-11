// Server-only bitmap font for the initial Latin-script puzzle renderer.
// Never send the completed bitmap to a player before the reveal.
const glyphs = {
  A:['01110','10001','10001','11111','10001','10001','10001'],
  B:['11110','10001','10001','11110','10001','10001','11110'],
  C:['01111','10000','10000','10000','10000','10000','01111'],
  D:['11110','10001','10001','10001','10001','10001','11110'],
  E:['11111','10000','10000','11110','10000','10000','11111'],
  F:['11111','10000','10000','11110','10000','10000','10000'],
  G:['01111','10000','10000','10111','10001','10001','01111'],
  H:['10001','10001','10001','11111','10001','10001','10001'],
  I:['11111','00100','00100','00100','00100','00100','11111'],
  J:['00111','00010','00010','00010','10010','10010','01100'],
  K:['10001','10010','10100','11000','10100','10010','10001'],
  L:['10000','10000','10000','10000','10000','10000','11111'],
  M:['10001','11011','10101','10101','10001','10001','10001'],
  N:['10001','11001','11001','10101','10011','10011','10001'],
  O:['01110','10001','10001','10001','10001','10001','01110'],
  P:['11110','10001','10001','11110','10000','10000','10000'],
  Q:['01110','10001','10001','10001','10101','10010','01101'],
  R:['11110','10001','10001','11110','10100','10010','10001'],
  S:['01111','10000','10000','01110','00001','00001','11110'],
  T:['11111','00100','00100','00100','00100','00100','00100'],
  U:['10001','10001','10001','10001','10001','10001','01110'],
  V:['10001','10001','10001','10001','10001','01010','00100'],
  W:['10001','10001','10001','10101','10101','10101','01010'],
  X:['10001','10001','01010','00100','01010','10001','10001'],
  Y:['10001','10001','01010','00100','00100','00100','00100'],
  Z:['11111','00001','00010','00100','01000','10000','11111']
};

const accents = { 'Á':['A','acute'], 'É':['E','acute'], 'Í':['I','acute'], 'Ó':['O','acute'], 'Ú':['U','acute'], 'Ü':['U','diaeresis'], 'Ñ':['N','tilde'] };
const marks = { acute:'00110', diaeresis:'01010', tilde:'01010' };

export function wordToBitmap(word, language = 'en') {
  if (!['en','es'].includes(language)) throw new RangeError('Language renderer not available');
  if (typeof word !== 'string') throw new TypeError('Word is required');
  const normalized = word.normalize('NFC');
  const alphabet = language === 'es' ? /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+$/u : /^[A-Za-z]+$/u;
  if (!alphabet.test(normalized)) throw new RangeError('Unsupported letter');
  const letters = Array.from(normalized.toLocaleUpperCase(language));
  if (letters.length < 2 || letters.length > 10) throw new RangeError('Word level unavailable');
  const characters = letters.map(letter => {
    const accent = accents[letter];
    if (accent && language !== 'es') throw new RangeError('Unsupported letter');
    const base = accent?.[0] ?? letter;
    if (!Object.hasOwn(glyphs, base)) throw new RangeError('Unsupported letter');
    return { rows:glyphs[base], mark:accent ? marks[accent[1]] : '00000' };
  });
  return Array.from({length:9}, (_, y) => characters.flatMap((character, index) => {
    const row = y === 0 ? character.mark : y === 1 ? '00000' : character.rows[y - 2];
    return [...(index ? [false] : []), ...Array.from(row, pixel => pixel === '1')];
  }));
}
