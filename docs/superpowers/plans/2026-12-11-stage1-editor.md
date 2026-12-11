# 1단계: 편집 화면 (사진·글·자동 정돈·긴 이미지 저장) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 활동 폴더의 사진과 글을 순서대로 넣으면 알아서 정돈되고, 세로로 긴 이미지 한 장으로 저장되는 로컬 편집 도구를 만든다. 이 단계만으로 Word 작업을 대체한다.

**Architecture:** 화면 없이 동작하는 핵심(`src/core`)이 이야기 문서(JSON)와 그것을 고치는 명령을 가진다. 표현 컴포넌트(`src/render`)는 편집 화면과 내보내기가 함께 쓴다. 로컬 서버(`src/server`)가 핵심을 HTTP로 열고, 편집 화면(`src/web`)은 명령만 호출한다. 내보내기는 설치된 크롬으로 블록별 화면을 찍어 sharp로 세로로 이어 붙인다.

**Tech Stack:** Node 24, TypeScript(ESM), tsx, Vitest, Fastify + @fastify/static, React 19 + Vite, sharp, exifr, playwright-core(설치된 Chrome/Edge 사용, 브라우저 내려받기 없음), zod.

**Spec:** `docs/superpowers/specs/2026-12-11-club-post-maker-design.md` (이 계획은 1~4.4.1, 4.7, 4.8, 5, 7절을 구현한다. 4.5 연속 컷, 4.9 MCP, 4.4.2 틀, 4.6 짤은 다음 계획들이다.)

## Global Constraints

- 원본은 읽기만 한다. 도구가 쓰는 곳은 넷뿐이다: `<활동 폴더>\등록\_도구\**`, `<활동 폴더>\등록\<내보낸 이미지>`, `<동호회 폴더>\_등록도구\**`, `~/.club-post-maker/**`. 그 밖의 경로에 쓰려 하면 예외를 던진다.
- 내보낸 이미지는 도구가 만든 파일만 덮어쓴다. 같은 이름의 다른 파일이 있으면 이름 뒤에 번호를 붙인다.
- 서버는 `127.0.0.1`에만 연다. 기본 포트 4300.
- `src/core`는 `src/server`, `src/web`을 가져오지 않는다. `src/core`는 `src/render`만 가져올 수 있다(내보내기용).
- 화면이 문서를 고치는 길은 `Command` 하나뿐이다. 다음 단계의 MCP가 같은 명령을 쓴다.
- 경로에 한글과 공백이 있다(`G:\내 드라이브\300야드 동호회\20260524 베르힐 영종 CC`). 모든 파일 테스트의 임시 폴더 이름에 한글과 공백을 넣는다.
- 이미지 기본 가로 폭 1200픽셀. 글꼴은 `'Malgun Gothic', 'Noto Sans KR', sans-serif`, 굵게.
- 인터넷 없이 동작한다. 실행 중 외부 요청을 하지 않는다.
- 이야기 문서는 사람이 읽을 수 있는 JSON(들여쓰기 2칸)이다.
- 화면 문구는 한국어다.
- 설치는 `npm install`, 실행은 `npm start` 한 번이다.
- 라이브러리 API를 쓰는 코드를 쓰기 전에 Context7로 그 라이브러리의 현재 문서를 확인한다.
- 커밋은 `feat/stage1-editor` 브랜치에 한다. main에 직접 커밋하지 않는다.
- 화면을 만드는 Task 9~12는 아래 "화면 디자인 방향"을 따르고, 시작할 때 frontend-design 스킬을 불러 읽는다. 화면을 띄워 캡처를 보고 스스로 고친 뒤 끝낸다.

## 화면 디자인 방향 (사용자 요청: frontend-design 적용)

> 이 절은 2026-12-12 설계 문서(`docs/superpowers/specs/2026-12-12-editor-ui-redesign-design.md`)가 대신한다. 아래 내용은 1단계 때의 기록이다.

대상은 골프 동호회 총무가 라운드 후기를 만드는 도구다. 쓰는 사람은 개발자이고, 하루 걸리던 일을 한 시간 안에 끝내려 한다.
저장되는 이미지(가운데 흰 종이)의 모습은 사용자의 기존 Word 자료를 따른다. 디자인 판단은 그 둘레의 편집 화면에만 쓴다.

**하나만 눈에 띄게: 야드 눈금자.** 이야기 왼쪽을 따라 세로 눈금자가 선다. 저장될 이미지의 길이를 500픽셀마다 눈금과 숫자로 보여 주고, 맨 아래에 전체 길이를 적는다. 블록을 옮기는 손잡이는 눈금자 위의 둥근 티 마커이고, 맨 끝에는 로고가 붙는 자리를 깃대로 표시한다. 긴 이미지 한 장을 만든다는 이 도구의 일을 그대로 보여 주는 장치다. 나머지는 조용하게 둔다.

색 (골프장의 티 마커와 스코어카드에서 가져온다)

| 이름 | 값 | 쓰임 |
|---|---|---|
| 안개 | `#E9EEE8` | 작업 공간 바탕 |
| 종이 | `#FFFFFF` | 이야기(저장될 이미지) |
| 솔잎 | `#1D2B24` | 글자, 선(12% 투명도로 구분선) |
| 페어웨이 | `#2F7D4F` | 눈금자, 주요 버튼("긴 이미지로 저장") |
| 블루 티 | `#2B5FD9` | 고른 것, 키보드 초점, 끌어 놓을 자리 |
| 레드 티 | `#D4352B` | 지우기, 오류 |

주황(`#F2792B`)은 이야기 안의 자유 글자 색이므로 화면 장치에는 쓰지 않는다.

글꼴: 활동 이름과 대화 상자 제목은 Gmarket Sans Bold(넓고 운동 경기 포스터 같은 인상), 나머지는 SUIT(숫자는 고정폭 숫자 기능을 켠다). 인터넷 없이 동작해야 하므로 글꼴 파일을 저장소에 넣는다. 넣기 전에 각 글꼴의 사용 조건 문서를 확인하고, 구할 수 없으면 `'Malgun Gothic'`으로 대신한다. 크기는 13 / 15 / 18 / 24 / 32픽셀 다섯 단계만 쓴다.

배치

```
┌ 20260524 베르힐 영종 CC                                  [긴 이미지로 저장] ┐
│ 자료        │ 0 ─┬──────────────────────┐          │ 사진 묶음            │
│ ▢▢▢        │    ●  글                    │          │ 배치  자동 한줄 쌓기 │
│ ▢▢▢        │ 500┤                        │          │ 제목  [          ]   │
│ ▢▢▢        │    ●  사진 묶음             │          │ 회원  [Theo ▾]       │
│             │1000┤                        │          │                      │
│             │    ⚑  로고                  │          │                      │
│             │  전체 1,240px               │          │                      │
└─────────────┴─────────────────────────────┴──────────┴──────────────────────┘
```

- 모두 왼쪽 정렬이다. 세 칸은 선 하나로만 나눈다. 카드, 그림자, 색 띠를 쓰지 않는다.
- 이야기 종이는 모서리가 각지다(이미지이므로). 버튼과 입력 칸의 모서리는 6픽셀, 축소 이미지는 2픽셀이다.
- 움직임은 한 곳뿐이다. 사진을 여러 장 놓으면 묶음으로 자리를 잡는 180ms 움직임. `prefers-reduced-motion`이면 끈다.
- 문구는 하는 일을 그대로 말한다: "긴 이미지로 저장" → 끝나면 "저장했습니다". 빈 이야기에는 "왼쪽에서 사진을 끌어다 놓거나, 여기를 눌러 글을 쓰세요." 오류는 무엇이 잘못됐고 어떻게 하면 되는지를 한 문장으로 쓴다. 사과하지 않는다.
- 쓰지 않는 것: 영문 대문자 꼬리표, 가운뎃점으로 이은 정보 줄, 고정폭 글꼴 꼬리표, 버튼 글자 뒤의 화살표.

버린 안: 위쪽을 진한 초록 띠로 덮는 안. 골프 앱이면 어디서나 나오는 모습이라 버리고, 초록은 눈금자와 주요 버튼에만 남겼다.

## Review Focus

1. 한글·공백이 든 긴 경로에서 모든 읽기·쓰기·내보내기가 동작한다 → Task 4, 5, 7의 테스트가 그런 이름의 폴더를 쓴다.
2. 같은 사진이 다른 이름으로 여러 개 있다(실제 폴더에 카카오톡 사본이 많다) → 자료 목록은 한 번만 보여 준다. Task 5 `dedupes identical files`.
3. EXIF로 회전된 세로 사진 → 가로세로가 뒤바뀌지 않는다. Task 5 `reports oriented size`.
4. 블록 60개짜리 긴 이야기 → 내보내기가 죽지 않고, JPG는 세로 65,535픽셀을 넘으면 자동으로 나눈다. Task 7 `long story`, `jpg auto split`.
5. 문서가 가리키는 사진이 지워졌거나 `story.json`이 깨졌다 → 화면과 내보내기는 빈 자리 표시를 하고 계속 동작하며, 깨진 문서는 직전 기록에서 되살린다. Task 4 `recovers from corrupt file`, Task 6 `missing asset placeholder`.

---

## File Structure

```
package.json  tsconfig.json  vite.config.ts  vitest.config.ts  .gitignore  README.md
src/core/types.ts        이야기 문서 타입과 zod 스키마
src/core/paths.ts        폴더 규칙, 쓰기 가드, AssetRef 해석
src/core/commands.ts     순수 함수: 명령 적용
src/core/arrange.ts      순수 함수: 사진 묶기
src/core/layout.ts       순수 함수: 묶음 배치 계산
src/core/store.ts        문서 파일 저장, 기록(되돌리기)
src/core/config.ts       사용자 설정, 동호회 공통 자료
src/core/library.ts      활동 폴더·자료 목록
src/core/images.ts       이미지 정보, 축소 이미지, 캐시
src/core/export.ts       블록 찍기, 쪽 나누기, 이어 붙이기
src/render/StoryView.tsx 표현 컴포넌트(상태 없음)
src/render/story.css
src/render/html.ts       정적 HTML 만들기
src/server/app.ts        Fastify 앱 조립
src/server/main.ts       실행 진입점
src/web/…                편집 화면
tests/core/*.test.ts  tests/render/*.test.tsx  tests/server/*.test.ts  tests/e2e/smoke.test.ts
tests/helpers/fixtures.ts  임시 동호회 폴더와 시험용 이미지 만들기
```

---

### Task 1: 프로젝트 뼈대, 문서 타입, 경로 규칙

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `.gitignore`, `src/core/types.ts`, `src/core/paths.ts`
- Test: `tests/core/paths.test.ts`, `tests/core/types.test.ts`

**Interfaces — Produces:**

```ts
// src/core/types.ts
export type AssetRef = { root: 'activity' | 'club'; path: string };   // 폴더 기준 상대 경로, '/' 구분
export type Overlay = { text: string; color: 'auto' | string; size: number };          // size 기본 34
export type Label = { id: string; text: string; x: number; y: number; rotate: number; color: string; size: number };
                                                        // x,y는 사진 안 0~1. 기본 color '#F2792B', size 34, rotate -12
export type PhotoItem = { id: string; src: AssetRef; focus: { x: number; y: number }; title?: Overlay; labels: Label[] };
export type LayoutKind = 'auto' | 'row' | 'column' | 'bigTop' | 'grid' | 'half';
export type TextBlock = { id: string; type: 'text'; paragraphs: string[] };
export type PhotosBlock = { id: string; type: 'photos'; items: PhotoItem[]; layout: LayoutKind; title?: Overlay };
export type LogoBlock = { id: string; type: 'logo' };
export type Block = TextBlock | PhotosBlock | LogoBlock;
export type Story = { version: 1; rev: number; title: string; width: number; blocks: Block[]; exports: string[] };
export const StorySchema: z.ZodType<Story>;
export function emptyStory(title: string): Story;        // width 1200, rev 0, blocks [], exports []

// src/core/paths.ts
export type Roots = { clubRoot: string; activityDir: string };
export function toolDir(activityDir: string): string;          // <활동>/등록/_도구
export function outputDir(activityDir: string): string;        // <활동>/등록
export function clubToolDir(clubRoot: string): string;         // <동호회>/_등록도구
export function userDir(): string;                             // ~/.club-post-maker  (환경변수 CLUB_POST_MAKER_HOME이 있으면 그것)
export function resolveAsset(ref: AssetRef, roots: Roots): string;       // 폴더 밖으로 나가면 PathError
export function assertWritable(absPath: string, roots: Roots, story?: Story): void;  // Global Constraints의 네 곳 밖이면 PathError
export class PathError extends Error {}
```

- [ ] **Step 1: 뼈대 만들기.** `package.json`(`"type":"module"`, scripts: `test`=`vitest run`, `start`=`npm run build:web && tsx src/server/main.ts`, `dev`, `build:web`=`vite build`), 의존성은 Tech Stack의 목록. `.gitignore`에 `node_modules`, `dist`, `.cache`.
- [ ] **Step 2: 실패하는 테스트 쓰기**

```ts
// tests/core/paths.test.ts
const roots = { clubRoot: 'C:/t/내 드라이브/300야드 동호회', activityDir: 'C:/t/내 드라이브/300야드 동호회/20260524 베르힐 영종 CC' };
test('resolves asset inside activity', () =>
  expect(resolveAsset({ root: 'activity', path: '등록/a b.jpg' }, roots)).toBe(path.resolve(roots.activityDir, '등록/a b.jpg')));
test('rejects escaping ref', () =>
  expect(() => resolveAsset({ root: 'activity', path: '../다른 폴더/x.jpg' }, roots)).toThrow(PathError));
test('rejects absolute ref', () =>
  expect(() => resolveAsset({ root: 'club', path: 'C:/Windows/x.jpg' }, roots)).toThrow(PathError));
test('allows tool dirs, refuses originals', () => {
  assertWritable(path.join(toolDir(roots.activityDir), 'story.json'), roots);
  assertWritable(path.join(clubToolDir(roots.clubRoot), 'club.json'), roots);
  expect(() => assertWritable(path.join(roots.activityDir, '20260508_170619.jpg'), roots)).toThrow(PathError);
  expect(() => assertWritable(path.join(outputDir(roots.activityDir), '300야드 베르힐 영종.docx'), roots)).toThrow(PathError);
});
test('allows output only when story lists it', () => {
  const s = { ...emptyStory('베르힐'), exports: ['베르힐.png'] };
  assertWritable(path.join(outputDir(roots.activityDir), '베르힐.png'), roots, s);
});
// tests/core/types.test.ts
test('emptyStory validates', () => expect(StorySchema.parse(emptyStory('x')).width).toBe(1200));
test('rejects unknown block type', () =>
  expect(() => StorySchema.parse({ ...emptyStory('x'), blocks: [{ id: 'a', type: 'video' }] })).toThrow());
```

- [ ] **Step 3: 실패 확인.** Run: `npx vitest run tests/core/paths.test.ts tests/core/types.test.ts` — Expected: FAIL (모듈 없음)
- [ ] **Step 4: `types.ts`, `paths.ts` 구현.**
- [ ] **Step 5: 통과 확인.** 같은 명령 — Expected: PASS
- [ ] **Step 6: 커밋.** `git checkout -b feat/stage1-editor` 후 `git add -A && git commit -m "feat: project scaffold, story types, path rules"`

---

### Task 2: 사진 묶기와 배치 계산 (순수 함수)

**Files:**
- Create: `src/core/arrange.ts`, `src/core/layout.ts`
- Test: `tests/core/arrange.test.ts`, `tests/core/layout.test.ts`

**Interfaces — Produces:**

```ts
// arrange.ts
export type PhotoInput = { src: AssetRef; takenAt: number | null; aspect: number };   // aspect = 가로/세로
export const GAP_MS = 10 * 60 * 1000;
export function groupPhotos(photos: PhotoInput[]): PhotoInput[][];
// 규칙: 받은 순서를 지킨다. 이웃한 두 사진의 takenAt 차이가 GAP_MS보다 크면 거기서 끊는다(null은 끊지 않는다).
//       끊긴 구간이 n장이면 ceil(n/4)개 묶음으로 고르게 나눈다. 앞 묶음이 더 크거나 같다.

// layout.ts
export type Rect = { x: number; y: number; w: number; h: number };
export function pickLayout(aspects: number[]): Exclude<LayoutKind, 'auto'>;
export function computeLayout(aspects: number[], kind: LayoutKind, width: number): { height: number; rects: Rect[] };
export const MAX_ROW_RATIO = 0.9;    // 한 줄 높이는 width * 0.9를 넘지 않는다. 넘으면 줄을 줄여 왼쪽에 붙인다.
```

`pickLayout` 규칙(spec 7절 표). 세로 사진은 aspect < 1.

| 장수 | 조건 | 결과 |
|---|---|---|
| 1 | 가로 / 세로 | `row` / `half` |
| 2 | 둘 다 가로 / 그 밖 | `column` / `row` |
| 3 | 모두 세로 / 그 밖 | `row` / `bigTop` |
| 4 | 모두 세로 / 그 밖 | `row` / `grid` |

`computeLayout`: `row`는 모든 사진을 같은 높이로 폭에 맞춘다(h = width / Σaspect, 상한 적용). `column`은 각 사진을 폭에 맞춰 쌓는다. `bigTop`은 첫 가로 사진(없으면 첫 사진)을 위 한 줄에, 나머지를 아래 한 줄에 둔다. `grid`는 2열이고 칸 비율은 사진들의 평균 aspect다(이때만 사진이 잘린다). `half`는 폭의 절반으로 왼쪽에 둔다. 사진 사이 틈은 0이다.

- [ ] **Step 1: 실패하는 테스트 쓰기**

```ts
const p = (t: number | null, aspect = 1.5) => ({ src: { root: 'activity', path: `${t}.jpg` } as const, takenAt: t, aspect });
const min = 60_000;
test.each([[1,[1]],[4,[4]],[5,[3,2]],[6,[3,3]],[7,[4,3]],[9,[3,3,3]]])('splits %i evenly', (n, sizes) =>
  expect(groupPhotos(Array.from({ length: n }, (_, i) => p(i * min))).map(g => g.length)).toEqual(sizes));
test('breaks at time gap', () =>
  expect(groupPhotos([p(0), p(1 * min), p(30 * min), p(31 * min)]).map(g => g.length)).toEqual([2, 2]));
test('null times never break', () => expect(groupPhotos([p(null), p(null), p(null)]).length).toBe(1));
test('keeps input order', () =>
  expect(groupPhotos([p(5 * min), p(0)]).flat().map(x => x.takenAt)).toEqual([5 * min, 0]));

test.each([[[1.5],'row'],[[0.56],'half'],[[1.5,1.5],'column'],[[0.56,0.56],'row'],[[0.56,1.5],'row'],
  [[0.56,0.56,0.56],'row'],[[1.5,1.5,0.56],'bigTop'],[[0.56,0.56,0.56,0.56],'row'],[[1.5,1.5,1.5,0.56],'grid']])(
  'pickLayout %j → %s', (a, k) => expect(pickLayout(a as number[])).toBe(k));
test('row fills width with equal heights, no gaps', () => {
  const { height, rects } = computeLayout([0.5, 0.5, 0.5], 'row', 1200);
  expect(rects.map(r => r.w)).toEqual([400, 400, 400]); expect(height).toBe(800);
  expect(rects[1].x).toBe(400);
});
test('row is capped and left aligned', () => {
  const { height, rects } = computeLayout([0.5, 0.5], 'row', 1200);   // 상한 없으면 1200
  expect(height).toBe(1080); expect(rects[0].x).toBe(0); expect(rects[1].x + rects[1].w).toBe(1080);
});
test('half uses half width', () => expect(computeLayout([0.5], 'half', 1200)).toEqual({ height: 1200, rects: [{ x: 0, y: 0, w: 600, h: 1200 }] }));
test('column stacks', () => expect(computeLayout([2, 2], 'column', 1200).height).toBe(1200));
test('bigTop puts first landscape on top', () => {
  const { rects } = computeLayout([0.5, 2, 2], 'bigTop', 1200);
  expect(rects[1]).toEqual({ x: 0, y: 0, w: 1200, h: 600 }); expect(rects[0].y).toBe(600);
});
test('auto equals pickLayout', () => expect(computeLayout([1.5], 'auto', 1200)).toEqual(computeLayout([1.5], 'row', 1200)));
test('rects are whole pixels', () => computeLayout([0.56, 0.75, 1.33], 'row', 1200).rects.forEach(r => expect(Number.isInteger(r.w)).toBe(true)));
```

- [ ] **Step 2: 실패 확인.** Run: `npx vitest run tests/core/arrange.test.ts tests/core/layout.test.ts` — Expected: FAIL
- [ ] **Step 3: `groupPhotos`, `pickLayout`, `computeLayout` 구현.** 정수로 맞출 때 남는 픽셀은 줄의 마지막 사진에 준다.
- [ ] **Step 4: 통과 확인.** Expected: PASS
- [ ] **Step 5: 커밋.** `git commit -am "feat: photo grouping and bundle layout"`

---

### Task 3: 명령 (순수 함수)

**Files:**
- Create: `src/core/commands.ts`
- Test: `tests/core/commands.test.ts`

**Interfaces:**
- Consumes: `groupPhotos`, `PhotoInput` (Task 2), 타입 (Task 1)
- Produces:

```ts
export type Command =
  | { type: 'insertPhotos'; at: number; photos: PhotoInput[] }          // groupPhotos로 묶어 at부터 photos 블록들을 넣는다(layout 'auto')
  | { type: 'addPhotosToBlock'; blockId: string; photos: PhotoInput[] } // 한 묶음은 4장까지. 넘치는 사진은 다음 자리에 새 묶음으로
  | { type: 'insertText'; at: number; text: string }                    // 빈 줄로 나눈 문단들을 text 블록 하나로
  | { type: 'updateText'; blockId: string; paragraphs: string[] }       // 모두 비면 블록을 지운다
  | { type: 'removeBlock'; blockId: string }
  | { type: 'moveBlock'; blockId: string; to: number }
  | { type: 'removePhoto'; blockId: string; itemId: string }            // 마지막 사진이면 블록을 지운다
  | { type: 'setLayout'; blockId: string; layout: LayoutKind }
  | { type: 'setFocus'; blockId: string; itemId: string; focus: { x: number; y: number } }
  | { type: 'setTitle'; blockId: string; itemId?: string; title: Overlay | null }
  | { type: 'textToTitle'; blockId: string }     // text 블록의 첫 문단을 바로 앞 photos 블록의 제목으로 옮긴다
  | { type: 'titleToText'; blockId: string }     // photos 블록의 제목을 바로 뒤 text 블록으로 내린다
  | { type: 'addLabel'; blockId: string; itemId: string; label: Omit<Label, 'id'> }
  | { type: 'updateLabel'; blockId: string; itemId: string; labelId: string; patch: Partial<Omit<Label, 'id'>> }
  | { type: 'removeLabel'; blockId: string; itemId: string; labelId: string }
  | { type: 'addLogo' }                          // 맨 끝에 logo 블록. 이미 있으면 그대로
  | { type: 'setTitleText'; title: string };     // 이야기 제목(내보내는 파일 이름)
export const CommandSchema: z.ZodType<Command>;
export class CommandError extends Error {}
export function applyCommand(story: Story, cmd: Command, newId: () => string): Story;   // 원본을 바꾸지 않는다. rev는 건드리지 않는다
```

- [ ] **Step 1: 실패하는 테스트 쓰기.** 헬퍼 `ids()`는 'id1','id2'…를 돌려준다. `ph(n)`은 n번째 가로 사진 입력이다.

```ts
test('insertPhotos groups into bundles at index', () => {
  const s = applyCommand(withText, { type: 'insertPhotos', at: 0, photos: [ph(1), ph(2), ph(3), ph(4), ph(5)] }, ids());
  expect(s.blocks.map(b => b.type)).toEqual(['photos', 'photos', 'text']);
  expect((s.blocks[0] as PhotosBlock).items).toHaveLength(3);
  expect((s.blocks[0] as PhotosBlock).layout).toBe('auto');
  expect((s.blocks[0] as PhotosBlock).items[0]).toMatchObject({ focus: { x: 0.5, y: 0.5 }, labels: [] });
});
test('insertText splits paragraphs on blank lines, trims', () =>
  expect((applyCommand(empty, { type: 'insertText', at: 0, text: ' 첫 줄\n둘째 줄\n\n\n다음 문단 ' }, ids()).blocks[0] as TextBlock).paragraphs)
    .toEqual(['첫 줄\n둘째 줄', '다음 문단']));
test('insertText with only whitespace is a no-op', () => expect(applyCommand(empty, { type: 'insertText', at: 0, text: ' \n ' }, ids())).toEqual(empty));
test('addPhotosToBlock overflows past 4 into a new bundle after it', () => { /* 3장 묶음에 3장 추가 → [4장, 2장] */ });
test('removePhoto on last item removes block', () => { /* blocks 길이 1 감소 */ });
test('updateText with all-empty paragraphs removes block', () => {});
test('moveBlock reorders and clamps', () => { /* to: 99 → 맨 끝 */ });
test('textToTitle moves first paragraph onto previous photos block', () => {
  // [photos, text(['1조: Allen, Teddy', '둘째 문단'])] → photos.title = {text:'1조: Allen, Teddy', color:'auto', size:34}, text.paragraphs = ['둘째 문단']
});
test('textToTitle removes text block when it had one paragraph', () => {});
test('textToTitle without a photos block before throws CommandError', () => {});
test('titleToText is the inverse', () => {});
test('setTitle on item sets item title, null clears', () => {});
test('labels: add gets id, update patches, remove deletes', () => {});
test('label x,y are clamped to 0..1', () => { /* updateLabel patch {x: 1.4} → 1 */ });
test('addLogo is idempotent and stays last', () => {});
test('unknown blockId throws CommandError', () => expect(() => applyCommand(empty, { type: 'removeBlock', blockId: 'nope' }, ids())).toThrow(CommandError));
test('does not mutate input', () => { const before = structuredClone(withText); applyCommand(withText, { type: 'addLogo' }, ids()); expect(withText).toEqual(before); });
test('result always passes StorySchema', () => { /* 위 모든 결과에 StorySchema.parse */ });
```

`{ /* … */ }`로 줄인 테스트는 주석의 값으로 단언을 쓴다. 이름과 기대값이 곧 요구사항이다.

- [ ] **Step 2: 실패 확인.** Run: `npx vitest run tests/core/commands.test.ts` — Expected: FAIL
- [ ] **Step 3: `applyCommand`, `CommandSchema` 구현.**
- [ ] **Step 4: 통과 확인.** Expected: PASS
- [ ] **Step 5: 커밋.** `git commit -am "feat: story commands"`

---

### Task 4: 문서 저장과 되돌리기

**Files:**
- Create: `src/core/store.ts`, `tests/helpers/fixtures.ts`
- Test: `tests/core/store.test.ts`

**Interfaces:**
- Consumes: `applyCommand`, `Command` (Task 3), `toolDir`, `assertWritable` (Task 1)
- Produces:

```ts
export class StoryStore {
  constructor(roots: Roots);
  load(): Promise<Story>;                 // 없으면 emptyStory(활동 폴더 이름)을 돌려준다(파일은 아직 만들지 않는다)
  apply(cmd: Command): Promise<Story>;    // 읽기 → 적용 → rev+1 → 기록 → 원자적 쓰기
  undo(): Promise<Story | null>;          // 되돌릴 것이 없으면 null
  redo(): Promise<Story | null>;
  rev(): Promise<number>;                 // 파일의 현재 rev. 파일이 없으면 0
  recordExport(fileName: string): Promise<Story>;   // story.exports에 추가(기록·rev에는 넣지 않는다)
}
export const HISTORY_LIMIT = 50;
// 파일: <toolDir>/story.json, <toolDir>/story.history.json ({ undo: Story[]; redo: Story[] })

// tests/helpers/fixtures.ts
export async function makeClub(opts?: { photos?: FixturePhoto[] }): Promise<{ roots: Roots; cleanup(): Promise<void> }>;
// os.tmpdir() 아래 '내 드라이브 테스트 <난수>/300야드 동호회/20260524 베르힐 영종 CC'를 만든다.
export type FixturePhoto = { name: string; width: number; height: number; color: string; exifOrientation?: number; takenAt?: Date; mtime?: Date };
```

원자적 쓰기는 같은 폴더의 임시 파일에 쓴 뒤 이름을 바꾸는 방식이다. 기록은 매 `apply` 전에 직전 문서를 `undo`에 넣고 `redo`를 비운다.

- [ ] **Step 1: 실패하는 테스트 쓰기**

```ts
test('load on fresh activity returns empty story named after folder', async () =>
  expect((await store.load()).title).toBe('20260524 베르힐 영종 CC'));
test('apply persists readable JSON and bumps rev', async () => {
  const s = await store.apply({ type: 'insertText', at: 0, text: '안녕' });
  expect(s.rev).toBe(1);
  const raw = await fs.readFile(path.join(toolDir(roots.activityDir), 'story.json'), 'utf8');
  expect(raw).toContain('\n  "blocks"'); expect(JSON.parse(raw)).toEqual(s);
});
test('undo then redo round-trips', async () => { /* apply×2 → undo → blocks 1개, redo → 2개. rev는 계속 증가 */ });
test('undo with nothing returns null', async () => expect(await store.undo()).toBeNull());
test('apply after undo clears redo', async () => {});
test('history is capped at HISTORY_LIMIT', async () => { /* 55번 apply → undo 50번 성공, 51번째 null */ });
test('a second store on the same folder sees the change and can undo it', async () => {
  await store.apply({ type: 'insertText', at: 0, text: 'a' });
  const other = new StoryStore(roots);
  expect((await other.load()).blocks).toHaveLength(1);
  expect((await other.undo())!.blocks).toHaveLength(0);          // 다음 단계에서 MCP 프로세스가 이렇게 쓴다
});
test('recovers from corrupt file using last history entry', async () => {
  await store.apply({ type: 'insertText', at: 0, text: 'a' }); await store.apply({ type: 'insertText', at: 1, text: 'b' });
  await fs.writeFile(path.join(toolDir(roots.activityDir), 'story.json'), '{ "version": 1, "blo');
  const s = await store.load(); expect(s.blocks).toHaveLength(1);
  expect(await fs.readdir(toolDir(roots.activityDir))).toContain('story.corrupt.json');   // 깨진 파일은 보관
});
test('failed command leaves file untouched', async () => { /* removeBlock 'nope' → rejects, rev 그대로 */ });
test('never writes outside tool dir', async () => { /* apply 뒤 활동 폴더 최상위 목록이 처음과 같다 */ });
```

- [ ] **Step 2: 실패 확인.** Run: `npx vitest run tests/core/store.test.ts` — Expected: FAIL
- [ ] **Step 3: `fixtures.ts`(sharp로 단색 JPEG 생성, EXIF 방향과 수정 시각 지정 가능)와 `StoryStore` 구현.**
- [ ] **Step 4: 통과 확인.** Expected: PASS
- [ ] **Step 5: 커밋.** `git commit -am "feat: story store with shared undo history"`

---

### Task 5: 설정, 활동 폴더와 자료 목록, 축소 이미지

**Files:**
- Create: `src/core/config.ts`, `src/core/library.ts`, `src/core/images.ts`
- Test: `tests/core/config.test.ts`, `tests/core/library.test.ts`, `tests/core/images.test.ts`

**Interfaces:**
- Consumes: `makeClub` (Task 4), 경로 함수 (Task 1)
- Produces:

```ts
// config.ts
export type UserConfig = { clubRoot: string | null };
export function readUserConfig(): Promise<UserConfig>;  export function writeUserConfig(c: UserConfig): Promise<void>;   // userDir()/config.json
export type ClubData = { members: string[]; logo: string | null };       // logo는 clubToolDir 안의 파일 이름
export function readClub(clubRoot: string): Promise<ClubData>;           // 없으면 { members: [], logo: null }
export function writeClub(clubRoot: string, d: ClubData): Promise<void>;
export function saveLogo(clubRoot: string, image: Buffer): Promise<ClubData>;   // PNG로 바꿔 logo.png로 저장

// library.ts
export type Activity = { name: string; dir: string; hasStory: boolean };
export function listActivities(clubRoot: string): Promise<Activity[]>;   // 바로 아래 폴더. '_'로 시작하는 폴더 제외. 이름 내림차순
export type AssetInfo = { ref: AssetRef; kind: 'photo' | 'video'; name: string; bytes: number;
  width: number; height: number; takenAt: number | null; topLuma: number | null };   // 영상은 width,height 0, topLuma null
export function listAssets(activityDir: string): Promise<AssetInfo[]>;
// 활동 폴더와 그 아래 2단계까지. '_도구' 폴더와 story.exports에 든 파일은 제외.
// 사진: .jpg .jpeg .png .gif(첫 장면)  영상: .mp4 .mov
// 내용이 같은 파일은 하나만 남긴다(폴더 최상위에 있는 것 우선, 그다음 이름순). takenAt 오름차순, null은 뒤.

// images.ts
export function imageInfo(absPath: string): Promise<{ width: number; height: number; takenAt: number | null; topLuma: number }>;
// width,height는 EXIF 방향을 적용한 값. takenAt: EXIF 촬영 시각 → 파일 이름의 YYYYMMDD_HHMMSS → 수정 시각.
// topLuma: 위쪽 25% 띠의 평균 밝기 0~1.
export function thumbnail(absPath: string, size: 320 | 1600): Promise<Buffer>;   // 긴 변 기준 JPEG, 방향 적용
// 둘 다 userDir()/cache에 (경로, 크기, 수정 시각)으로 캐시한다.
```

- [ ] **Step 1: 실패하는 테스트 쓰기**

```ts
test('listActivities skips tool folders, newest first', async () => { /* '_등록도구','20250425 A','20260524 B' → ['20260524 B','20250425 A'] */ });
test('listAssets finds photos and videos, sorted by takenAt', async () => {});
test('takenAt falls back to file name then mtime', async () => {
  // '20260508_194652.jpg'(EXIF 없음) → new Date(2026,4,8,19,46,52).getTime()
});
test('reports oriented size', async () => {
  // 1600x900 픽셀에 exifOrientation 6 → { width: 900, height: 1600 }
});
test('dedupes identical files', async () => {
  // 같은 바이트를 '20260508_194652.jpg'와 'KakaoTalk_20260629_164744669_11.jpg'로 → 결과 1개, 이름은 폴더 최상위·이름순 첫째
});
test('includes 등록 folder images but not _도구 or exported files', async () => {});
test('topLuma: white-top image > 0.9, black-top < 0.1', async () => {});
test('thumbnail fits 320 and is cached', async () => { /* 두 번째 호출 전에 원본을 지워도 같은 버퍼 */ });
test('gif yields first frame info', async () => {});
test('club data round-trips under _등록도구 with Korean names', async () => { /* members ['Allen','혜정'] */ });
test('unreadable image is skipped, not thrown', async () => { /* 0바이트 .jpg → 목록에서 빠지고 나머지는 나온다 */ });
```

- [ ] **Step 2: 실패 확인.** Run: `npx vitest run tests/core/config.test.ts tests/core/library.test.ts tests/core/images.test.ts` — Expected: FAIL
- [ ] **Step 3: 구현.** 내용 비교는 바이트 수가 같은 파일끼리만 해시를 계산한다(실제 폴더에 수 MB 사진이 60장 넘는다).
- [ ] **Step 4: 통과 확인.** Expected: PASS
- [ ] **Step 5: 커밋.** `git commit -am "feat: config, activity library, image info and thumbnails"`

---

### Task 6: 표현 컴포넌트와 정적 HTML

**Files:**
- Create: `src/render/StoryView.tsx`, `src/render/story.css`, `src/render/html.ts`
- Test: `tests/render/storyview.test.tsx`

**Interfaces:**
- Consumes: `computeLayout` (Task 2), 타입 (Task 1), `AssetInfo` (Task 5)
- Produces:

```ts
export type RenderCtx = {
  assets: Map<string, AssetInfo>;                 // key = `${root}:${path}`
  urlFor(ref: AssetRef): string;                  // 화면은 1600 축소 이미지 주소, 내보내기는 원본 주소
  logoUrl: string | null;
};
export function assetKey(ref: AssetRef): string;
export function BlockView(props: { block: Block; width: number; ctx: RenderCtx }): JSX.Element;
export function StoryView(props: { story: Story; ctx: RenderCtx }): JSX.Element;
export function resolveTitleColor(color: 'auto' | string, lumas: number[]): string;   // auto: 평균 < 0.62 → '#FFFFFF', 아니면 '#111111'
export function renderStoryHtml(story: Story, ctx: RenderCtx): string;                // <!doctype html>… story.css를 <style>로 넣는다
```

DOM 약속(화면과 내보내기가 기댄다): 블록마다 `<section data-block-id data-block-type>`, 사진마다 `<figure data-item-id style="left/top/width/height">` 안에 `<img>`(object-fit: cover, object-position은 focus), 블록 제목 `<div class="title">`, 사진 제목 `<div class="item-title">`, 자유 글자 `<span class="label" data-label-id>`. 폭은 `story.width`로 고정하고 블록 높이는 `computeLayout`의 값이다. 블록 사이 여백 24px, 글 문단 글자 크기 30px, 줄 간격 1.7.

글자 규칙: 제목은 사진 영역의 왼쪽 위(여백 16px)에 놓이고 `max-width`는 사진 영역 폭이며 넘치면 줄을 바꾼다(잘리지 않는다). 제목과 자유 글자에는 반대 밝기의 옅은 그림자를 둔다. 블록 제목은 첫 줄 사진들의 `topLuma` 평균으로, 사진 제목은 그 사진의 `topLuma`로 색을 정한다.

- [ ] **Step 1: 실패하는 테스트 쓰기** (`react-dom/server`의 정적 마크업을 문자열·DOM으로 검사)

```ts
test('photos block uses layout rects', () => { /* 0.5 비율 3장 → figure width 400px 셋, section height 800px */ });
test('auto title is white on dark top, dark on bright top', () => {
  expect(resolveTitleColor('auto', [0.2, 0.3])).toBe('#FFFFFF'); expect(resolveTitleColor('auto', [0.9])).toBe('#111111');
  expect(resolveTitleColor('#F2792B', [0.9])).toBe('#F2792B');
});
test('title wraps instead of clipping', () => { /* .title 스타일에 max-width가 있고 white-space: nowrap, overflow: hidden이 없다 */ });
test('label is positioned in percent and rotated', () => { /* x .25 y .5 rotate -12 → left:25%; top:50%; rotate(-12deg) */ });
test('text block renders paragraphs with line breaks kept', () => {});
test('focus maps to object-position', () => { /* {x:.2,y:.8} → 20% 80% */ });
test('missing asset placeholder', () => {
  // ctx.assets에 없는 사진 → <figure class="missing">에 파일 이름과 "사진을 찾을 수 없습니다", 4:3 자리. 던지지 않는다.
});
test('logo block renders logo image, or nothing when club has no logo', () => {});
test('text is escaped', () => { /* '<b>x</b>' 문단이 그대로 글자로 */ });
test('renderStoryHtml is a full document with inlined css and fixed body width', () => {});
```

- [ ] **Step 2: 실패 확인.** Run: `npx vitest run tests/render` — Expected: FAIL
- [ ] **Step 3: 구현.** 컴포넌트는 상태와 이벤트 처리기를 갖지 않는다. 편집 동작은 Task 10, 11이 바깥에서 덧씌운다.
- [ ] **Step 4: 통과 확인.** Expected: PASS
- [ ] **Step 5: 커밋.** `git commit -am "feat: shared story rendering"`

---

### Task 7: 긴 이미지로 내보내기

**Files:**
- Create: `src/core/export.ts`
- Test: `tests/core/export.test.ts`

**Interfaces:**
- Consumes: `renderStoryHtml`, `RenderCtx` (Task 6), `listAssets` (Task 5), `readClub` (Task 5), `StoryStore.recordExport` (Task 4), `assertWritable` (Task 1)
- Produces:

```ts
export type Shot = { blockId: string; png: Buffer; height: number };
export function shootBlocks(story: Story, roots: Roots): Promise<Shot[]>;
// 설치된 브라우저(channel 'chrome', 없으면 'msedge')를 화면 없이 띄워 블록별로 찍는다. deviceScaleFactor 1.
// 사진은 원본 파일을 쓴다. HTTP 서버에 기대지 않는다. 끝에 logo 블록이 없고 동호회 로고가 있으면 로고를 덧붙여 찍는다.
// 둘 다 없으면 ExportError('Chrome 또는 Edge가 필요합니다').
export const JPG_MAX_HEIGHT = 65535;
export function planPages(heights: number[], maxHeight: number | null): number[][];   // 블록 번호 묶음. 블록 경계에서만 나눈다
export type ExportOptions = { format: 'png' | 'jpg'; maxHeight: number | null; quality?: number };   // quality 기본 88
export type ExportFile = { name: string; buffer: Buffer; width: number; height: number };
export function compose(shots: Shot[], width: number, baseName: string, opts: ExportOptions): Promise<ExportFile[]>;
// 흰 바탕에 위에서부터 이어 붙인다. 한 장이면 '<baseName>.png', 여러 장이면 '<baseName>-1.png', '-2'…
// jpg이고 maxHeight가 null이거나 65535보다 크면 65535로 나눈다.
export function saveExport(files: ExportFile[], roots: Roots, store: StoryStore): Promise<string[]>;
// outputDir에 쓴다. 도구가 만들지 않은 같은 이름 파일이 있으면 '<baseName> (2).png'처럼 번호를 붙인다. story.exports에 기록한다.
export class ExportError extends Error {}
```

- [ ] **Step 1: 실패하는 테스트 쓰기**

```ts
test.each([[[100, 200, 300], null, [[0, 1, 2]]], [[100, 200, 300], 350, [[0, 1], [2]]], [[100, 900, 100], 500, [[0], [1], [2]]]])(
  'planPages %j max %s', (h, max, pages) => expect(planPages(h, max)).toEqual(pages));   // 한 블록이 한계보다 커도 자르지 않고 혼자 한 쪽
test('compose stacks shots on white at story width', async () => {
  // 빨강 1200x100, 파랑 1200x50 → 1200x150 PNG, (0,0) 빨강, (0,120) 파랑
});
test('compose names split files in order', async () => { /* maxHeight 120 → ['베르힐-1.png','베르힐-2.png'] */ });
test('jpg auto split', async () => { /* 높이 40000짜리 shot 둘, format jpg, maxHeight null → 파일 2개 */ });
test('saveExport never overwrites a foreign file', async () => {
  // 등록/베르힐.png를 미리 만들어 둔다 → 저장 결과 '베르힐 (2).png', 원래 파일 내용 그대로, story.exports = ['베르힐 (2).png']
});
test('saveExport overwrites its own previous export', async () => { /* 두 번 저장 → 파일 1개 */ });
test('shootBlocks renders real photos from a Korean path', async () => {
  // makeClub 사진 2장 + 글 1블록 → shots 2개(+로고 없음), 각 폭 1200, photos shot 높이 = computeLayout 높이
}, 60_000);
test('long story', async () => { /* 글 블록 60개 → shots 60개, compose 결과 1장, 높이 = Σheight */ }, 120_000);
test('appends club logo when story has none', async () => {});
test('missing photo still exports with placeholder', async () => {});
```

- [ ] **Step 2: 실패 확인.** Run: `npx vitest run tests/core/export.test.ts` — Expected: FAIL
- [ ] **Step 3: 구현.** `saveExport`는 파일 이름을 정해 `recordExport`로 먼저 기록한 뒤 `assertWritable`을 거쳐 쓴다. 브라우저에 사진을 넘기는 방법(임시 HTML 파일과 file 주소, 또는 요청 가로채기)은 Context7에서 playwright 문서를 확인하고 고른다. 임시 파일은 `userDir()/cache`에 두고 끝나면 지운다. 글꼴과 사진이 모두 실린 뒤에 찍는다.
- [ ] **Step 4: 통과 확인.** Expected: PASS
- [ ] **Step 5: 커밋.** `git commit -am "feat: long image export"`

---

### Task 8: 로컬 서버

**Files:**
- Create: `src/server/app.ts`, `src/server/main.ts`
- Test: `tests/server/app.test.ts`

**Interfaces:**
- Consumes: Task 4, 5, 7의 모든 Produces
- Produces: `export function buildApp(): Promise<FastifyInstance>` 와 아래 HTTP 약속. `:a`는 URL 인코딩한 활동 폴더 이름이다.

| 메서드와 경로 | 요청 | 응답 |
|---|---|---|
| GET `/api/config` | | `UserConfig & { club: ClubData \| null }` |
| PUT `/api/config` | `{ clubRoot }` | 폴더가 없으면 400 `{ error }` |
| GET `/api/dirs?path=` | 빈 값이면 드라이브 목록 | `{ path, parent, dirs: string[] }` |
| PUT `/api/club` | `{ members }` | `ClubData` |
| POST `/api/club/logo` | 이미지 본문 | `ClubData` |
| GET `/api/club/logo` | | PNG, 없으면 404 |
| GET `/api/activities` | | `Activity[]` |
| GET `/api/activities/:a/assets` | | `AssetInfo[]` |
| GET `/api/activities/:a/image?root=&path=&size=320\|1600` | | JPEG |
| GET `/api/activities/:a/story` | | `Story` |
| POST `/api/activities/:a/commands` | `Command` | `Story`. 잘못된 명령은 400 `{ error }` |
| POST `/api/activities/:a/undo`, `/redo` | | `Story`, 없으면 204 |
| GET `/api/activities/:a/events` | SSE | rev가 바뀌면 `data: {"rev":n}` (파일을 1초마다 확인) |
| POST `/api/activities/:a/export/prepare` | | `{ token, width, height, bytes: { png, jpg } }` |
| POST `/api/activities/:a/export/commit` | `{ token, format, maxHeight }` | `{ files: string[] }` (저장된 전체 경로) |

`main.ts`: `127.0.0.1:4300`에서 듣고, `dist/web`을 정적으로 내주고, 브라우저로 주소를 연다. 포트가 쓰이는 중이면 다음 번호를 쓴다.

- [ ] **Step 1: 실패하는 테스트 쓰기** (`app.inject` 사용, `CLUB_POST_MAKER_HOME`을 임시 폴더로)

```ts
test('first run: no club root', async () => expect((await get('/api/config')).clubRoot).toBeNull());
test('rejects non-existent club root with 400', async () => {});
test('command flow: insertText → story has block → undo → empty', async () => {});
test('invalid command body → 400 with Korean message, story unchanged', async () => {});
test('image endpoint refuses path traversal with 400', async () => { /* path=../../x.jpg */ });
test('activity name with spaces and Korean round-trips', async () => {});
test('events stream emits when another store writes', async () => { /* new StoryStore(roots).apply(...) 뒤 2초 안에 rev 이벤트 */ });
test('export prepare/commit writes file into 등록', async () => {}, 60_000);
test('commit with unknown token → 400', async () => {});
test('listens on loopback only', async () => { /* main의 listen 옵션 host === '127.0.0.1' */ });
```

- [ ] **Step 2: 실패 확인.** Run: `npx vitest run tests/server` — Expected: FAIL
- [ ] **Step 3: 구현.** prepare가 찍은 결과는 토큰별로 메모리에 10분 둔다.
- [ ] **Step 4: 통과 확인.** Expected: PASS
- [ ] **Step 5: 커밋.** `git commit -am "feat: local http server"`

---

### Task 9: 화면 — 틀, 처음 설정, 활동 고르기, 자료 목록

**Files:**
- Create: `vite.config.ts`, `index.html`, `src/web/main.tsx`, `src/web/App.tsx`, `src/web/api.ts`, `src/web/Setup.tsx`, `src/web/ActivityPicker.tsx`, `src/web/AssetPane.tsx`, `src/web/tokens.css`(화면 디자인 방향의 색·글꼴·크기를 CSS 변수로), `src/web/app.css`, `src/web/fonts/`
- Test: `tests/web/api.test.ts`, `tests/web/assetpane.test.tsx`

**Interfaces:**
- Consumes: Task 8의 HTTP 약속
- Produces:

```ts
// api.ts — Task 8 표의 경로를 그대로 감싼 함수들
export const api: { config(); setClubRoot(p); dirs(p); setMembers(m); uploadLogo(f); activities(); assets(a); imageUrl(a, ref, size);
  story(a); command(a, cmd): Promise<Story>; undo(a); redo(a); onRev(a, cb): () => void; exportPrepare(a); exportCommit(a, token, opts) };
// AssetPane.tsx
export function AssetPane(props: { activity: string; assets: AssetInfo[]; used: Set<string> }): JSX.Element;
// 사진 칸은 draggable이고 dataTransfer 'application/x-club-assets'에 AssetRef[] JSON을 싣는다. 여러 장을 골라(Ctrl/Shift 클릭) 한꺼번에 끈다.
```

화면 구성은 spec 4.4의 그림을 따른다: 왼쪽 자료, 가운데 이야기, 오른쪽 설정, 위에 활동 이름과 "긴 이미지로 저장". 처음 실행하면 `Setup`이 뜬다(동호회 폴더 고르기 → 회원 이름 → 로고, spec 4.8). 폴더는 `/api/dirs`로 서버 쪽 폴더를 탐색해 고른다.

- [ ] **Step 1: 실패하는 테스트 쓰기** (jsdom + @testing-library/react)

```ts
test('used assets are marked', () => { /* used에 든 사진 칸에 '사용됨' 표시 */ });
test('videos are listed but disabled with "다음 단계에서 지원"', () => {});
test('dragging a multi-selection carries all refs in time order', () => {});
test('api.command posts JSON and returns story; 400 surfaces server message', async () => {});
```

- [ ] **Step 2: 실패 확인.** Run: `npx vitest run tests/web` — Expected: FAIL
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인.** Expected: PASS. 그리고 `npm start`로 띄워 실제 동호회 폴더(`G:\내 드라이브\300야드 동호회`)를 고르면 활동 목록과 사진 축소 이미지가 보이는지 눈으로 확인한다.
- [ ] **Step 5: 커밋.** `git commit -am "feat: web shell, setup, asset pane"`

---

### Task 10: 화면 — 이야기 쌓기

**Files:**
- Create: `src/web/StoryPane.tsx`, `src/web/DropSlot.tsx`, `src/web/YardRail.tsx`, `src/web/useStory.ts`
- Test: `tests/web/storypane.test.tsx`, `tests/web/yardrail.test.tsx`

**Interfaces:**
- Consumes: `StoryView`/`BlockView`/`RenderCtx` (Task 6), `api` (Task 9), `Command` (Task 3)
- Produces:

```ts
export function useStory(activity: string): { story: Story | null; run(cmd: Command): Promise<void>; undo(): void; redo(): void; error: string | null };
// 서버가 돌려준 문서가 유일한 상태다. onRev로 바깥 변경(다음 단계의 Claude)을 받아 다시 읽는다.
export function StoryPane(props: { story: Story; ctx: RenderCtx; selected: Selection; onSelect(s: Selection): void; run(cmd: Command): Promise<void> }): JSX.Element;
export type Selection = { blockId: string; itemId?: string; labelId?: string } | null;
```

```ts
export function YardRail(props: { blockTops: number[]; totalHeight: number; scale: number; selectedIndex: number | null }): JSX.Element;
// blockTops, totalHeight는 저장될 이미지 기준 픽셀이다. 500마다 눈금, 1000마다 숫자('1,000'). 맨 아래 '전체 8,420px'.
export function railTicks(totalHeight: number): { y: number; label: string | null }[];
```

이야기는 `story.width`(1200) 폭으로 그린 뒤 가운데 칸 폭에 맞춰 통째로 줄여 보여 준다. 그래야 화면과 저장된 이미지가 같다.

동작(spec 4.4.1):
- 블록 사이와 맨 아래에 "여기에 넣기" 자리가 있다. 사진을 끌어 놓으면 `insertPhotos`, 기존 사진 묶음 위에 놓으면 `addPhotosToBlock`.
- 넣기 자리를 누르면 글 입력 칸이 열리고, Ctrl+Enter 또는 바깥을 누르면 `insertText`. 여러 문단을 붙여 넣어도 된다.
- 글 블록을 두 번 누르면 그 자리에서 고치고 `updateText`.
- 블록 왼쪽 손잡이를 끌어 순서를 바꾸면 `moveBlock`. 블록을 고르고 Delete를 누르면 `removeBlock`(사진을 골랐으면 `removePhoto`).
- Ctrl+Z, Ctrl+Y(또는 Ctrl+Shift+Z)는 `undo`, `redo`. 글 입력 중에는 브라우저 기본 동작에 맡긴다.
- 서버 오류는 화면 위쪽에 한 줄로 보여 주고 문서는 그대로 둔다.

- [ ] **Step 1: 실패하는 테스트 쓰기**

```ts
test('dropping assets on a slot runs insertPhotos at that index with takenAt and aspect from assets', async () => {});
test('dropping on a photos block runs addPhotosToBlock', async () => {});
test('typing in a slot and pressing Ctrl+Enter runs insertText', async () => {});
test('Delete on selected block runs removeBlock; on selected photo runs removePhoto', async () => {});
test('Ctrl+Z calls undo, but not while a text field has focus', async () => {});
test('rev event from outside reloads the story', async () => {});
test('server error is shown and story stays', async () => {});
test('railTicks: 1240 → ticks at 0,500,1000 with labels "0", null, "1,000"', () => {});
test('rail shows total as "전체 1,240px" and one handle per block', () => {});
```

- [ ] **Step 2: 실패 확인.** Run: `npx vitest run tests/web/storypane.test.tsx` — Expected: FAIL
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인.** Expected: PASS. `npm start`로 사진 9장을 한 번에 끌어 놓아 세 묶음으로 정돈되는지 눈으로 확인한다.
- [ ] **Step 5: 커밋.** `git commit -am "feat: story pane with drop-in arranging"`

---

### Task 11: 화면 — 설정 칸 (배치, 제목, 자유 글자, 보이는 부분)

**Files:**
- Create: `src/web/Inspector.tsx`, `src/web/LabelLayer.tsx`, `src/web/FocusDrag.tsx`
- Modify: `src/web/StoryPane.tsx` (고른 블록 위에 `LabelLayer`, `FocusDrag`를 덧씌운다)
- Test: `tests/web/inspector.test.tsx`

**Interfaces:**
- Consumes: `Selection`, `run` (Task 10), `ClubData.members` (Task 5)
- Produces: `export function Inspector(props: { story: Story; selected: Selection; members: string[]; run(cmd: Command): Promise<void> }): JSX.Element`

동작:
- 사진 묶음을 고르면: 배치 고르기(자동, 한 줄, 쌓기, 큰 사진+아래, 격자, 절반) → `setLayout`. 제목 입력 칸 → `setTitle`. 회원 이름 목록에서 고르면 제목 앞에 `이름 : `을 붙인다. 색(자동, 흰색, 검정, 주황), 크기.
- 사진 하나를 고르면: 사진 제목 → `setTitle`(itemId 포함). "글자 추가" → 사진 가운데에 `addLabel`(기본값은 Task 1의 Label 주석). 격자 배치일 때만 사진을 끌어 보이는 부분을 옮긴다 → `setFocus`.
- 자유 글자를 고르면: 끌어서 옮기면 `updateLabel {x,y}`, 내용·색·크기·기울기(-45~45도) 고치기, Delete는 `removeLabel`.
- 글 블록을 고르면: 바로 앞이 사진 묶음일 때 "사진 위에 얹기" → `textToTitle`. 제목이 있는 사진 묶음에는 "글로 내리기" → `titleToText`.

- [ ] **Step 1: 실패하는 테스트 쓰기**

```ts
test('picking a member prefixes the title once', async () => {
  // 제목 '300야드 젠틀맨'에서 Theo 선택 → setTitle text 'Theo : 300야드 젠틀맨'. 이어서 Lucas 선택 → 'Lucas : 300야드 젠틀맨'
});
test('layout buttons run setLayout', async () => {});
test('"사진 위에 얹기" is offered only when previous block is photos', async () => {});
test('dragging a label ends with updateLabel in 0..1 coordinates', async () => { /* 400x800 사진에서 (100,200)으로 → x .25, y .25 */ });
test('focus drag is available only in grid layout', async () => {});
test('clearing the title text runs setTitle null', async () => {});
```

- [ ] **Step 2: 실패 확인.** Run: `npx vitest run tests/web/inspector.test.tsx` — Expected: FAIL
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인.** Expected: PASS
- [ ] **Step 5: 커밋.** `git commit -am "feat: inspector, overlay titles and free labels"`

---

### Task 12: 저장 대화 상자, 전체 흐름 검사, 실행 안내

**Files:**
- Create: `src/web/ExportDialog.tsx`, `tests/e2e/smoke.test.ts`, `README.md`
- Test: `tests/web/exportdialog.test.tsx`, `tests/e2e/smoke.test.ts`

**Interfaces:**
- Consumes: `api.exportPrepare`, `api.exportCommit` (Task 9), `buildApp` (Task 8), `makeClub` (Task 4)

동작(spec 4.7): "긴 이미지로 저장"을 누르면 준비하는 동안 진행 표시가 나오고, 끝나면 `가로×세로 픽셀`과 PNG·JPG 각각의 용량을 보여 준다. 형식(PNG 기본)과 "여러 장으로 나누기"(끄면 한 장, 켜면 최대 세로 길이 입력, 기본 10000)를 고르고 저장하면 저장된 파일 경로를 보여 준다. JPG인데 세로가 65,535를 넘으면 "JPG는 자동으로 여러 장으로 나뉩니다"를 알린다.

README에는 필요한 것(Node 24, Chrome 또는 Edge), `npm install`, `npm start`, 도구가 파일을 쓰는 네 곳을 적는다.

- [ ] **Step 1: 실패하는 테스트 쓰기**

```ts
// exportdialog.test.tsx
test('shows size and both byte counts after prepare', async () => { /* '1200 × 8400', 'PNG 12.3MB', 'JPG 2.1MB' */ });
test('warns when jpg exceeds 65535 height', async () => {});
test('commit shows saved paths', async () => {});
// smoke.test.ts — 실제 서버와 실제 브라우저(playwright-core, channel chrome/msedge)
test('whole flow on a Korean-path club folder', async () => {
  // makeClub 사진 6장(가로 4, 세로 2, 한 장은 EXIF 방향 6) → 서버 시작 → 페이지 열기 → 활동 선택
  // → API로 insertPhotos 6장, insertText → 화면에 photos 블록 2개와 글이 보임 → 저장 버튼 → 대화 상자 → 저장
  // → 등록/<활동 이름>.png 가 있고 폭 1200 → 활동 폴더의 원본 파일 목록과 바이트가 처음과 같다
}, 120_000);
```

- [ ] **Step 2: 실패 확인.** Run: `npx vitest run tests/web/exportdialog.test.tsx tests/e2e` — Expected: FAIL
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인.** Run: `npx vitest run` — Expected: 전체 PASS
- [ ] **Step 5: 실제 자료로 확인.** `npm start` → `G:\내 드라이브\300야드 동호회` → `20260524 베르힐 영종 CC`에서 사진 몇 묶음과 글을 넣고 저장한다. 저장된 이미지를 열어 화면과 같은지, 글자가 잘리지 않는지, `등록\`의 기존 docx와 사진이 그대로인지 본다.
- [ ] **Step 6: 커밋.** `git commit -am "feat: export dialog, e2e smoke, readme"`
