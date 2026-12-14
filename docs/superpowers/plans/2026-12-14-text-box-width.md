# 글 상자와 전체 폭 조정 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 사진 묶음 안에 여러 줄 설명을 놓는 "글 상자"를 더하고, 이야기 전체의 가로 폭을 바꿀 수 있게 한다(사진은 저절로 맞춰지고 글자 크기는 그대로). 화면과 Claude(MCP)가 같은 명령을 쓴다.

**Architecture:**
- core: 글 상자 자료(`Note`)는 `PhotosBlock.notes`에 둔다. 한도·어림·자리 계산은 새 파일 `src/core/notes.ts`, 폭 값과 변 비율 맞추기는 새 파일 `src/core/width.ts`. 새 명령 `addNote`·`updateNote`·`removeNote`·`setWidth`는 `src/core/commands.ts`의 `applyCommand`를 지난다.
- 그리기: 글 상자가 있는 묶음만 `.photos`를 grid로 그려 글이 길면 묶음이 늘어난다. 글 상자가 없는 묶음의 결과는 그대로다.
- 화면: 묶음 띠의 "글 상자" 단추 → 그 자리의 입력 칸 → 명령 하나. 글 상자 고르기·띠·끌기·손잡이·키. 미니맵 옆의 "폭" 단추와 판.
- MCP: batch에 네 명령, read_story에 글 상자 줄과 폭.

**Tech Stack:** Node 24 + TypeScript ESM, zod 4, Fastify 5, React 19, Vite 8, playwright-core. 시험은 Vitest(core는 node, web은 파일 머리의 `// @vitest-environment jsdom`). 새 의존성은 없다.

**Spec:** `docs/superpowers/specs/2026-12-14-text-box-design.md`. 본문 1~11장은 글 상자, 부록 A1~A5는 폭 조정이다. 아래에서 "설계 N장"·"설계 AN"은 이 문서다. 구현자는 자기 작업이 가리키는 장을 읽는다.

**기준:** 가지 `feat/text-box-width` = main 789dc67 + 설계 문서 커밋들. 그 상태에서 `npm run typecheck`가 깨끗하고 `npx vitest run --maxWorkers=4`는 89개 파일·1611개 시험이 통과한다.

## Global Constraints

**쓰는 곳과 연결**
- 새로 쓰는 파일 자리가 없다. 글 상자와 폭은 작업 파일(`*.cpm.json`) 안에만 있다.
- 시험은 사용자의 실제 폴더(`G:\`, 내려받기, 문서)와 실제 `~/.club-post-maker`를 읽거나 쓰지 않는다(`tests/helpers/setup.ts`의 임시 `CLUB_POST_MAKER_HOME`).
- 화면 확인은 `dist/web`을 다시 만들지 않고 4300 포트를 쓰지 않는다: 임시 vite outDir과 `buildApp`을 포트 0에 띄운다.
- 서버는 `127.0.0.1`에서만 듣는다(그대로). 새 의존성 없음.

**옛 문서 지키기**
- 글 상자가 없는 문서의 모습은 1px도 바뀌지 않는다. `tests/core/baseline/`와 `tests/render/baseline/`의 스냅숏 파일은 고치지 않는다. 그 시험이 깨지면 코드가 틀린 것이다.
- 문서 판: 어느 사진 묶음에든 글 상자가 있으면 4, 그 밖에는 지금 규칙(3·2·1) 그대로. 폭은 판을 바꾸지 않는다. `KNOWN_VERSION`은 4.

**고치기**
- 화면과 Claude는 같은 core `applyCommand`를 지난다. 문서를 직접 쓰는 길을 만들지 않는다.
- 새 명령 하나 = 작업 기록 한 단계(되돌리기 한 번).
- 글 상자는 사진을 밀지 않고 사진도 글 상자를 밀지 않는다. 사진 자리 계산(`repairBoxes`, `pushDown`, `tidyBoxes`, 배치 바꾸기)은 글 상자를 보지 않는다.

**문구** (상수로 두고 시험이 그 상수와 비교한다. 글자 그대로)

| 상수 (파일) | 문장 |
|---|---|
| `NOTE_ONLY_PHOTOS` (notes.ts) | 글 상자는 사진 묶음에만 넣을 수 있습니다 |
| `NOTE_EMPTY` (notes.ts) | 글 상자에 넣을 글을 쓰세요 |
| `NOTE_TOO_LONG` (notes.ts) | 글 상자의 글은 1000자까지입니다 |
| `NO_NOTE` (notes.ts) | 글 상자를 찾을 수 없습니다 |
| `WIDTH_BAD` (width.ts) | 폭은 600~2000px 사이의 정수로 정하세요 |
| `WIDTH_SAME` (width.ts) | 이미 그 폭입니다 |
| 너무 긴 묶음 (commands.ts에 이미 있음) | 묶음이 너무 길어집니다. 사진을 다른 묶음으로 나누세요 |
| 기록 이름 (labels.ts) | `addNote` 글 상자 넣음 · `updateNote` 글 상자 고침 · `removeNote` 글 상자 지움 · `setWidth` 폭을 {width}px로 바꿈 |
| 화면 단추·띠 이름 | 글 상자 · 글 상자 도구 · 글 고치기 · 글자 크기 · 글자 색 · 정렬 · 왼쪽 · 가운데 · 글 상자 지우기 · 폭 {1,200}px · 이야기 폭 |

**값**

| 이름 | 값 |
|---|---|
| `NOTE_TEXT_MAX` | 1000 (코드 포인트) |
| `NOTE_SIZE` | `{ min: 20, max: 80, initial: 30 }` |
| `NOTE_SIZE_STEPS` (web/fields.ts) | 작게 24 · 보통 30 · 크게 40 |
| `NOTE_COLORS` | 검정 `#111111` · 흰색 `#FFFFFF` · 주황 `#F2792B` (이 차례, 처음 값 검정) |
| `NOTE_DEFAULTS` | `{ size: 30, color: '#111111', align: 'left' }` |
| `NOTE_LINE` | 1.6, 한 줄 높이 `lineHeight(size) = Math.ceil(size * 1.6)` |
| `NOTE_MIN_W` | 120 |
| `NOTE_GAP` | 24 (빈 곳 안쪽 여백, 사진 아래에 붙일 때의 위 틈) |
| `NOTE_SPOT_MIN` | `{ w: 240, h: 120 }` |
| 사진 아래에 붙일 때 | `x = 40`, `w = 폭 − 80` |
| `noteNeed` 글자 폭 | 한글·한자·전각·그림 문자 1.0em, 띄어쓰기 0.35em, 나머지 0.6em |
| `WIDTH_RANGE` | `{ min: 600, max: 2000 }` |
| `WIDTH_CHOICES` | `[800, 1000, 1200, 1600]` |
| 흰 글씨 그림자 | `src/render/StoryView.tsx`의 `DARK_SHADOW`(글자 딱지의 흰 글씨와 같은 값). 다른 색은 그림자 없음 |

**화면 일**
- frontend-design 지침을 따른다. 지금 화면의 말투, 색 토큰(`src/web/tokens.css`), 띠·판 모양(`Toolbar.tsx`, `LayoutPanel.tsx`)을 따른다.

## Review Focus

시험이 따로 겨냥하지 않으면 쓰는 사람에게 먼저 터질 것들. 각 줄의 시험은 맡은 작업에 넣었다.

1. 띄어쓰기 없는 긴 한글(또는 긴 주소)을 좁은 글 상자에 쓴다 → 글이 상자 폭에서 끊겨 줄이 바뀌고 잘리지 않는다, `h`가 그만큼 크다. (Task 1 `noteNeed`, Task 4 브라우저 시험)
2. 배치를 고른 묶음에 글 상자를 넣은 뒤 배치를 바꾸거나 사진 순서를 바꾼다 → 글 상자는 그 자리 그대로다. (Task 2)
3. 글 상자를 넣었다가 되돌리기·지우기 → 문서 판이 원래 판으로 돌아가고 `notes`가 남지 않는다. (Task 2)
4. 글 상자가 골라진 채로 되돌리기가 그 글 상자를 없앤다 → 화면이 깨지지 않고 고르기가 풀린다. (Task 6)
5. 폭을 줄였다가 되돌린다(또는 1200→800→1200) → 맞닿은 사진이 겹치거나 아래로 밀리지 않는다. (Task 3)

---

### Task 1: 글 상자 자료 모양, 판 4, 어림과 다듬기

**Files:**
- Create: `src/core/notes.ts`
- Modify: `src/core/types.ts`, `src/core/store.ts`, `src/core/commands.ts`(`storyFault`만)
- Test: `tests/core/notes.test.ts`(새), `tests/core/types.test.ts`, `tests/core/store.test.ts`, `tests/core/commands.test.ts`(`storyFault` 부분)

**Interfaces:**
- Produces (types.ts):
  ```ts
  export type NoteAlign = 'left' | 'center';
  export type Note = { id: string; text: string; box: Box; size: number; color: string; align: NoteAlign };
  export type PhotosBlock = { id; type: 'photos'; items; layout; title?; notes?: Note[] };   // notes만 더한다
  export type Story = { version: 1 | 2 | 3 | 4; ... };
  export function docVersion(story: Story): 1 | 2 | 3 | 4;   // 글 상자가 하나라도 있으면 4(맨 먼저 본다)
  ```
  `StorySchema`의 사진 묶음에 `notes: z.array(NoteSchema).optional()`, `version`에 `z.literal(4)`.
- Produces (notes.ts): 위 Global Constraints의 상수 전부와
  ```ts
  export const lineHeight = (size: number): number => Math.ceil(size * NOTE_LINE);
  export function noteNeed(text: string, size: number, w: number): number;
  export function noteTextProblem(text: string): string | null;   // 공백뿐이면 NOTE_EMPTY, 1000자 넘으면 NOTE_TOO_LONG, 아니면 null
  export function fitNote(note: Omit<Note, 'id'>, width: number): Omit<Note, 'id'>;
  export function notesBottom(block: PhotosBlock): number;         // 글 상자들의 y + h 가운데 가장 큰 값, 없으면 0
  ```
  - `noteNeed`: `\r\n`을 `\n`으로 바꾸고 `\n`으로 나눈 줄마다 글 폭(em)을 더한다. 그 줄의 줄 수는 `Math.max(1, Math.ceil(em * size / w))`. 결과는 `줄 수 합 × lineHeight(size)`.
  - `fitNote`(설계 7장 "받기 전에 다듬는 것"): `size`는 반올림해 `NOTE_SIZE` 범위로. `w = clamp(round(w), NOTE_MIN_W, width)`, `x = clamp(round(x), 0, width − w)`, `y = max(0, round(y))`, `h = max(round(h), lineHeight(size), noteNeed(text, size, w))`. text·color·align은 그대로.
- Produces (store.ts): `KNOWN_VERSION = 4`.
- Produces (`storyFault`): 글 상자도 본다: id 겹침(블록·사진·글자와 따로 센다), `noteTextProblem`, `size` 범위, 정수가 아닌 box, `w < NOTE_MIN_W`, `x < 0`, `x + w > 폭`, `y < 0`, `h < lineHeight(size)`, `align`가 두 값 밖, 빈 `notes` 배열. 문장은 지금 `storyFault`의 짧은 이름 형식을 따른다(예: `'글 상자'`).

- [ ] **Step 1: 실패하는 시험 쓰기** (`tests/core/notes.test.ts`)

```ts
test('noteNeed: 한 줄, 띄어쓰기 없는 긴 한글, 섞인 글, 빈 줄', () => {
  expect(noteNeed('가나다', 30, 300)).toBe(48);
  expect(noteNeed('가'.repeat(40), 30, 300)).toBe(192);        // 40em×30 = 1200px → 4줄
  expect(noteNeed('a b', 30, 300)).toBe(48);                     // 0.6 + 0.35 + 0.6 em
  expect(noteNeed('첫 줄\n\n셋째', 30, 300)).toBe(144);          // 빈 줄도 한 줄
  expect(noteNeed('첫 줄\r\n둘째', 30, 300)).toBe(96);
});
test('fitNote: 크기·폭·자리를 다듬고 h는 글을 다 담는다', () => {
  const n = fitNote({ text: '가'.repeat(40), box: B(1150.4, -5, 50, 10), size: 99, color: '#111111', align: 'left' }, 1200);
  expect(n.size).toBe(80);
  expect(n.box).toEqual({ x: 1080, y: 0, w: 120, h: noteNeed('가'.repeat(40), 80, 120) });
});
test('noteTextProblem', () => {
  expect(noteTextProblem('  \n ')).toBe(NOTE_EMPTY);
  expect(noteTextProblem('가'.repeat(1000))).toBeNull();
  expect(noteTextProblem('가'.repeat(1001))).toBe(NOTE_TOO_LONG);
});
```
`tests/core/types.test.ts`: 글 상자가 있는 묶음 하나면 `docVersion` 4(빈 자리·5장 묶음이 함께 있어도 4), 글 상자를 뺀 같은 문서는 원래 판. 글 상자가 있는 이야기가 `StorySchema.parse`를 지난다.
`tests/core/store.test.ts`: 판 4 문서를 저장하고 다시 읽는다. 판 5 문서는 지금처럼 `StoryVersionError`.
`tests/core/commands.test.ts`(`storyFault`): 위 각 문제마다 `null`이 아님, 바른 글 상자는 `null`.

- [ ] **Step 2: 시험이 실패하는지 본다** — `npx vitest run tests/core/notes.test.ts tests/core/types.test.ts tests/core/store.test.ts tests/core/commands.test.ts` → notes.ts가 없어 실패.
- [ ] **Step 3: 위 Interfaces대로 만든다.**
- [ ] **Step 4: 통과를 본다** — 같은 명령, 그리고 `npm run typecheck` 깨끗.
- [ ] **Step 5: 커밋** — `feat(core): note data, version 4, height estimate and fitting`

### Task 2: 글 상자 명령, 새 자리, ✍ 알림

**Files:**
- Modify: `src/core/commands.ts`, `src/core/notes.ts`, `src/core/labels.ts`, `src/core/placeholders.ts`
- Test: `tests/core/commands.test.ts`, `tests/core/notes.test.ts`, `tests/core/labels.test.ts`, `tests/core/placeholders.test.ts`, `tests/core/templates.test.ts`

**Interfaces:**
- Consumes: Task 1의 `Note`, `fitNote`, `noteTextProblem`, `notesBottom`, 상수.
- Produces (commands.ts, `Command`와 `CommandSchema`에):
  ```ts
  | { type: 'addNote'; blockId: string; note: Omit<Note, 'id'> }
  | { type: 'updateNote'; blockId: string; noteId: string; patch: Partial<Omit<Note, 'id'>> }
  | { type: 'removeNote'; blockId: string; noteId: string }
  ```
  - 사진 묶음이 아니면 `NOTE_ONLY_PHOTOS`. 없는 블록은 지금 문장, 없는 글 상자는 `NO_NOTE`.
  - `addNote`: `noteTextProblem`이 있으면 그 문장. `fitNote(note, s.width)`에 새 id를 붙여 `notes` 끝에.
  - `updateNote`: 옛 글 상자에 patch를 덮고(box는 통째로) 같은 검사와 `fitNote`. 글·크기·폭이 바뀌어도 h가 다시 맞춰진다.
  - 두 명령 모두 다듬은 `y + h`가 `heightLimit(max(notesBottom(묶음), 직접 놓은 묶음이면 bundleBottom(칸들)))`을 넘으면 너무 긴 묶음 문장.
  - `removeNote`: 빼고, 남은 것이 없으면 `notes` 속성을 지운다.
  - `touchedBundles`는 세 명령에 `[cmd.blockId]`. `duplicateBlock`은 글 상자도 새 id로 복사한다.
- Produces (notes.ts):
  ```ts
  /** aspects: items 차례의 돌리기 전 비율(bundleGeometry와 같다). 사진 칸 높이와 글 상자 아래 끝 가운데 큰 쪽 */
  export function bundleHeight(block: PhotosBlock, aspects: number[], width: number): number;
  /** 설계 7장 "새 글 상자의 자리" */
  export function noteSpot(block: PhotosBlock, aspects: number[], width: number, size?: number): Box;  // size 기본 NOTE_DEFAULTS.size
  ```
  `noteSpot`: 막힌 곳 = `bundleGeometry(block, aspects, width).rects`와 글 상자 box들. 테두리 높이 `H = bundleHeight(...)`. 후보의 x는 0·`width`·막힌 칸들의 x와 x+w(0~width로 자름), y는 0·`H`·막힌 칸들의 y와 y+h(0~H로 자름). 두 x와 두 y로 만든 모든 사각형 가운데 폭 ≥ 240, 높이 ≥ 120이고 어느 막힌 칸과도 `hits`하지 않는 것 중 넓이가 가장 큰 것(같으면 y가 작은 것, 그다음 x가 작은 것). 찾으면 `{ x: x1 + 24, y: y1 + 24, w: (x2 − x1) − 48, h: max(lineHeight(size), (y2 − y1) − 48) }`. 못 찾으면 `{ x: 40, y: H + 24, w: width − 80, h: lineHeight(size) }`.
- Produces (labels.ts): 기록 이름 세 줄(Global Constraints).
- Produces (placeholders.ts): 글 상자의 글에 ✍가 있으면 자리 이름 `` `${i}번째 블록 글 상자` ``(사진 줄들 다음).

- [ ] **Step 1: 실패하는 시험 쓰기**

`tests/core/notes.test.ts`의 `noteSpot`:
```ts
// 첨부한 모양: 위 사진은 폭 전체, 아래 사진은 왼쪽 2/3
const shot = freeBundle('p', { a: B(0, 0, 1200, 900), b: B(0, 900, 800, 1067) });
expect(noteSpot(shot, [4 / 3, 0.75], 1200)).toEqual({ x: 824, y: 924, w: 352, h: 1019 });
// 빈 곳 없음(격자 4장, 칸 높이 400) → 사진 아래
expect(noteSpot(layoutBundle('grid', 4), [1.5, 1.5, 1.5, 1.5], 1200)).toEqual({ x: 40, y: 824, w: 1120, h: 48 });
// 오른쪽 빈 곳이 폭 200뿐 → 너무 작아 건너뛰고 사진 아래
expect(noteSpot(freeBundle('p', { a: B(0, 0, 1000, 600) }), [1], 1200)).toEqual({ x: 40, y: 624, w: 1120, h: 48 });
// 이미 있는 글 상자도 막힌 곳: 위의 shot에 오른쪽 아래를 채운 글 상자가 있으면 그 아래로
```
(마지막 줄은 shot에 `notes: [{ ..., box: B(800, 900, 400, 1067) }]`를 더해 결과가 `{ x: 40, y: 1991, w: 1120, h: 48 }`임을 본다.)

`tests/core/commands.test.ts`(`describe('글 상자')`):
- `addNote`가 `fitNote`한 글 상자를 새 id로 더하고 판이 4가 된다. `removeNote`로 빼면 `notes` 속성이 없고 판이 원래대로(Review Focus 3).
- 글 블록에 `addNote` → `NOTE_ONLY_PHOTOS`. 빈 글·1001자 → 각 문장. 없는 noteId → `NO_NOTE`.
- `updateNote`의 `{ size: 60 }`이 `h`를 `noteNeed(글, 60, w)` 이상으로 키운다. `{ text: '' }` → `NOTE_EMPTY`.
- `y: 19990, h: 48` → 너무 긴 묶음 문장.
- 배치 묶음(`layoutBundle('grid', 4)`)에 글 상자를 넣고 `setLayout`·`reorderPhoto`·`swapPhotos`를 해도 글 상자의 box가 그대로(Review Focus 2). 직접 놓은 묶음의 `tidyBlock`·`setItemBox`도 그대로이고, 사진 칸도 글 상자 때문에 밀리지 않는다.
- `duplicateBlock`의 글 상자 id가 새것이고 내용은 같다. 마지막 사진을 `removePhoto`하면 묶음과 글 상자가 함께 없어진다. 사진 하나를 `movePhoto`로 다른 묶음에 옮겨도 글 상자는 원래 묶음에 남는다.
- 세 명령 모두 `CommandSchema.parse`를 지난다.

`tests/core/labels.test.ts`: 세 기록 이름. `tests/core/placeholders.test.ts`: `'✍ 맛 평'` 글 상자 → `{ where: '1번째 블록 글 상자' }`. `tests/core/templates.test.ts`: 글 상자가 있는 묶음을 틀로 저장하면 빈 사진 자리이고 `notes`가 없다(지금 동작을 못 박는다).

- [ ] **Step 2: 실패를 본다** — `npx vitest run tests/core/notes.test.ts tests/core/commands.test.ts tests/core/labels.test.ts tests/core/placeholders.test.ts tests/core/templates.test.ts`
- [ ] **Step 3: 만든다.**
- [ ] **Step 4: 통과를 본다** — 같은 명령, `npm run typecheck`, 그리고 `npx vitest run tests/core` 전체(기준 그림 시험 포함).
- [ ] **Step 5: 커밋** — `feat(core): addNote/updateNote/removeNote, note spot, placeholders`

### Task 3: 폭 바꾸기 명령

**Files:**
- Create: `src/core/width.ts`
- Modify: `src/core/commands.ts`, `src/core/labels.ts`
- Test: `tests/core/width.test.ts`(새), `tests/core/commands.test.ts`, `tests/core/labels.test.ts`

**Interfaces:**
- Consumes: Task 1의 `fitNote`.
- Produces (width.ts): `WIDTH_RANGE`, `WIDTH_CHOICES`, `WIDTH_BAD`, `WIDTH_SAME`, 그리고
  ```ts
  /** 칸의 변을 k배 해서 반올림한다(설계 A2): x1 = round(x·k), x2 = round((x+w)·k), w = x2 − x1. y·h도 같다 */
  export function scaleEdges(box: Box, k: number): Box;
  ```
- Produces (commands.ts): `| { type: 'setWidth'; width: number }`.
  - 정수가 아니거나 `WIDTH_RANGE` 밖이면 `WIDTH_BAD`, 지금 폭과 같으면 `WIDTH_SAME`.
  - `k = 새 폭 / 옛 폭`. 직접 놓은 묶음의 칸은 `scaleEdges` 뒤에 새 폭으로 `normalizeBundle`. 글 상자는 box를 `scaleEdges`한 뒤 `fitNote(…, 새 폭)`. 배치 묶음·다른 블록은 그대로. `s.width = 새 폭`.
  - 문서 판은 다시 계산할 뿐 폭 때문에 바뀌지 않는다.
- Produces (labels.ts): `setWidth: (cmd) => \`폭을 ${cmd.width}px로 바꿈\``.

- [ ] **Step 1: 실패하는 시험 쓰기**

```ts
// tests/core/width.test.ts
expect(scaleEdges(B(0, 0, 600, 400), 2 / 3)).toEqual(B(0, 0, 400, 267));
expect(scaleEdges(B(600, 0, 600, 400), 2 / 3)).toEqual(B(400, 0, 400, 267));

// tests/core/commands.test.ts — 맞닿은 두 칸이 1200→800→1200에도 맞닿아 있다(Review Focus 5)
let s = storyOf(freeBundle('p', { a: B(0, 0, 600, 400), b: B(600, 0, 600, 400) }));
s = applyCommand(s, { type: 'setWidth', width: 800 }, ids());
expect(boxesOf(s, 'p')).toEqual({ a: B(0, 0, 400, 267), b: B(400, 0, 400, 267) });
s = applyCommand(s, { type: 'setWidth', width: 1200 }, ids());
const { a, b } = boxesOf(s, 'p');
expect(b!.x).toBe(a!.x + a!.w);
expect(b!.y).toBe(0);
expect(s.width).toBe(1200);
```
- 글 상자 `B(824, 924, 352, 1019)`, 글 `'맛있다'`, 1200→600: box `{ x: 412, y: 462, w: 176, h: 510 }`.
- 폭이 줄어 글 상자 w가 120보다 작아지면 120으로 넓어지고 폭 안에 있다.
- 거절: 599, 2001, 800.5 → `WIDTH_BAD`. 1200(지금 폭) → `WIDTH_SAME`.
- 그대로인 것: 배치 묶음에는 box가 생기지 않는다. 사진 위 글자 딱지의 x·y·size, 제목 size, 글 상자 size가 그대로다.
- 기록 이름 "폭을 800px로 바꿈". 판 1 문서는 폭을 바꿔도 판 1. `CommandSchema.parse` 통과.

- [ ] **Step 2: 실패를 본다** — `npx vitest run tests/core/width.test.ts tests/core/commands.test.ts tests/core/labels.test.ts`
- [ ] **Step 3: 만든다.**
- [ ] **Step 4: 통과를 본다** — 같은 명령, `npm run typecheck`.
- [ ] **Step 5: 커밋** — `feat(core): setWidth scales hand-placed photos and notes`

### Task 4: 글 상자 그리기

**Files:**
- Modify: `src/render/StoryView.tsx`, `src/render/story.css`
- Test: `tests/render/storyview.test.tsx`, `tests/render/browser.test.ts`

**Interfaces:**
- Consumes: Task 1의 `Note`, `NOTE_LINE`.
- Produces: 글 상자가 있는 묶음의 그림(설계 6장).
  - `.photos`에 클래스 `has-notes`를 더하고 style은 `{ width }`만(높이를 주지 않는다). 첫 자식은 받침 `<div class="photos-base" style="height: {사진 칸 높이}px">`. 그다음 사진 figure들(지금과 같은 차례), 그다음 글 상자들(`notes` 차례), 마지막에 묶음 제목.
  - 글 상자: `<div class="note" data-note-id={id} style="margin-left: x; margin-top: y; width: w; min-height: h; font-size: size; color; text-align: align">{text}</div>`. 흰색(`#FFFFFF`, 대소문자 무시)이면 `text-shadow: DARK_SHADOW`.
  - CSS: `.story .photos.has-notes { display: grid; }`, 받침과 글 상자는 `grid-area: 1 / 1; align-self: start; justify-self: start;`, `.story .note { position: relative; z-index: 1; margin: 0; line-height: 1.6; white-space: pre-wrap; word-break: keep-all; overflow-wrap: anywhere; }`, `.story .photos.has-notes > .title { z-index: 2; }`.
  - 글 상자가 없는 묶음은 지금과 같은 요소·스타일이다.
  - 화면의 사진 끌어 나가기는 `.photos`의 `style.minHeight`를 직접 바꿨다 되돌린다(`StoryPane.tsx`). 사진 칸 높이는 받침에 있으므로 이것과 부딪히지 않는다.

- [ ] **Step 1: 실패하는 시험 쓰기**
  - `tests/render/storyview.test.tsx`: 글 상자 둘이 있는 묶음 → `.photos.has-notes`, 받침 높이, `.note[data-note-id]` 두 개가 figure들 뒤·제목 앞, 각 style 값, 흰 글씨만 그림자. 글 상자가 없는 묶음 → `has-notes`도 받침도 없고 `.photos`의 style height가 지금과 같다.
  - `tests/render/browser.test.ts`(실제 Chrome): 사진 칸 높이 400인 묶음의 `y: 300, w: 300, h: 48` 글 상자에 띄어쓰기 없는 한글 60자(크기 30) → 그 글 상자의 `offsetHeight` ≥ 240, `.photos`의 높이 ≥ 300 + 그 offsetHeight, 글 상자의 `scrollWidth`가 `clientWidth`보다 크지 않다(Review Focus 1). `noteNeed`가 그 offsetHeight 이상이다(어림이 실제보다 작지 않다).
- [ ] **Step 2: 실패를 본다** — `npx vitest run tests/render/storyview.test.tsx tests/render/browser.test.ts`
- [ ] **Step 3: 만든다.**
- [ ] **Step 4: 통과를 본다** — 같은 명령, 그리고 `npx vitest run tests/render tests/core/baseline.test.ts`(기준 그림 그대로), `npm run typecheck`.
- [ ] **Step 5: 커밋** — `feat(render): draw notes; bundles grow with long notes`

### Task 5: Claude(MCP) — batch, read_story, 안내

**Files:**
- Modify: `src/core/batch.ts`, `src/mcp/storyTools.ts`, `src/mcp/guide.ts`
- Test: `tests/core/batch.test.ts`, `tests/mcp/storytools.test.ts`

**Interfaces:**
- Consumes: Task 2의 명령과 `noteSpot`, Task 3의 `setWidth`, Task 1의 `NOTE_DEFAULTS`.
- Produces (batch.ts, `BatchCommandSchema`와 변환):
  - `addNote`: `{ blockId: blockRef, note: { text: string, box?: Box, size?: number, color?: string, align?: 'left' | 'center' } }`. 빠진 값은 `NOTE_DEFAULTS`. `box`가 없으면 그 묶음의 지금 문서로 `noteSpot(묶음, 비율들, current.width, size)`(비율은 `aspectsOf`와 같은 방법, items 차례 배열). 사진 묶음이 아니면 core가 `NOTE_ONLY_PHOTOS`로 거절하도록 그대로 넘긴다(box는 `{0,0,NOTE_MIN_W,0}`로 채워 넘긴다).
  - `updateNote`: `{ blockId, noteId, patch }`(patch는 Note의 부분, 모두 선택). `removeNote`: `{ blockId, noteId }`. `setWidth`: `{ width: number }`. 블록 자리에는 "#n"을 쓸 수 있다.
- Produces (storyTools.ts):
  - 첫 줄 `` `판(rev) ${rev} / 폭 ${width}px / 제목: ${title}` ``.
  - 사진 묶음의 사진 줄들 다음에 글 상자마다 `` `  글 상자 ${id}: ${quote(text)}` ``.
- Produces (guide.ts): 두 줄을 더한다. "사진 옆 빈 곳의 설명은 글 상자로 둔다(addNote, box를 빼면 빈 곳을 찾아 놓는다). 묶음 위·아래의 긴 글은 글 블록(insertText)." / "폭은 바꾸지 않는다. 사용자가 원할 때만 setWidth(600~2000)."

- [ ] **Step 1: 실패하는 시험 쓰기**
  - `tests/core/batch.test.ts`: box 없는 `addNote`가 첨부한 모양의 묶음에서 `{ x: 824, y: 924, w: 352, h: 1019 }`와 기본값으로 들어간다. `"#0"`으로 같은 batch에서 만든 묶음에 넣기. `updateNote`·`removeNote`·`setWidth`가 core와 같은 결과와 같은 거절 문장.
  - `tests/mcp/storytools.test.ts`: read_story 첫 줄에 `폭 1200px`, 글 상자 줄이 사진 줄 다음. 지금 첫 줄을 기대하는 시험은 새 형식으로 고친다.
- [ ] **Step 2: 실패를 본다** — `npx vitest run tests/core/batch.test.ts tests/mcp/storytools.test.ts`
- [ ] **Step 3: 만든다.**
- [ ] **Step 4: 통과를 본다** — 같은 명령, `npx vitest run tests/mcp`, `npm run typecheck`.
- [ ] **Step 5: 커밋** — `feat(mcp): notes and width in batch, read_story and guide`

### Task 6: 화면 — 글 상자 넣기, 고르기, 띠, 고치기, 지우기

**Files:**
- Modify: `src/web/StoryPane.tsx`, `src/web/Toolbar.tsx`, `src/web/DropSlot.tsx`(`TextEntry`), `src/web/TitlePanel.tsx`(`SizePicker`), `src/web/fields.ts`, `src/web/Icon.tsx`(아이콘 하나), `src/web/app.css`
- Test: `tests/web/notes.test.tsx`(새), `tests/web/toolbar.test.tsx`

**Interfaces:**
- Consumes: Task 2의 명령·`noteSpot`, Task 1의 상수, Task 4의 `.note[data-note-id]` 그림.
- Produces:
  - `Selection = { blockId; itemId?; labelId?; noteId?: string } | null`. `findSelection`은 `noteId`가 있으면 그 묶음의 그 글 상자를 찾고(없으면 null), `Found`에 `note?: Note`.
  - `measure()`가 `geo.notes[noteId]: Box`도 잰다: `.photos` 자리(`photosOffset`) + 글 상자 style의 `margin-left`·`margin-top`·`width`(px 글자를 숫자로), `h = max(style의 min-height, offsetHeight)`. (jsdom의 `fakeLayout`에서도 같은 값이 나온다.)
  - `TextEntry`에 선택 prop `look?: { size: number; align: NoteAlign; color: string }`: 있으면 글자 크기 `size × scale`, 줄 높이 1.6, 정렬, 색, 안쪽 여백 0. `onCommit(text, contentHeight)`: 둘째 값은 입력 칸의 `scrollHeight ÷ scale`(이야기 px).
  - `SizePicker`에 선택 prop `steps`(기본 `SIZE_STEPS`). `fields.ts`에 `NOTE_SIZE_STEPS`.
  - `Entry`에 `{ kind: 'note'; blockId: string; noteId?: string; box: Box }`.
- 동작(설계 8장):
  - "사진 묶음 도구" 띠의 "글 상자" 단추 → `noteSpot(묶음, 비율들, story.width)` 자리에 `look = NOTE_DEFAULTS`인 입력 칸. 넣으면 `addNote` 하나(`note.box.h = max(spot.h, ceil(contentHeight))`, 나머지 `NOTE_DEFAULTS`), 그 뒤 새 글 상자를 고른다(명령의 답에서 새 id를 찾는다: 넣기 전 id들과 비교). 공백뿐이면 명령 없음. Esc는 명령 없음.
  - 글 상자를 누르면 `{ blockId, noteId }`를 고른다(`onPaperClick`이 figure보다 먼저 `.note[data-note-id]`를 본다). 두 번 누르면 고치기 입력 칸(그 글 상자의 box·look, 처음 글).
  - 고치기를 넣으면 `updateNote({ text, box: { ...box, h: max(box.h, ceil(contentHeight)) } })` 하나. 글이 같으면 명령 없음. 공백뿐이면 `removeNote`.
  - "글 상자 도구" 띠: "글 고치기", `SizePicker`(label "글자 크기", `NOTE_SIZE`, `NOTE_SIZE_STEPS`), `Swatches`(label "글자 색", `NOTE_COLORS`), 정렬 묶음(aria-label "정렬", 단추 "왼쪽"·"가운데", aria-pressed), "글 상자 지우기". 하나마다 명령 하나.
  - Delete는 고른 글 상자만 `removeNote`(묶음을 지우지 않는다). Esc는 고르기를 푼다. 되돌리기로 고른 글 상자가 없어지면 고르기가 풀린다(Review Focus 4).
  - 고른 글 상자에는 사진과 같은 고르기 테두리를 그린다(손잡이는 Task 7).

- [ ] **Step 1: 실패하는 시험 쓰기** (`tests/web/notes.test.tsx`, `renderPane`·`fakeLayout`·`ctxOf` 도우미)
  - 첨부한 모양의 묶음을 고르고 "글 상자"를 누르면 입력 칸이 `noteSpot` 자리(× 배율)에 열린다. `'맛있다'` + Ctrl+Enter → 보낸 명령이 `addNote` 하나이고 box가 `{ x: 824, y: 924, w: 352 }`, size 30, 색 `#111111`, 왼쪽.
  - 공백만 넣거나 Esc → 명령 없음.
  - 글 상자를 누르면 띠 이름이 `['글 상자 도구']`. 크기 "크게" → `updateNote({ size: 40 })`. 색 "흰색", 정렬 "가운데"도 각각 하나.
  - 두 번 눌러 고치고 넣으면 `updateNote` 하나(text). 다 지우고 넣으면 `removeNote`.
  - Delete → `removeNote`(removeBlock이 아니다). "글 상자 지우기" 단추도 같다.
  - 고른 글 상자가 없는 문서로 바뀌면(되돌리기와 같은 상황) 띠가 사라지고 오류가 없다.
  - `tests/web/toolbar.test.tsx`: "사진 묶음 도구"에 "글 상자" 단추가 있다. 글 상자를 고르면 "글 상자 도구"의 단추들.
- [ ] **Step 2: 실패를 본다** — `npx vitest run tests/web/notes.test.tsx tests/web/toolbar.test.tsx`
- [ ] **Step 3: 만든다.**
- [ ] **Step 4: 통과를 본다** — 같은 명령, `npx vitest run tests/web`, `npm run typecheck`.
- [ ] **Step 5: 커밋** — `feat(web): add, select, edit and delete notes`

### Task 7: 화면 — 글 상자 끌기, 손잡이, 키, 늘어난 묶음 안의 사진 끌기

**Files:**
- Create: `src/web/noteDrag.ts`
- Modify: `src/web/StoryPane.tsx`
- Test: `tests/web/notedrag.test.tsx`(새), `tests/web/photodrag.test.tsx`

**Interfaces:**
- Consumes: Task 6의 고르기·`geo.notes`, `PhotoHandles`, `place.ts`의 `snapMove`·`snapResize`·`guidesOn`·`Handle`, Task 2의 `notesBottom`, `heightLimit`.
- Produces (noteDrag.ts, 순수 함수):
  ```ts
  /** 옮기기: x는 0~width−w, y는 0 이상이고 y+h ≤ maxBottom. 막는 칸 없이 맞춤선만(others는 사진 칸과 다른 글 상자) */
  export function noteMoved(start: Box, dx: number, dy: number, others: Box[], width: number, maxBottom: number, tol: number): { box: Box; guides: Guides };
  /** 손잡이로 크기 바꾸기: w ≥ NOTE_MIN_W, h ≥ minH(그 글 상자의 lineHeight), 폭 안, 반대쪽 변은 고정 */
  export function noteResized(start: Box, handle: Handle, dx: number, dy: number, others: Box[], width: number, minH: number, maxBottom: number, tol: number): { box: Box; guides: Guides };
  ```
  `tol`은 화면의 `SNAP_PX ÷ 배율`(사진 끌기와 같은 값). `maxBottom = heightLimit(그 묶음 높이)`.
- 동작(설계 8장):
  - 고른 글 상자에 `PhotoHandles`(8개). 글 상자 안을 누르고 `DRAG_PX` 넘게 끌면 옮기기, 손잡이를 끌면 크기 바꾸기. 끄는 동안 그 글 상자가 포인터를 따라 보이고 맞춤선이 뜬다. 놓으면 `updateNote({ box })` 하나. `DRAG_PX` 안에서 놓으면 고르기만.
  - 사진과 다른 글 상자 위를 지나가고 겹쳐 놓을 수 있다. 끄는 동안 사진은 움직이지 않는다.
  - 키(글 상자를 고른 때): 화살표는 옮기기(Shift면 `NUDGE_PX_BIG`), Ctrl+화살표는 오른쪽·아래 변. 누르고 있는 동안의 반복을 묶는 방식은 사진 키와 같다. `[` `]`, Alt+←/→, Alt+Shift+↑/↓는 아무 일도 없다. Alt+↑/↓는 지금처럼 묶음 블록을 옮긴다.
  - 사진 끌기: 지금 `bundleBottom(...)`으로 재는 묶음 아래 끝(끌기 한도 `dragMaxY`, 묶음 밖 판정 `LEAVE_PX`, `leaveBundle`)에 `notesBottom(묶음)`을 함께 본다(`Math.max`).

- [ ] **Step 1: 실패하는 시험 쓰기**
  - `noteMoved`·`noteResized` 단위 시험: 폭·위·아래 한도에서 멈춤, 최소 폭·높이, 맞춤선에 붙음(`tol` 안), 사진 칸 위로 지나감(막히지 않음).
  - `tests/web/notedrag.test.tsx`: 글 상자를 (100, 50) 끌고 놓으면 `updateNote` 하나와 옮긴 box. 4px 안이면 명령 없음. 오른쪽 아래 손잡이로 w·h가 늘어남. 화살표·Shift+화살표·Ctrl+→가 각각 1px·10px 옮기기와 w+1. Alt+←/→에 명령 없음.
  - `tests/web/photodrag.test.tsx`: 사진 아래에 글 상자가 붙어 길어진 직접 놓은 묶음에서 아래 사진을 60px 내려도 묶음 밖 판정이 되지 않고 `setItemBox`가 간다.
- [ ] **Step 2: 실패를 본다** — `npx vitest run tests/web/notedrag.test.tsx tests/web/photodrag.test.tsx`
- [ ] **Step 3: 만든다.** 사진 끌기 코드를 다시 쓸 수 있는 곳은 다시 쓴다(설계 11장).
- [ ] **Step 4: 통과를 본다** — 같은 명령, `npx vitest run tests/web`, `npm run typecheck`.
- [ ] **Step 5: 커밋** — `feat(web): drag, resize and nudge notes`

### Task 8: 화면 — 폭 단추와 판, README

**Files:**
- Create: `src/web/WidthControl.tsx`
- Modify: `src/web/App.tsx`(또는 미니맵을 그리는 곳), `src/web/app.css`, `README.md`
- Test: `tests/web/widthcontrol.test.tsx`(새), `tests/web/minimap.test.tsx`(그대로 통과)

**Interfaces:**
- Consumes: Task 3의 `setWidth`, `WIDTH_RANGE`, `WIDTH_CHOICES`, `WIDTH_BAD`.
- Produces: `export function WidthControl(props: { width: number; onPick(width: number): void }): React.JSX.Element`.
  - 단추 글 `폭 {천 단위 쉼표}px`, aria-label "이야기 폭". 미니맵 아래 크기 표시 옆에 둔다(크기 표시와 나눠 저장 표시는 그대로).
  - 누르면 판(role "dialog", aria-label "이야기 폭"): `WIDTH_CHOICES` 단추(지금 폭은 aria-pressed true)와 숫자 칸(aria-label "폭(px)"). 단추를 누르거나 숫자 칸에서 Enter → 값이 범위 안의 정수이고 지금과 다르면 `onPick` 하고 닫는다. 범위 밖이면 판에 `WIDTH_BAD`를 보이고 닫지 않는다. 지금 폭이면 닫기만. Esc·바깥 누르기는 닫기.
  - 편집기는 `onPick`을 `setWidth` 명령 하나로 보낸다.
- README: 글 상자(넣기·옮기기·고치기)와 폭 바꾸기를 지금 README의 말투로 짧게 더한다.

- [ ] **Step 1: 실패하는 시험 쓰기** (`tests/web/widthcontrol.test.tsx`): 단추 글 "폭 1,200px". 판의 1200 단추가 눌린 모양. 800 → `onPick(800)` 한 번, 판 닫힘. 숫자 칸 `1500` + Enter → `onPick(1500)`. `599` + Enter → `WIDTH_BAD` 보임, `onPick` 없음. `1200` + Enter → `onPick` 없음, 닫힘. Esc → 닫힘. 편집기에 그렸을 때 800을 고르면 보낸 명령이 `{ type: 'setWidth', width: 800 }` 하나.
- [ ] **Step 2: 실패를 본다** — `npx vitest run tests/web/widthcontrol.test.tsx`
- [ ] **Step 3: 만든다.**
- [ ] **Step 4: 통과를 본다** — `npx vitest run --maxWorkers=4` 전체, `npm run typecheck`.
- [ ] **Step 5: 커밋** — `feat(web): story width control; README`

---

## 끝난 뒤 (컨트롤러)

- 가지 전체 검토 뒤, 임시 서버와 만든 그림으로 화면을 확인한다: 첨부한 모양(위 사진 폭 전체, 아래 사진 왼쪽 2/3)을 만들어 "글 상자" → 여러 줄 → 옮기기·크기 → 저장 창 미리보기, 그리고 폭 800·1600으로 바꿨다 되돌리기. 끌기는 Playwright의 click·hover 대신 `.stage`만 굴리고 좌표를 누른다(`.paper-clip`이 굴러가 손잡이가 어긋나 보이는 것을 피한다).
