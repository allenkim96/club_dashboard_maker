import { bundleGeometry, hits } from './place';
import type { Box, Note, PhotosBlock } from './types';

export const NOTE_ONLY_PHOTOS = '글 상자는 사진 묶음에만 넣을 수 있습니다';
export const NOTE_EMPTY = '글 상자에 넣을 글을 쓰세요';
export const NOTE_TOO_LONG = '글 상자의 글은 1000자까지입니다';
export const NO_NOTE = '글 상자를 찾을 수 없습니다';
export const NOTE_SAME = '글 상자가 그대로입니다';

/** 글 상자 글자 수 한도(코드 포인트). */
export const NOTE_TEXT_MAX = 1000;
export const NOTE_SIZE = { min: 20, max: 80, initial: 30 } as const;
export const NOTE_COLORS = [
  { value: '#111111', name: '검정' },
  { value: '#FFFFFF', name: '흰색' },
  { value: '#F2792B', name: '주황' },
] as const;
export const NOTE_DEFAULTS = { size: 30, color: '#111111', align: 'left' } as const;
export const NOTE_LINE = 1.6;
export const NOTE_MIN_W = 120;
/** 빈 곳 안쪽 여백, 사진 아래에 붙일 때의 위 틈. */
export const NOTE_GAP = 24;
export const NOTE_SPOT_MIN = { w: 240, h: 120 } as const;

/** 한 줄 높이(px). */
export const lineHeight = (size: number): number => Math.ceil(size * NOTE_LINE);

/*
 * 글자 폭(em, 글 상자 설계 5장)은 이야기 글꼴(story.css: 'Malgun Gothic' 굵게)을 Windows 11의 Chrome 158에서 잰 폭보다 작지 않게 잡았다
 * (2026-12-17). 잰 값은 글자 크기 20~80px과 100px에서 한 글자를 그린 폭 가운데 가장 큰 값이다(크기에 따라 0.001em 안쪽으로만 다르다).
 * 잰 값을 0.01em 단위로 올리고 여유 0.01em을 더한다. 여유는 1/64px 단위로 맞추는 Chrome의 반올림과 글꼴 판의 작은 차이를 덮는다.
 * 정확히 1em(글꼴 단위 2048/2048)로 그려지는 글자(한글, 전각 기호 들)는 정수 크기에서 반올림이 없으므로 1.0으로 둔다.
 */

/**
 * 인쇄되는 ASCII(0x20 띄어쓰기 ~ 0x7E ~) 한 글자의 폭(em의 1/100, 글자 차례). 굵은 ~ ^ = + < >는 0.72, b d g p q o는 0.62~0.63처럼
 * 글자마다 다르다. 두 글자 사이의 커닝이 폭을 늘리는 짝(예: `R;` `k,` +0.04em, `TT` +0.02em)은 왼쪽 글자에 그 가운데 가장 큰 값을 더했다.
 * 다만 j가 오른쪽인 짝(`(j` +0.10em, `[j` `{j` `qj`)은 자주 쓰는 괄호 대신 드문 j에 더했다.
 */
const ASCII_EM = [
  37, 34, 49, 62, 60, 89, 87, 30, 37, 37, 47, 73, 28, 43, 28, 45, //  !"#$%&'()*+,-./
  60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 28, 28, 73, 73, 73, 47, // 0123456789:;<=>?
  99, 76, 65, 66, 76, 58, 55, 74, 79, 33, 45, 69, 56, 98, 81, 79, // @ABCDEFGHIJKLMNO
  65, 79, 71, 58, 65, 75, 71, 104, 71, 64, 65, 37, 78, 37, 73, 44, // PQRSTUVWXYZ[\]^_
  32, 56, 64, 54, 64, 57, 43, 64, 62, 29, 41, 61, 29, 94, 62, 64, // `abcdefghijklmno
  64, 64, 45, 48, 42, 62, 55, 81, 55, 57, 50, 37, 32, 37, 73, //     pqrstuvwxyz{|}~
];
/** 띄어쓰기를 그린 실제 폭(em, 720/2048). 탭 칸의 간격은 그 8배다(CSS `tab-size: 8`). */
const SPACE_ADVANCE = 0.3515625;

const PICTO = /\p{Extended_Pictographic}/u;
const WIDE = /[\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\uFF00-\uFFEF]/u;
const HAN = /\p{Script=Han}/u;
/**
 * 기본 다국어 평면의 라틴·그리스·키릴·공통 글자 가운데 1.04em보다 넓게 그려지는 것(잰 값 1.04~1.65em): ‰ ‱ №, 분수 ⅐~⅚, 긴 화살표 ⟵~⟿,
 * 키릴 Щ Ю, 옛 글자, 수학·기술 기호 들. 16진 코드 포인트(-는 범위).
 */
const WIDER = new RegExp(`[${(
  '1a2 1c4-1c5 1c7 1ca-1cb 1f1-1f2 429 42e 460 468 46c 478 47c 47e 4a6 514 520 522 52a-52b 6dd 1cea 1cec 1f2a-1f2f 1f4a-1f4b 1f5b 1f5d ' +
  '1f5f 1f6a-1f6b 1f9a-1f9f 1faa-1fab 2030-2031 205b 20a7 20af 210b 2116 2133 214c 214f-2152 2155-215a 2180 2182 2188-2189 21ad 21ce 21ff ' +
  '2230 22b6-22b7 22d8-22d9 230c-230f 2317 2320-2321 2326 232b 23ae 23b2-23b3 26af 2704 27d5-27d7 27da-27db 27f4-27ff 2904 2910 2916-2918 ' +
  '2977 29b5 29c2-29c3 29df 2a0c 2a1d 2a74-2a76 2aa3 2aa5 2abb-2abc 2acd-2ace 2ad7-2ad8 2b32-2b33 2bd5 2bfb 2c72 a64c a66c a684 a698 a732 ' +
  'a734 a736 a74e a7c2 a7ff fb04'
).replace(/[0-9a-f]+/g, (h) => `\\u{${h}}`).replace(/ /g, '')}]`, 'u');

/**
 * 줄바꿈 무리(SYMBOL_GROUPS)에 든 흔한 기호의 폭(em의 1/100: 기호들). 잰 폭에 그 기호의 앞과 뒤에서 가장 큰 커닝(ASCII, 한글, 한자, 이 기호들과의 짝)을
 * 더해 0.01em 단위로 올리고 여유 0.01em을 더했다. 정확히 1em로 그려지는 전각 기호는 한글처럼 1.0이다.
 */
const SYMBOL_EM = new Map(Object.entries({
  28: '·', 30: '′', 40: '°’', 42: '†‡‘', 43: '•', 49: '″', 50: '〔§〕', 51: '❣', 52: '¶', 53: '『【』】–', 54: '‥', 55: '♩', 56: '〈〉',
  59: '「☽☾」«»', 60: '€£¥”', 61: '《》', 62: '“', 64: '♀', 70: '♪', 73: '♂×÷', 74: '✓', 81: '™', 82: '※✔', 83: '✕✖✗✘', 84: '₩',
  86: '☼', 88: '☑☒', 90: '❁✾', 92: '©®', 93: '…', 95: '♬', 97: '℃', 99: '❤',
  100: '（［｛＄★☆♥♡♫→←↑↓↔⇒⇔○●◎◇◆□■△▲▽▼◁◀▷▶♠♣♦♧♤♢☏☎◈▣◐◑▒░▓─━═│┃―➡⬅⬆⬇✿❀♔♕♚♛✎✏✐～☀☺☻⚽⚾〰〽〃♨☞☜☁☂☃〓〒￣・、。，．！？：；）］｝‐〜％', 101: '✈✉', 104: '—',
  123: '№', 129: '‰', 139: '❗❓❕❔✅✨⭐⭕❌❎☕✌✍'
}).flatMap(([em, chars]) => [...chars].map((c) => [c, Number(em) / 100] as const)));

/**
 * 한 글자의 폭(em). 인쇄되는 ASCII는 ASCII_EM, 그 밖의 제어 문자 0.53(대개 0.52em의 네모로 그려진다), 흔한 기호는 SYMBOL_EM, 그림 문자 1.4(잰 값 1.37),
 * 한글·가나·전각 1.0(잰 값 1.0), 한자 1.04(맑은 고딕에 있는 한자는 1.0, 없어서 다른 글꼴로 그리는 한자는 1.02), ⸺ ⸻ 2.51(1.70, 2.50),
 * WIDER 1.66, 그 밖의 ASCII 밖 글자(기호·따옴표·라틴 확장·그리스·키릴 들, 1.04 이하) 1.05. 인도·아랍·동남아 문자처럼 글자가 어울려
 * 그려지는 문자와 기본 다국어 평면 밖의 그림 문자 아닌 글자(수학 글자 들)는 이보다 넓을 수 있다(글 상자 설계 5장).
 */
function emOf(ch: string): number {
  const c = ch.codePointAt(0)!;
  if (c >= 0x20 && c <= 0x7e) return ASCII_EM[c - 0x20]! / 100;
  if (c < 0x20 || c === 0x7f) return 0.53;
  const sym = SYMBOL_EM.get(ch);
  if (sym !== undefined) return sym;
  if (PICTO.test(ch)) return 1.4;
  if (WIDE.test(ch)) return 1;
  if (HAN.test(ch)) return 1.04;
  if (c === 0x2e3a || c === 0x2e3b) return 2.51;
  if (WIDER.test(ch)) return 1.66;
  return 1.05;
}

/**
 * 줄 머리에서 x(px)인 곳의 탭이 끝나는 자리(px). Chrome처럼 다음 탭 칸(띄어쓰기 실제 폭 × 8의 배수)으로 가되, 그 칸까지가 띄어쓰기 반 폭보다
 * 가까우면 그다음 칸으로 간다. 이 자리는 x가 커지면 줄지 않으므로, 실제보다 작지 않은 x에서 시작하면 끝도 실제보다 작지 않다.
 */
function tabEnd(x: number, size: number): number {
  const stop = 8 * SPACE_ADVANCE * size;
  const end = (Math.floor(x / stop) + 1) * stop;
  return end - x < (SPACE_ADVANCE / 2) * size ? end + stop : end;
}

/** 앞 글자에 붙는 글자(결합 문자, ZWJ, 이체 선택자, 피부색): 그 앞에서는 줄이 바뀌지 않는다. */
const JOINS = /[\p{M}\u200D\uFE00-\uFE0F\u{1F3FB}-\u{1F3FF}]/u;
const LETTER = /[\p{L}\p{N}]/u;
/** 한글·한자 글자(Lo, 반각 한글 빼고). */
const HANGUL_HAN = /(?![\uFFA0-\uFFDC])(?=\p{Lo})[\p{Script=Hangul}\p{Script=Han}]/u;
const isAscii = (c: string): boolean => c.length === 1 && c >= '!' && c <= '~';
/**
 * 같은 글자끼리 붙어도 Chrome이 줄을 바꾸지 않는 기호(라틴-1 기호, 일반 문장 부호~기호·화살표·도형·딩뱃, CJK 기호, 전각 들 가운데 Chrome 158에서
 * 글자마다 잰 것. ─ ━ ★ ♥ … ！ 들). 16진 코드 포인트(-는 범위). 범위 안의 글자·숫자·결합 문자는 어차피 줄이 바뀌지 않는다.
 */
const SELF_KEEP = new RegExp(`[${(
  'a0-a1 a6-af b4-ff 2000-200a 2010-2027 202f 2038-2043 2045-2056 2058-205f 207a-208e 2100-2101 2104-2108 2114 2117-218b 2190-2211 ' +
  '2214-2319 231c-23e0 23e2-23ef 23f4-2429 2440-244a 249c-25ff 2604-2613 2616-2617 2619 2620-2638 263c-2667 2669-267e 2680-26bc ' +
  '26c9-26cc 26ce 26d2 26d5-26d7 26da-26db 26dd-26de 26e2-26e9 26eb-26f0 26f6 26fb-26fc 2705-2707 270e-2763 2765-2b73 2b76-2bff ' +
  '3001-3002 3008-3011 3014-3016 3018 301a 301c-301d fe35-fe44 fe47-fe48 fe50 fe52 fe54-fe57 fe59-fe5e ff01 ff08-ff09 ff0c ff0e ' +
  'ff1a-ff1b ff1f ff3b ff3d ff5b ff5d ff5f ff61-ff65 ffe8-ffee'
).replace(/[0-9a-f]+/g, (h) => `\\u{${h}}`).replace(/ /g, '')}]`, 'u');
/** 어느 둘이 어떤 차례로 붙어도 줄이 바뀌지 않는 흔한 꾸밈 기호(Chrome 158에서 모든 짝을 잼). */
const DECOR = /[★☆♥♡♪♬♩♫·•─━═│┃※→←↑↓↔⇒⇔○●◎◇◆□■△▲▽▼◁◀▷▶♠♣♦♧♤♢☏☎✓✔✕✖✗✘♂♀◈▣◐◑▒░▓“”‘’]/u;

/**
 * 흔한 기호를 줄바꿈 버릇이 같은 무리로 나눈 것(Chrome 158에서 잼). 차례대로 o 여는 괄호, p 앞에 붙는 단위, a 글자처럼 붙는 기호,
 * i 한자처럼 어디서나 끊기는 기호, c 닫는 문장 부호, s 뒤에 붙는 단위, l 여는 따옴표, r 닫는 따옴표, d 긴 줄표, h 붙임표.
 */
const SYMBOL_GROUPS = [
  '「『【《〈（［｛〔',
  '€£¥₩＄№',
  '·•※★☆♥♡♪♬♩♫→←↑↓↔⇒⇔○●◎◇◆□■△▲▽▼◁◀▷▶♠♣♦♧♤♢☏☎✓✔✕✖✗✘♂♀◈▣◐◑▒░▓─━═│┃×÷§¶†‡©®™―❗❓❕❔✅✨⭐⭕❌❎➡⬅⬆⬇✿❀❁✾♔♕♚♛☼☽☾✎✏✐☑☒',
  '～☀☺☻☕⚽⚾❤〰〽〃♨☞☜☁☂☃✈✉✌✍〓〒￣',
  '…‥・、。，．！？：；」』】》〉）］｝〕❣〜',
  '°℃％‰′″',
  '“‘«',
  '”’»',
  '—',
  '–‐',
];
const SYMBOL_GROUP = new Map(SYMBOL_GROUPS.flatMap((chars, g) => [...chars].map((c) => [c, g] as const)));
/** 한글 음절·호환 자모와 한자(기본 다국어 평면). 기호와의 줄바꿈을 가 각 힣 ㅋ ㅎ 中 國으로 잰 무리. */
const KO_HAN = /(?=\p{Lo})[\uAC00-\uD7A3\u3131-\u3163\u3165-\u318E\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/u;
/**
 * 앞 글자 무리(줄) 다음에 뒤 글자 무리(칸)가 붙을 때 줄바꿈: 2 바꾼다, 0 안 바꾼다, 1 짝이나 문맥에 따라 다르다.
 * 무리는 SYMBOL_GROUPS의 0~9, 10 한글·한자(KO_HAN), 11 ASCII 라틴 글자, 12 ASCII 숫자. 같은 기호끼리도 이 표를 따른다.
 * 모든 값은 무리 안의 모든 짝(같은 글자끼리 포함)을 앞뒤 글자 20가지에서 잰 것이다. 라틴 글자·숫자 칸은 a A 1로 잰 것이다.
 */
const SYMBOL_PAIRS = [
  //o p a i c s l r d h K W N
  '0000000000000', // o 여는 괄호
  '1200021020000', // p 앞 단위
  '2002001020200', // a 글자 같은 기호
  '2222001020222', // i 한자 같은 기호
  '2122011020222', // c 닫는 부호
  '1202021020200', // s 뒤 단위
  '0000000000000', // l 여는 따옴표
  '1111010000100', // r 닫는 따옴표
  '2222020000222', // d 긴 줄표
  '2212020020212', // h 붙임표
  '2222001020', //    K 한글·한자
  '2002000020', //    W 라틴 글자
  '2002000020', //    N 숫자
];
const symbolGroup = (c: string): number =>
  SYMBOL_GROUP.get(c) ?? (KO_HAN.test(c) ? 10 : /^[A-Za-z]$/.test(c) ? 11 : /^[0-9]$/.test(c) ? 12 : -1);

/** BMP 밖의 그림 문자 가운데 글자처럼 붙는 것(🅰 🆗 🎵 💯 🔁 🔗 들 58자): 저끼리는 줄이 바뀌지 않는다. 나머지 그림 문자는 어디서나 끊긴다. */
const EMOJI_AL = /[\u{1F170}-\u{1F171}\u{1F17E}-\u{1F17F}\u{1F18E}\u{1F191}-\u{1F19A}\u{1F3B5}-\u{1F3B6}\u{1F3BC}\u{1F4A0}\u{1F4A2}\u{1F4A4}\u{1F4AF}\u{1F4B1}-\u{1F4B2}\u{1F500}-\u{1F506}\u{1F517}-\u{1F524}\u{1F532}-\u{1F53D}\u{1F549}]/u;

/** p, n 가운데 하나가 BMP 밖의 글자일 때의 breakAt(Chrome 158에서 그림 문자 1,225자를 한글·한자·ASCII 몇 글자·저끼리와 잼). */
function astralAt(p: string, n: string): 0 | 1 | 2 {
  const ep = p.length > 1 && PICTO.test(p);
  const en = n.length > 1 && PICTO.test(n);
  if (ep && en) return EMOJI_AL.test(p) && EMOJI_AL.test(n) ? 0 : 2;
  if (ep ? KO_HAN.test(n) : en && KO_HAN.test(p)) return 2;
  if (en && isAscii(p)) return /[!?]/.test(p) ? 2 : /[A-Za-z0-9~^.)]/.test(p) ? (EMOJI_AL.test(n) ? 0 : 2) : 1;
  if (ep && isAscii(n)) return /[!?.)]/.test(n) ? 0 : /[A-Za-z0-9~^]/.test(n) ? (EMOJI_AL.test(p) ? 0 : 2) : 1;
  return 1;
}

/**
 * 띄어쓰기 없이 붙은 두 글자 p, n 사이에서 Chrome이 줄을 바꿀 수 있는가(p2는 p 앞 글자): 2 바꿀 수 있다, 0 바꾸지 않는다, 1 모른다.
 * 글 상자의 줄바꿈(keep-all)을 Chrome 158에서 잰 것이다(글자 짝과 앞뒤 글자의 조합 약 130만 가지와 무작위 문맥 12만 가지에서 어긋남 없음).
 * ASCII끼리의 세 줄은 Blink의 ASCII 줄바꿈 표(text_break_iterator.cc의 kAsciiLineBreakTable: `!"#%&)*+,.:;=>\]|}~` 뒤에서 `([{<` 앞,
 * `-` 뒤, `?` 뒤)와 그 표의 붙임표 규칙(`-` 뒤의 숫자 앞은 `-` 앞이 영숫자일 때만)을 잰 대로 옮긴 것이다. 한글·한자와 ASCII 사이는 ICU를
 * 따르고, 기본 다국어 평면의 글자·숫자끼리는 keep-all이 막는다. SELF_KEEP·DECOR·SYMBOL_PAIRS·astralAt은 잰 그대로다. 나머지는 1이다.
 */
function breakAt(p2: string, p: string, n: string): 0 | 1 | 2 {
  if (JOINS.test(n) || p === '\u200D') return 0;
  if (isAscii(p) && isAscii(n)) {
    if (p === '-') return /[0-9]/.test(n) ? (/[0-9A-Za-z]/.test(p2) ? 2 : 0) : /[A-Za-z"#%&'(*+\-<=>@[\\^_`{|~]/.test(n) ? 2 : 0;
    if (p === '?') return /[0-9A-Za-z#$%&(*+\-<=>@[\\^_`{|~]/.test(n) ? 2 : 0;
    return '!"#%&)*+,.:;=>\\]|}~'.includes(p) && '([{<'.includes(n) ? 2 : 0;
  }
  if (p === n ? SELF_KEEP.test(p) : DECOR.test(p) && DECOR.test(n)) return 0;
  const gp = symbolGroup(p);
  const gn = symbolGroup(n);
  if (gp >= 0 && gn >= 0 && (gp < 10 || gn < 10)) return Number(SYMBOL_PAIRS[gp]![gn]) as 0 | 1 | 2;
  if (p.length > 1 || n.length > 1) return astralAt(p, n);
  if (LETTER.test(p) && LETTER.test(n)) return 0;
  if (HANGUL_HAN.test(p) && isAscii(n)) return '#$&(*+<=>@[\\^_`{~'.includes(n) ? 2 : 0;
  if (isAscii(p) && HANGUL_HAN.test(n)) return '!#%&)*,-./:;<=>?@]^_`|}~'.includes(p) ? 2 : 0;
  return 1;
}

/**
 * 폭 w(px)인 상자에 글을 다 담는 데 드는 높이(px, 글 상자 설계 5장). 그리기처럼(`word-break: keep-all`, `overflow-wrap: anywhere`)
 * 줄(\n)마다 띄어쓰기나 탭으로 나뉜 낱말을 앞에서부터 한 줄에 들어가는 만큼 채운다: 낱말 사이의 띄어쓰기·탭도 폭을 차지하고(탭은 다음 탭 칸까지),
 * 들어가지 않는 낱말은 다음 줄에서 시작한다(줄 끝의 띄어쓰기·탭은 매달려 줄을 늘리지 않는다). 빈 줄도 한 줄이다. \r\n과 홀로 쓴 \r도 \n이다.
 * 낱말 안에서도 Chrome이 반드시 줄을 바꿀 수 있는 곳(breakAt 2, 예: `좋아요|~~`, `홍길동|·|김철수`)에서는 조각으로 나눠 채운다. 한 줄보다 긴 조각은
 * 바꿀 수 있는지 모르는 첫 곳(1)에서, 그런 곳이 없으면 들어가는 데까지 글자 단위로 끊는다. 그래서 줄이 Chrome보다 앞서 끝나지 않는다.
 * 대신 모르는 곳이 촘촘한 긴 조각은 줄마다 그 첫 곳에서 끊겨 한 줄에 한두 글자만 들어간 것으로 세므로, 어림이 그려진 높이보다 여러 줄 클 수 있다
 * (`가“`×4 크기 30·폭 150: 그려진 2줄, 어림 3줄. 조각이 길수록 더 커진다). 흔한 한글·기호 짝은 breakAt이 2나 0으로 알므로 드물다.
 */
export function noteNeed(text: string, size: number, w: number): number {
  const space = emOf(' ') * size;
  let rows = 0;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) { // 저장하는 HTML에서는 홀로 쓴 \r도 줄바꿈이 된다
    rows += 1;
    let x = 0; // 지금 줄에 찬 폭(px)
    const parts = line.split(/([ \t])/); // 낱말(짝수 자리)과 그 사이의 띄어쓰기·탭(홀수 자리)
    for (let i = 0; i < parts.length; i += 2) {
      const cs = [...parts[i]!];
      const ws = cs.map((ch) => emOf(ch) * size);
      const at = (k: number): number => breakAt(cs[k - 2] ?? parts[i - 1] ?? '', cs[k - 1]!, cs[k]!);
      let from = 0; // 조각의 첫 글자. 첫 조각 앞에는 띄어쓰기나 탭이 온다(줄 머리면 없다)
      do {
        let to = from + 1;
        while (to < cs.length && at(to) !== 2) to++;
        const pw = ws.slice(from, to).reduce((a, b) => a + b, 0);
        const gap = from > 0 || i === 0 ? 0 : parts[i - 1] === '\t' ? tabEnd(x, size) - x : space;
        if (x + gap + pw <= w) {
          x += gap + pw;
        } else if (pw === 0) {
          x = w; // 겹친 띄어쓰기·탭은 줄 끝에 매달리고, 다음 낱말은 다음 줄에서 시작한다
        } else {
          if (i > 0 || from > 0) rows += 1;
          let start = from; // 조각이 줄 머리에서 시작한다
          for (;;) {
            let end = start + 1;
            let fill = ws[start]!;
            while (end < to && fill + ws[end]! <= w) fill += ws[end++]!;
            if (end >= to) {
              x = fill;
              break;
            }
            let cut = start + 1;
            while (cut < end && at(cut) !== 1) cut++;
            rows += 1;
            start = cut;
          }
        }
        from = to;
      } while (from < cs.length);
    }
  }
  return rows * lineHeight(size);
}

/** 글이 글 상자에 들어갈 수 없는 까닭(공백뿐이거나 너무 긴 글), 바르면 null. */
export function noteTextProblem(text: string): string | null {
  if (text.trim() === '') return NOTE_EMPTY;
  if ([...text].length > NOTE_TEXT_MAX) return NOTE_TOO_LONG;
  return null;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);

/** 받기 전에 다듬는다(설계 7장): 크기·폭·자리를 범위에 넣고 h는 글을 다 담게 한다. */
export function fitNote(note: Omit<Note, 'id'>, width: number): Omit<Note, 'id'> {
  const size = clamp(Math.round(note.size), NOTE_SIZE.min, NOTE_SIZE.max);
  const w = clamp(Math.round(note.box.w), NOTE_MIN_W, width);
  const x = clamp(Math.round(note.box.x), 0, width - w);
  const y = Math.max(0, Math.round(note.box.y));
  const h = Math.max(Math.round(note.box.h), lineHeight(size), noteNeed(note.text, size, w));
  return { ...note, size, box: { x, y, w, h } };
}

/**
 * 글이나 글씨나 폭이 바뀐 글 상자를 다시 맞춘다(글 상자 설계 7장, 부록 A2). next의 x·y·w·size는 fitNote처럼 다듬고(next.box.h는 보지 않는다),
 * h는 새 글이 쓰는 높이(noteNeed)에 prev의 남는 높이(h − 그때 글이 쓰던 높이, 손으로 늘린 만큼)를 k배 해서 더한다. 그래서 글자 크기를
 * 30→40→30으로 바꾸거나 폭을 줄였다가 되돌리면 h도 (반올림 안에서) 돌아온다. h를 통째로 k배 하면 좁아져 늘어난 글 높이까지 불어난다.
 */
export function refitNote(prev: Omit<Note, 'id'>, next: Omit<Note, 'id'>, width: number, k = 1): Omit<Note, 'id'> {
  const fit = fitNote({ ...next, box: { ...next.box, h: 0 } }, width);
  const slack = Math.max(0, prev.box.h - noteNeed(prev.text, prev.size, prev.box.w));
  const h = Math.max(lineHeight(fit.size), noteNeed(fit.text, fit.size, fit.box.w) + Math.round(slack * k));
  return { ...fit, box: { ...fit.box, h } };
}

/** 글 상자들의 y + h 가운데 가장 큰 값, 없으면 0. */
export function notesBottom(block: PhotosBlock): number {
  return Math.max(0, ...(block.notes ?? []).map((n) => n.box.y + n.box.h));
}

/** aspects: items 차례의 돌리기 전 비율(bundleGeometry와 같다). 사진 칸 높이와 글 상자 아래 끝 가운데 큰 쪽(설계 6장). */
export function bundleHeight(block: PhotosBlock, aspects: number[], width: number): number {
  return Math.max(bundleGeometry(block, aspects, width).height, notesBottom(block));
}

/** 빈 곳이 없을 때 사진 아래에 붙이는 글 상자의 왼쪽 여백(오른쪽도 같다). */
const UNDER_INSET = 40;

/** lo, hi와 cuts(lo~hi로 자른 값)를 겹침 없이 작은 차례로. */
const edges = (lo: number, hi: number, cuts: number[]): number[] =>
  [...new Set([lo, hi, ...cuts.map((v) => clamp(v, lo, hi))])].sort((a, b) => a - b);

/** a가 b보다 나은 빈 곳인가: 더 넓고, 넓이가 같으면 위쪽, 그다음 왼쪽. */
const roomier = (a: Box, b: Box): boolean => {
  const d = a.w * a.h - b.w * b.h;
  return d > 0 || (d === 0 && (a.y < b.y || (a.y === b.y && a.x < b.x)));
};

/**
 * 새 글 상자의 자리(설계 7장). 사진 칸(bundleGeometry의 rects)과 이미 있는 글 상자를 막힌 곳으로 보고,
 * 테두리(폭 width, 높이 bundleHeight) 안에서 x·y를 0, 테두리, 막힌 칸들의 변에서 고른 사각형 가운데
 * NOTE_SPOT_MIN 이상이고 막힌 곳과 겹치지 않는 가장 넓은 것(넓이가 같으면 위쪽, 그다음 왼쪽)의 안쪽 NOTE_GAP을 준다.
 * 그런 빈 곳이 없으면 사진 아래(x 40, 폭 − 80, 한 줄 높이)에 붙인다. aspects는 bundleHeight와 같다.
 */
export function noteSpot(block: PhotosBlock, aspects: number[], width: number, size: number = NOTE_DEFAULTS.size): Box {
  const blocked = [...bundleGeometry(block, aspects, width).rects, ...(block.notes ?? []).map((n) => n.box)];
  const height = bundleHeight(block, aspects, width);
  const line = lineHeight(size);
  const xs = edges(0, width, blocked.flatMap((b) => [b.x, b.x + b.w]));
  const ys = edges(0, height, blocked.flatMap((b) => [b.y, b.y + b.h]));
  let best: Box | null = null;
  for (const [i, y] of ys.entries()) {
    for (const y2 of ys.slice(i + 1)) {
      if (y2 - y < NOTE_SPOT_MIN.h) continue;
      for (const [j, x] of xs.entries()) {
        for (const x2 of xs.slice(j + 1)) {
          const r = { x, y, w: x2 - x, h: y2 - y };
          if (r.w < NOTE_SPOT_MIN.w || blocked.some((b) => hits(b, r))) continue;
          if (best === null || roomier(r, best)) best = r;
        }
      }
    }
  }
  if (best === null) return { x: UNDER_INSET, y: height + NOTE_GAP, w: width - 2 * UNDER_INSET, h: line };
  return { x: best.x + NOTE_GAP, y: best.y + NOTE_GAP, w: best.w - 2 * NOTE_GAP, h: Math.max(line, best.h - 2 * NOTE_GAP) };
}
