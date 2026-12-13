# 4단계: 틀과 사진 묶음 배치 14종 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 사진 묶음 배치를 14종으로 늘리고(동그라미 얼굴·흰 테두리 꾸밈 포함), 틀(기본 "골프 라운드"와 사용자 틀)로 이야기를 시작해 빈 자리를 채우고, 만든 이야기를 틀로 저장하게 한다. 화면과 Claude(MCP)가 같은 명령을 쓴다.

**Architecture:**
- core: 배치 계산은 `src/core/shapes.ts`(14종 모양 함수)와 `src/core/layout.ts`(종류 표, 고르기, 나누어 부르기)로 나눈다. 꾸밈은 `src/core/looks.ts`가 묶음의 `layout`에서 계산한다(저장하는 값이 없다).
- 흰 테두리 사진은 "떠 있는 칸"이다. `src/core/place.ts`의 칸 다듬기 함수들이 떠 있는 칸 표(`floating: boolean[]`)를 받는다.
- 빈 자리는 새 블록 종류 `blank`다. 틀은 `src/core/templates.ts`(순수 함수)와 `src/core/templateStore.ts`(`~/.club-post-maker/templates/` 파일)로 나눈다.
- 새 core 명령 `applyTemplate`(틀 블록을 실어 보냄), `fillBlank`. MCP는 틀 id를 보내고 서버가 틀 블록으로 채운다.
- 화면: 빈 이야기의 "틀로 시작하기", 빈 자리 채우기, 틀로 저장 창, 설정의 틀 관리.

**Tech Stack:**
- Node 24 + TypeScript ESM, zod 4, Fastify 5, React 19, Vite 8, sharp, playwright-core
- 시험: Vitest. core는 node, web은 파일 머리의 `// @vitest-environment jsdom`. 새 의존성은 없다.

**Spec:** `docs/superpowers/specs/2026-12-13-templates-and-layouts-design.md`. 아래에서 "설계 N절"은 이 문서다. 구현자는 자기 작업이 가리키는 절을 읽는다. 배치 숫자의 원본은 설계 5.3절이다.

**기준:** 이 가지(`feat/templates-layouts`)는 main cfe42dc + 설계 문서 커밋 cfc7992다. 그 상태에서 `npm run typecheck`가 깨끗하고 `npx vitest run --maxWorkers=4`는 75개 파일·1352개 테스트가 통과한다.

## Global Constraints

**쓰는 곳**
- 원본 사진·영상은 읽기만 한다.
- 이 계획에서 새로 쓰는 곳은 `path.join(userDir(), 'templates')` 아래 `<id>.json`뿐이다(`userDir()`은 `src/core/paths.ts`, `CLUB_POST_MAKER_HOME`이 있으면 그것). 쓰기 전에 `assertWritable`을 지난다.
- 시험은 사용자의 실제 폴더(`G:\`, 내려받기, 문서)와 실제 `~/.club-post-maker`를 읽거나 쓰지 않는다. `tests/helpers/setup.ts`가 시험 파일마다 임시 `CLUB_POST_MAKER_HOME`을 준다.
- 화면 확인은 `dist/web`을 다시 만들지 않고 4300 포트를 쓰지 않는다(Ruling R4): 임시 vite outDir과 `buildApp`을 포트 0에 띄운다.

**연결과 의존성**
- 서버는 `127.0.0.1`에서만 듣는다(지금 그대로). 새 의존성 없음. 글꼴·바이너리를 웹에서 내려받지 않는다.

**옛 문서 지키기**
- 4단계 전에 만든 문서의 모습은 1px도 바뀌지 않는다: 옛 6종(`auto`·`row`·`column`·`bigTop`·`grid`·`half`)의 계산과 자동 고르기(`pickLayout`)의 1~4장 규칙은 그대로다.
- `tests/core/baseline/`와 `tests/render/baseline/`의 스냅숏 파일은 고치지 않는다. 그 시험이 깨지면 코드가 틀린 것이다.

**고치기**
- 화면과 Claude는 같은 core `applyCommand`를 지난다. 문서를 직접 쓰는 길을 만들지 않는다.
- 새 명령 하나 = 작업 기록 한 단계(되돌리기 한 번).

**나눈 일** (설계 9절)
- 이 가지는 `src/web/fields.ts`, `src/web/Icon.tsx`, 도구 막대(`src/web/Toolbar.tsx`)의 배치 단추를 건드리지 않는다. UI 세션이 한다.
- 화면 일은 frontend-design 지침을 따른다: 지금 화면의 말투·색 토큰(`src/web/tokens.css`)·대화 상자 모양(`src/web/WorkFiles.tsx`의 `<dialog>`와 `useModal`)을 따른다.

**문구**
- 거절 문장과 화면 글은 한국어이고, 이 계획에 적힌 글자 그대로다. 적힌 문장은 상수로 두고 시험이 그 상수와 비교한다.

**값**

| 이름 | 값 |
|---|---|
| `MAX_PER_BLOCK` | 12 |
| 자동 묶기 `MAX_PER_GROUP`(`src/core/arrange.ts`) | 4 (그대로) |
| 문서 `KNOWN_VERSION` | 3 |
| 크기 기준 | 폭 1200의 px, 다른 폭이면 `Math.round(v * width / 1200)` |
| 이름 자리 높이 | 84 |
| 흰 테두리 | 14 |
| 빈 사진 자리 높이 / 빈 연속 컷 자리 높이 | 360 / 240 |
| 틀 이름 | 앞뒤 공백 뺀 1~40자 |
| 빈 자리 안내(`hint`) | 40자까지 |
| 틀 id | `/^[a-z0-9]{12}$/`, 기본 틀은 `golf-round` |

**명령 시험 묶음:** 작업마다 고친 시험 파일을 먼저 돌리고, 커밋 전에 `npm run typecheck`와 `npx vitest run --maxWorkers=4` 전체를 돌린다.

**커밋 꼬리:** `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`

## Review Focus

1. **4단계 전 문서.** 칸이 없는 1~4장 자동 묶음과 옛 6종 묶음은 저장 이미지가 바이트까지 같아야 한다. → 작업 1의 baseline 확인, 작업 3의 렌더 baseline 확인.
2. **직접 놓은 속 사진에서 바탕과 작은 사진 맞바꾸기.** 바탕 칸으로 간 사진이 바탕(흰 테두리 없음, 아래에 그림)이 되어야 한다. → 작업 2의 `swapPhotos` 시험.
3. **손으로 고치거나 깨진 틀 파일.** 목록은 그 파일만 빼고 나오고, 파일은 그대로 남아야 한다. → 작업 5의 시험.
4. **회원 이름의 공백·중복·빈 값.** 다듬어져서 자리가 겹치거나 빈 이름 자리가 생기지 않아야 한다. → 작업 4의 `applyTemplate` 시험.
5. **빈 자리가 있는 이야기 저장·미리보기.** 점선 칸이 이미지에 찍히지 않아야 한다. → 작업 6의 `shotBlocks` 시험.

---

### Task 1: 배치 14종의 모양과 표

**Files:**
- Create: `src/core/shapes.ts`
- Modify: `src/core/layout.ts`, `src/core/types.ts`, `src/core/commands.ts`(LayoutSchema), `src/core/batch.ts`(LayoutSchema), `src/web/bundle.ts`(`layoutName`)
- Test: `tests/core/shapes.test.ts`(새), `tests/core/layout.test.ts`, `tests/web/toolbar.test.tsx` 또는 `bundle`을 쓰는 지금 시험

**Interfaces:**
- Produces (`src/core/types.ts`):
  - `export const LAYOUT_KINDS = ['auto', 'row', 'column', 'bigTop', 'grid', 'half', 'bigSide', 'bigCenter', 'justified', 'masonry', 'grid3', 'inset', 'panorama', 'circles'] as const;`
  - `export type LayoutKind = (typeof LAYOUT_KINDS)[number];`
  - `export const NEW_LAYOUTS: ReadonlySet<LayoutKind>` = 뒤의 8종
  - `StorySchema`의 사진 묶음 `layout`은 `z.enum(LAYOUT_KINDS)`
- Produces (`src/core/layout.ts`):
  - `export type Rect`, `export type Layout`(지금 그대로), `export { MAX_ROW_RATIO } from './shapes'`
  - `export const LAYOUT_FIT: Record<LayoutKind, { min: number; max: number }>` (설계 5.1의 표, `auto`는 1~12)
  - `export const LAYOUT_NAMES: Record<LayoutKind, string>` (설계 5.1의 "이름(화면)")
  - `export function pickLayout(aspects: number[]): Exclude<LayoutKind, 'auto'>`
  - `export function effectiveKind(kind: Exclude<LayoutKind, 'auto'>, n: number): Exclude<LayoutKind, 'auto'>`
  - `export function computeLayout(aspects: number[], kind: LayoutKind, width: number): Layout`
- Produces (`src/core/shapes.ts`): `rowLayout(aspects, width, y)`, `columnLayout`, `bigTopLayout`, `gridLayout`, `halfLayout`(옛 5개를 그대로 옮김), `bigSideLayout`, `bigCenterLayout`, `justifiedLayout`, `masonryLayout`, `grid3Layout`, `insetLayout`, `panoramaLayout`, `circlesLayout` — 모두 `(aspects: number[], width: number) => Layout`(`rowLayout`만 `y`를 더 받음). `export const scaled = (v: number, width: number): number => Math.round((v * width) / 1200);`

- [ ] **Step 1: 실패하는 시험을 쓴다** (`tests/core/shapes.test.ts`, `tests/core/layout.test.ts`)

```ts
// 가로 1.5, 세로 0.75로 쓴다. 폭 1200.
test('bigSide: 큰 사진 768, 옆 2장이면 높이 614', () => {
  const { height, rects } = computeLayout([1.5, 0.75, 0.75], 'bigSide', 1200);
  expect(height).toBe(614);
  expect(rects[0]).toEqual({ x: 0, y: 0, w: 768, h: 614 });
  expect(rects[1]).toEqual({ x: 768, y: 0, w: 432, h: 307 });
  expect(rects[2]).toEqual({ x: 768, y: 307, w: 432, h: 307 });
});
test('bigSide: 옆 1장 577, 3~4장 691, 큰 사진은 처음 나오는 가로 사진', () => {
  expect(computeLayout([0.75, 1.5], 'bigSide', 1200).height).toBe(577);
  expect(computeLayout([0.75, 0.75, 1.5, 0.75], 'bigSide', 1200).rects[2]).toMatchObject({ x: 0, w: 768, h: 691 });
});
test('bigSide 7장: 옆 4장, 남는 2장은 아래 한 줄', () => {
  const l = computeLayout([1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5], 'bigSide', 1200);
  expect(l.rects.slice(5).every((r) => r.y === 691)).toBe(true);
});
test('bigCenter: 가운데 528×677, 5장이면 2·2', () => {
  const l = computeLayout([1.5, 0.75, 1.5, 1.5, 1.5], 'bigCenter', 1200);
  expect(l.rects[1]).toEqual({ x: 336, y: 0, w: 528, h: 677 });
  expect(l.rects.filter((r) => r.x === 0)).toHaveLength(2);
  expect(l.rects.filter((r) => r.x === 864)).toHaveLength(2);
  expect(l.height).toBe(677);
});
test('justified: 줄마다 폭에 꼭 맞고 자르지 않는다', () => {
  const l = computeLayout([1.5, 1.5, 1.5, 0.75, 0.75, 1.5], 'justified', 1200);
  for (const row of rowsOf(l.rects)) expect(row.at(-1)!.x + row.at(-1)!.w).toBe(1200);
});
test('justified: 마지막 줄이 540보다 높아지면 360으로 왼쪽에', () => {
  const l = computeLayout([1.5, 1.5, 1.5, 0.75], 'justified', 1200);
  const last = l.rects.at(-1)!;
  expect(last.h).toBe(360); expect(last.x).toBe(0);
});
test('masonry: 두 칸의 끝이 같다', () => {
  const l = computeLayout([0.75, 1.5, 1.5, 0.75, 1.5], 'masonry', 1200);
  const bottom = (x: number) => Math.max(...l.rects.filter((r) => r.x === x).map((r) => r.y + r.h));
  expect(bottom(0)).toBe(bottom(600)); expect(l.height).toBe(bottom(0));
});
test.each([[4, [2, 2]], [5, [3, 2]], [6, [3, 3]], [7, [3, 2, 2]], [10, [3, 3, 2, 2]]])('grid3 %i장 줄 %j', (n, rows) => {
  const l = computeLayout(Array(n).fill(1.5), 'grid3', 1200);
  expect(rowsOf(l.rects).map((r) => r.length)).toEqual(rows);
  expect(l.rects.every((r) => r.h === 400)).toBe(true);
});
test('inset: 바탕 1200×800, 2번은 오른쪽 아래 52, 폭 360', () => {
  const l = computeLayout([1.5, 0.75, 1.5], 'inset', 1200);
  expect(l.rects[0]).toEqual({ x: 0, y: 0, w: 1200, h: 800 });
  expect(l.rects[1]).toEqual({ x: 788, y: 268, w: 360, h: 480 });
  expect(l.rects[2]).toEqual({ x: 52, y: 508, w: 360, h: 240 });
  expect(l.height).toBe(800);
});
test('panorama: 1200×400 띠를 쌓는다', () => {
  expect(computeLayout([1.5, 0.75], 'panorama', 1200).rects).toEqual([{ x: 0, y: 0, w: 1200, h: 400 }, { x: 0, y: 400, w: 1200, h: 400 }]);
});
test.each([[4, 238], [3, 336], [2, 340], [5, 336], [7, 238]])('circles %i장 지름 %i', (n, d) => {
  const l = computeLayout(Array(n).fill(0.75), 'circles', 1200);
  expect(l.rects.every((r) => r.w === d && r.h === d + 84)).toBe(true);
});
test('circles 5장 = 3·2, 위 여백 24, 아래 여백 없음, 줄마다 가운데', () => {
  const l = computeLayout(Array(5).fill(0.75), 'circles', 1200);
  expect(rowsOf(l.rects).map((r) => r.length)).toEqual([3, 2]);
  expect(l.rects[0]!.y).toBe(24);
  expect(l.height).toBe(24 + 2 * (336 + 84) + 24);
  const row2 = l.rects.slice(3);
  expect(row2[0]!.x).toBe(Math.floor((1200 - (2 * 336 + 56)) / 2));
});
test('폭 600이면 고정 px도 반으로', () => {
  expect(computeLayout([1.5, 1.5], 'panorama', 600).rects[0]).toEqual({ x: 0, y: 0, w: 600, h: 200 });
  expect(computeLayout(Array(4).fill(0.75), 'circles', 600).rects[0]!.h).toBe(computeLayout(Array(4).fill(0.75), 'circles', 600).rects[0]!.w + 42);
});
test.each([
  ['bigSide', 1, 'row'], ['bigCenter', 2, 'row'], ['masonry', 3, 'row'], ['grid3', 2, 'row'],
  ['inset', 1, 'column'], ['inset', 4, 'bigTop'], ['inset', 3, 'inset'], ['circles', 1, 'circles'], ['grid', 9, 'grid'],
])('effectiveKind(%s, %i) = %s', (k, n, want) => expect(effectiveKind(k as never, n)).toBe(want));
test('모자라면 대신 그린 배치와 같은 칸', () => {
  expect(computeLayout([0.75, 1.5], 'bigCenter', 1200)).toEqual(computeLayout([0.75, 1.5], 'row', 1200));
});
// layout.test.ts
test.each([[5], [9], [12]])('자동은 %i장이면 justified', (n) => expect(pickLayout(Array(n).fill(0.75))).toBe('justified'));
test('LAYOUT_FIT과 LAYOUT_NAMES가 14종 모두를 갖는다', () => {
  expect(Object.keys(LAYOUT_FIT).sort()).toEqual([...LAYOUT_KINDS].sort());
  expect(LAYOUT_FIT.bigCenter).toEqual({ min: 3, max: 7 }); expect(LAYOUT_FIT.auto).toEqual({ min: 1, max: 12 });
  expect(LAYOUT_NAMES.circles).toBe('동그라미 얼굴'); expect(LAYOUT_NAMES.bigTop).toBe('큰 사진+아래');
});
```

`rowsOf`는 시험 파일 안의 작은 도움 함수다(같은 y끼리 묶어 y 순, 줄 안은 x 순).

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `npx vitest run tests/core/shapes.test.ts tests/core/layout.test.ts`
Expected: FAIL (`effectiveKind`·새 종류가 없음)

- [ ] **Step 3: 구현한다**
- 옛 다섯 모양 함수를 `layout.ts`에서 `shapes.ts`로 글자 그대로 옮긴다(`MAX_ROW_RATIO`도). `shapes.ts`는 `layout.ts`에서 타입만 `import type`으로 가져온다(실행 순환 없음).
- 새 8종은 설계 5.3절의 규칙과 반올림을 따른다. 고정 px은 모두 `scaled(v, width)`를 지난다. 정해진 반올림:
  - `bigSide`: 큰 폭 `Math.round(0.64 * W)`, 높이 k=1 `Math.round(bigW / 1.33)`, k=2 `Math.round(bigW / 1.25)`, k≥3 `Math.round(bigW * 0.9)`. 옆 칸 높이 `Math.floor(H / k)`, 마지막 칸이 나머지.
  - `bigCenter`: 가운데 폭 `Math.round(0.44 * W)`, 높이 `Math.round(centerW / 0.78)`, 왼쪽 폭 `Math.round(0.28 * W)`, 오른쪽은 나머지 폭. 옆 칸 높이는 `Math.floor`, 마지막이 나머지.
  - `justified`: 닫힌 줄 높이 `Math.round(W / 비율합)`, 폭 `Math.floor(a * h)`, 마지막 칸이 나머지. 마지막 줄이 `scaled(540)`을 넘으면 높이 `scaled(360)`, 폭 `Math.round(a * h)`.
  - `masonry`: 왼쪽 폭 `Math.floor(W / 2)`, 오른쪽 나머지, 높이 `Math.round(colW / a)`, 끝은 `Math.round((좌 + 우) / 2)`.
  - `grid3`: 줄 높이 `Math.round(W / 3)`, 세 칸 폭 `Math.floor(W / 3)`·두 칸 폭 `Math.floor(W / 2)`, 마지막 칸이 나머지.
  - `inset`: 바탕 높이 `Math.round(W * 2 / 3)`, 작은 사진 높이 `Math.min(Math.round(sw / a), baseH - 2 * m)`.
  - `circles`: x는 `Math.floor((W - 줄 폭) / 2)`.
- `effectiveKind`: `bigSide` 1장→`row`, `bigCenter` ≤2장→`row`, `masonry` ≤3장→`row`, `grid3` ≤2장→`row`, `inset` 1장→`column`·≥4장→`bigTop`, 나머지는 그대로. `computeLayout`은 `kind === 'auto' ? pickLayout(aspects) : effectiveKind(kind, n)`로 고른 뒤 나누어 부른다(모양 함수 안에 모자라면 갈래를 두지 않는다).
- `pickLayout`: 맨 앞(1장 갈래 다음)에 `if (n >= 5) return 'justified';`를 넣는다. 1~4장 갈래는 한 글자도 바꾸지 않는다.
- `commands.ts`·`batch.ts`의 `LayoutSchema`를 `z.enum(LAYOUT_KINDS)`로 바꾼다.
- `src/web/bundle.ts`의 `layoutName`이 `LAYOUT_NAMES[id]`를 쓰게 바꾼다(`fields.ts`는 건드리지 않는다).

- [ ] **Step 4: 시험이 통과하는지 본다**

Run: `npx vitest run tests/core tests/render/baseline.test.ts`
Expected: PASS. baseline 스냅숏 파일이 바뀌지 않는다(`git status`에 `tests/**/baseline/`이 없다).

- [ ] **Step 5: 커밋**

```bash
git add src/core/shapes.ts src/core/layout.ts src/core/types.ts src/core/commands.ts src/core/batch.ts src/web/bundle.ts tests/core/shapes.test.ts tests/core/layout.test.ts
git commit -m "feat(core): 14 photo bundle layouts with fit and name tables"
```

---

### Task 2: 꾸밈, 떠 있는 칸, 한 묶음 12장, 문서 버전 3 (UI 세션과의 약속)

**Files:**
- Create: `src/core/looks.ts`
- Modify: `src/core/place.ts`, `src/core/commands.ts`, `src/core/types.ts`(`docVersion`, `Story.version`), `src/core/store.ts`(`KNOWN_VERSION`), `src/web/bundle.ts`(`canTidy`), `src/web/StoryPane.tsx`(가득 찬 묶음 문장)
- Test: `tests/core/looks.test.ts`(새), `tests/core/place.test.ts`, `tests/core/commands.test.ts`, `tests/core/types.test.ts`, `tests/core/store.test.ts`, 4장 한도를 확인하던 지금 시험들

**Interfaces:**
- Consumes: Task 1의 `effectiveKind`, `LayoutKind`, `scaled`
- Produces (`src/core/looks.ts`, place.ts를 import하지 않는다):
  - `export type Look = 'plain' | 'circle' | 'framed';`
  - `export function looksOf(block: Pick<PhotosBlock, 'layout' | 'items'>): Look[]` (설계 5.4)
  - `export function floatingOf(block: Pick<PhotosBlock, 'layout' | 'items'>): boolean[]` = `looksOf(...).map((l) => l === 'framed')`
  - `export function faceCard(rect: Rect, width: number): { circle: Rect; name: Rect }`
  - `export function pictureArea(look: Look, rect: Rect, width: number): Rect` — 사진을 그리는 자리: `circle`은 `faceCard(rect).circle`, `framed`는 rect를 사방 `scaled(14)`만큼 줄인 칸(폭·높이는 최소 1), `plain`은 rect
- Produces (`src/core/place.ts`, 새 인자는 모두 끝에 붙고 기본값이 있어 지금 부르는 곳은 그대로 돈다):
  - `repairBoxes(boxes: Box[], width: number, floating: readonly boolean[] = []): Box[]`
  - `freezeRects(layout: Layout, width: number, floating: readonly boolean[] = []): Box[]`
  - `tidyBoxes(boxes: Box[], width: number, floating: readonly boolean[] = []): Box[]`
  - `placeBelow(existing: Box[], aspects: number[], width: number, opts: { floating?: readonly boolean[]; card?: number } = {}): Box[]`
  - `bundleGeometry`·`bundleBoxes`는 안에서 `floatingOf(block)`을 쓴다(모양 그대로)
- Produces (`src/core/commands.ts`): `MAX_PER_BLOCK = 12`, `export const TIDY_CIRCLES = '동그라미 얼굴 묶음은 빈틈 정리를 하지 않습니다. 배치를 다시 고르세요';`

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
// looks.test.ts — 칸 없는 묶음은 템플릿 묶음, 모든 사진에 box가 있으면 직접 놓은 묶음
test('circles는 장수와 상관없이 모두 circle', () => {
  expect(looksOf(bundle('circles', 1))).toEqual(['circle']);
  expect(looksOf(freeBundle('circles', 5))).toEqual(Array(5).fill('circle'));
});
test('inset 템플릿 2~3장만 framed, 4장은 plain', () => {
  expect(looksOf(bundle('inset', 3))).toEqual(['plain', 'framed', 'framed']);
  expect(looksOf(bundle('inset', 4))).toEqual(Array(4).fill('plain'));
  expect(looksOf(freeBundle('inset', 5))).toEqual(['plain', 'framed', 'framed', 'plain', 'plain']);
});
test('faceCard: 지름 = min(w, h − 84), 위 가운데', () => {
  expect(faceCard({ x: 10, y: 20, w: 238, h: 322 }, 1200)).toEqual({
    circle: { x: 10, y: 20, w: 238, h: 238 }, name: { x: 10, y: 258, w: 238, h: 84 } });
  expect(faceCard({ x: 0, y: 0, w: 300, h: 184 }, 1200).circle).toEqual({ x: 100, y: 0, w: 100, h: 100 });
});
test('pictureArea: framed는 사방 14 안쪽', () =>
  expect(pictureArea('framed', { x: 788, y: 268, w: 360, h: 480 }, 1200)).toEqual({ x: 802, y: 282, w: 332, h: 452 }));
// place.test.ts
test('떠 있는 칸은 밀리지 않고 남을 밀지 않는다', () => {
  const base = { x: 0, y: 0, w: 1200, h: 800 }, small = { x: 788, y: 268, w: 360, h: 480 };
  expect(repairBoxes([base, small], 1200, [false, true])).toEqual([base, small]);
  expect(repairBoxes([base, small], 1200)[1]!.y).toBe(800); // 표가 없으면 지금처럼
});
test('빈틈 정리는 떠 있는 칸을 그대로 둔다', () => { /* 바탕을 y 100에 두고 tidy → 바탕 y 0, 떠 있는 칸은 제자리 */ });
test('직접 놓은 circles에 더하면 첫 카드와 같은 크기, 24 아래부터', () => {
  const boxes = placeBelow([{ x: 0, y: 24, w: 238, h: 322 }], [1.5, 0.75], 1200, { card: 238 });
  expect(boxes.every((b) => b.w === 238 && b.h === 322)).toBe(true);
  expect(boxes[0]!.y).toBe(24 + 322 + 24);
});
// commands.test.ts
test('처음 얼릴 때 그려진 배치를 적는다: inset 4장 → bigTop', () => { /* setItemBox 뒤 block.layout === 'bigTop' */ });
test('처음 얼려도 auto는 auto', () => { /* 지금 동작 확인 */ });
test('circles를 처음 손대도 묶음 높이가 그대로', () => {
  /* 템플릿 circles 4장의 computeLayout 높이 === setItemBox(작은 이동) 뒤 bundleGeometry 높이 */
});
test('setItemBox: framed는 바탕과 겹쳐 놓을 수 있고, plain끼리는 거절', () => { /* 거절 문장은 지금 그대로 */ });
test('직접 놓은 inset에서 바탕과 작은 사진을 맞바꾸면 items 자리도 바뀐다', () => {
  /* 맞바꾼 뒤 items[0]의 box가 1200×800, looksOf가 ['plain','framed',...] */
});
test('tidyBlock은 circles를 거절한다', () => expect(() => apply(tidy)).toThrow(TIDY_CIRCLES));
test('한 묶음에 12장까지, 넘치면 아래 새 묶음', () => { /* addPhotosToBlock 4장 묶음에 10장 → 12장 + 새 묶음 2장 */ });
test('storyFault는 13장 묶음을 사진 수로 알린다', () => {});
// types.test.ts
test.each(['5장 묶음', 'circles 묶음'])('docVersion 3: %s', () => {});
test('옛 문서는 1·2 그대로', () => {});
// store.test.ts
test('version 4 문서는 새 문서, version 3은 아니다', () => {
  expect(isNewerDocument({ version: 3, blocks: [] })).toBe(false);
  expect(isNewerDocument({ version: 4, blocks: [] })).toBe(true);
});
```

`bundle(kind, n)`·`freeBundle(kind, n)`은 `tests/helpers/bundles.ts`에 더하는 도움 함수다(그 파일의 지금 모양을 따른다).

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `npx vitest run tests/core/looks.test.ts tests/core/place.test.ts tests/core/commands.test.ts tests/core/types.test.ts tests/core/store.test.ts`
Expected: FAIL

- [ ] **Step 3: 구현한다**
- `looks.ts`: 직접 놓은 묶음 판단은 `items.length > 0 && items.every((i) => i.box !== undefined)`를 안에서 한다(place.ts를 부르지 않아 순환이 없다).
- `place.ts`:
  - `repairBoxes`: 떠 있는 칸은 반올림·폭 맞추기만 하고, `pushDown`의 `placed`에 넣지 않는다.
  - `tidyBoxes`: 떠 있는 칸은 당기지도 않고 다른 칸의 걸림으로 보지도 않는다.
  - `placeBelow`: `card`가 있으면 새 사진을 설계 5.3 `circles`의 줄 규칙(지름 고정 `card`, 카드 높이 `card + scaled(84)`)으로 `bundleBottom(existing) + scaled(24)`부터 놓는다. 다듬기는 `repairBoxes([...existing, ...fresh], width, [...floating, ...fresh는 false])`.
- `commands.ts`:
  - `setItemBox`: 명령 앞 묶음이 템플릿 묶음이고 `layout !== 'auto'`이면 `block.layout = effectiveKind(block.layout, n)`를 적는다. 겹침 검사는 옮기는 사진이 떠 있으면 하지 않고, 아니면 떠 있지 않은 다른 칸과만 한다.
  - `turnPhoto`의 겹침 검사도 같은 규칙.
  - `swapPhotos`(직접 놓은 묶음): 칸을 맞바꾸고 items의 두 자리도 맞바꾼다.
  - `tidyBlock`: `block.layout === 'circles'`면 `CommandError(TIDY_CIRCLES)`. `tidyBoxes`에 `floatingOf`를 넘긴다.
  - `addPhotosToBlock`·`movePhoto`(직접 놓은 묶음으로): `placeBelow(..., { floating: floatingOf(dest), card: dest.layout === 'circles' ? faceCard(첫 칸, width).circle.w : undefined })`.
  - `normalizeBundle`·`storyFault`의 `repairBoxes`에 `floatingOf`를 넘긴다. `storyFault`의 사진 수는 1~`MAX_PER_BLOCK`이다.
- `types.ts`: `Story.version`은 `1 | 2 | 3`, 스키마도. `docVersion`은 사진이 5장 이상인 묶음이나 `NEW_LAYOUTS` 배치 묶음이 있으면 3, 아니면 지금 규칙.
- `store.ts`: `KNOWN_VERSION = 3`.
- `src/web/bundle.ts`: `canTidy`는 `circles` 묶음이면 `false`다(도구 막대의 빈틈 정리 단추가 저절로 꺼진다).
- `src/web/bundle.ts`의 `orderStep`: 큰 사진 자리가 규칙으로 정해지는 배치도 꺼진 순서 단추의 까닭을 알린다. 풀린 배치가 `bigSide`면 `BIGSIDE_ORDER = '이 배치에서는 가로 사진이 늘 왼쪽에 크게 놓입니다'`, `bigCenter`면 `BIGCENTER_ORDER = '이 배치에서는 세로 사진이 늘 가운데 크게 놓입니다'`(`BIGTOP_ORDER`와 같은 조건). 시험: 그 두 배치에서 옮겨지지 않는 순서 단추의 `why`.
- `src/web/StoryPane.tsx`: "사진 4장이 다 찼습니다"를 `` `사진 ${MAX_PER_BLOCK}장이 다 찼습니다` ``로.
- 4장 한도를 확인하던 지금 시험은 새 한도로 고친다. 고친 시험 이름을 보고서에 적는다.

- [ ] **Step 4: 시험이 통과하는지 본다**

Run: `npx vitest run --maxWorkers=4` 그리고 `npm run typecheck`
Expected: 모두 PASS, baseline 스냅숏 그대로

- [ ] **Step 5: 커밋**

```bash
git add src/core/looks.ts src/core/place.ts src/core/commands.ts src/core/types.ts src/core/store.ts src/web/bundle.ts src/web/StoryPane.tsx tests
git commit -m "feat(core): looks, floating framed photos, 12 photos per bundle, doc version 3"
```

이 커밋 뒤 컨트롤러는 UI 세션에 커밋 id를 보낸다(설계 9절의 약속).

---

### Task 3: 얼굴 카드와 흰 테두리 그리기, 자르기 층

**Files:**
- Modify: `src/render/StoryView.tsx`, `src/render/story.css`, `src/core/export.ts`(`imageLimits`), `src/web/StoryPane.tsx`(자르기 층과 키보드 자르기의 칸)
- Test: `tests/render/storyview.test.tsx`, `tests/web/crop.test.tsx`, `tests/core/export.test.ts`

**Interfaces:**
- Consumes: Task 2의 `looksOf`, `faceCard`, `pictureArea`

- [ ] **Step 1: 실패하는 시험을 쓴다**

```tsx
test('circles 묶음: 동그라미 안에 사진, 이름은 동그라미 아래', () => {
  // 사진 3장, 2번 사진 title '테디'
  // figure.face 3개, 각 .face-circle의 크기 336×336(px 스타일), .face-name 글이 '테디', .item-title은 없다
});
test('이름 색 auto는 #111111, 제목이 없으면 이름 자리를 그리지 않는다', () => {});
test('inset: 2·3번 사진은 framed이고 DOM에서 바탕 뒤에 온다', () => {
  // items 순서 [작은, 바탕]으로 만든 직접 놓은 inset에서도 framed 사진이 마지막
});
test('framed 사진의 img는 사방 14 안쪽에 그린다', () => {});
test('옛 묶음은 face·framed 클래스가 없다', () => {});
// crop.test.tsx
test('얼굴 카드의 자르기 층은 동그라미 정사각 크기다', () => { /* 자르기 층 style width = d * 배율 */ });
// export.test.ts
test('imageLimits는 얼굴 카드의 동그라미 크기로 잰다', () => {});
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `npx vitest run tests/render/storyview.test.tsx tests/web/crop.test.tsx tests/core/export.test.ts`
Expected: FAIL

- [ ] **Step 3: 구현한다**
- `PhotosView`가 `looksOf(block)`을 계산해 `FigureView`에 `look`을 넘긴다. 그리는 차례: 떠 있지 않은 사진 먼저(items 차례), 떠 있는 사진 나중(items 차례).
- `circle`: figure(칸 전체, 배경 없음) 안에 `.face-circle`(`faceCard`의 circle 자리, figure 기준 상대 좌표, `border-radius: 50%`, `overflow: hidden`)과 그 안의 img. 보이는 부분·확대·돌리기는 circle의 w·h로 계산한다(`turnStyle`에 circle 칸을 넘긴다). `.face-name`은 name 자리에 `title.text`를 한 줄, 가운데, 굵게(700), 크기 `title.size`, 색 `title.color === 'auto' ? '#111111' : title.color`, 넘치면 `text-overflow: ellipsis`. 사진 위 제목(`.item-title`)은 그리지 않는다. 사진 위 글자는 카드 전체 기준(지금 그대로).
- `framed`: figure에 클래스 `framed`, 흰 바탕과 그림자. img(또는 돌리기 span)는 `pictureArea('framed', ...)` 자리에 그린다.
- 읽지 못한 사진(`missing`)도 같은 꾸밈 자리에 회색 칸으로 그린다.
- `export.ts`의 `imageLimits`는 `pictureArea(looks[i], rect, width)`로 잰다.
- `StoryPane.tsx`: 자르기 층의 `style`·`width`·`height`와 키보드 자르기(`cropNudge`·`cropZoom`에 넘기는 `c.w`·`c.h`)가 `pictureArea(look, itemBox, story.width)`를 쓴다.

- [ ] **Step 4: 시험이 통과하는지 본다**

Run: `npx vitest run --maxWorkers=4` 그리고 `npm run typecheck`
Expected: PASS, `tests/render/baseline` 그대로

- [ ] **Step 5: 커밋**

```bash
git add src/render src/core/export.ts src/web/StoryPane.tsx tests
git commit -m "feat(render): face cards, framed photos and their crop areas"
```

---

### Task 4: 빈 자리 블록, 틀의 순수 함수, 새 명령

**Files:**
- Create: `src/core/templates.ts`
- Modify: `src/core/types.ts`, `src/core/store.ts`(`KNOWN_BLOCK_TYPES`), `src/core/commands.ts`, `src/core/placeholders.ts`, `src/render/StoryView.tsx`(`BlankView`), `src/render/story.css`, `src/web/pieces.ts`(`unsavedIn`), `src/mcp/storyTools.ts`(`KIND`, `blockLines`) 그리고 `Block['type']`로 갈리는 그 밖의 곳(타입 검사가 알려 준다)
- Test: `tests/core/templates.test.ts`(새), `tests/core/commands.test.ts`, `tests/core/placeholders.test.ts`, `tests/core/types.test.ts`, `tests/render/storyview.test.tsx`, `tests/web/pieces.test.ts`

**Interfaces:**
- Produces (`src/core/types.ts`):
  - `export type BlankBlock = { id: string; type: 'blank'; want: 'photos'; layout: LayoutKind; hint: string; title?: Overlay } | { id: string; type: 'blank'; want: 'sequence'; hint: string; title?: Overlay };`
  - `Block`에 `BlankBlock`을 더한다. `docVersion`은 빈 자리가 있거나 빈 사진 자리의 layout이 `NEW_LAYOUTS`면 3.
- Produces (`src/core/templates.ts`):
  - `export type TemplateBlock = { type: 'text'; paragraphs: string[] } | { type: 'blank'; want: 'photos'; layout: LayoutKind; hint: string; title?: Overlay } | { type: 'blank'; want: 'sequence'; hint: string; title?: Overlay; perMember?: boolean };`
  - `export type Template = { id: string; name: string; builtIn: boolean; savedAt?: string; blocks: TemplateBlock[] };`
  - `export const TemplateBlocksSchema: z.ZodType<TemplateBlock[]>` (`hint`는 40자까지)
  - `export const MEMBER_TOKEN = '{이름}';`
  - `export const GOLF_ROUND: Template` (id `golf-round`, 이름 `골프 라운드`, 설계 6.2의 표, 제목 `{ text, color: 'auto', size: 34 }`)
  - `export function cleanMembers(members: string[]): string[]` (앞뒤 공백, 빈 값, 겹침을 뺀다. 처음 나온 차례)
  - `export function expandTemplate(blocks: TemplateBlock[], members: string[], newId: () => string): Block[]`
  - `export function templateFromStory(story: Story, opts: { keepText: boolean }): TemplateBlock[]`
  - `export function templateOutline(blocks: TemplateBlock[]): string`
  - 문구 상수: `TEXT_HINT = '✍ 글을 써 주세요'`, `TITLE_HINT = '✍ 제목'`, `MEMBER_TITLE = '{이름} : ✍ 한 줄 평'`, `NO_MEMBER = '✍ 이름'`
- Produces (`src/core/commands.ts`):
  - `| { type: 'applyTemplate'; at: number; blocks: TemplateBlock[]; members: string[] }`
  - `| { type: 'fillBlank'; blockId: string; photos?: PhotoInput[]; sequence?: { video: AssetRef; cuts: CutInput[] } }`
  - 문구: `NOT_BLANK = '빈 자리가 아닙니다'`, `WRONG_FILL = '사진 자리에는 사진을, 연속 컷 자리에는 영상을 넣으세요'`, `EMPTY_TEMPLATE = '틀에 블록이 없습니다'`
- Produces (`src/core/placeholders.ts`):
  - `export type Blank = { where: string; hint: string };`
  - `export function findBlanks(story: Story): Blank[]` (where는 `${i}번째 블록`, i는 1부터)
  - `export function blankSentence(n: number): string` → `` `채우지 않은 자리 ${n}곳은 저장할 때 빠집니다` ``

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
test('골프 라운드를 회원 셋으로 펼치면 연속 컷 자리가 셋, 제목에 이름', () => {
  const blocks = expandTemplate(GOLF_ROUND.blocks, ['Theo', 'Teddy', 'Stella'], ids());
  const seq = blocks.filter((b) => b.type === 'blank' && b.want === 'sequence');
  expect(seq.map((b) => b.title!.text)).toEqual(['Theo : ✍ 한 줄 평', 'Teddy : ✍ 한 줄 평', 'Stella : ✍ 한 줄 평']);
  expect(blocks).toHaveLength(9);
});
test('회원이 없으면 자리 하나, {이름}은 ✍ 이름', () => {});
test('cleanMembers: 공백·빈 값·겹침을 뺀다', () =>
  expect(cleanMembers([' Theo ', '', 'Theo', 'Teddy', '  '])).toEqual(['Theo', 'Teddy']));
test('templateFromStory: 표의 모든 줄', () => {
  // 글 / 사진 묶음(직접 놓음, 제목) / 연속 컷 두 개 연달아 / 연속 컷 하나 / 움짤 / 빈 사진 자리
  // keepText false → 글은 [TEXT_HINT], 묶음 제목은 TITLE_HINT(색·크기 유지), 연달은 컷은 perMember 하나(MEMBER_TITLE), 움짤 없음
  // keepText true → 글과 제목 그대로
});
test('templateOutline', () =>
  expect(templateOutline(GOLF_ROUND.blocks)).toBe('글 → 조 편성(동그라미 얼굴) → 코스 경치(파노라마 띠) → 재미있는 장면(가지런한 줄) → 회원별 스윙(회원마다) → 식사(3열 격자) → 글'));
// commands.test.ts
test('applyTemplate은 at 자리에 펼치고 되돌리기 한 단계', () => {});
test('applyTemplate 빈 틀은 EMPTY_TEMPLATE', () => {});
test('fillBlank 사진: 같은 id의 사진 묶음, layout·title은 자리의 것, 14장이면 12장 + 아래 새 묶음', () => {});
test('fillBlank 연속 컷: 같은 id, title 유지, 컷 4~6 규칙', () => {});
test('fillBlank 종류가 다르면 WRONG_FILL, 빈 자리가 아니면 NOT_BLANK', () => {});
test('setLayout은 빈 사진 자리의 layout을 바꾸고, setTitle은 빈 자리 제목을 바꾼다', () => {});
test('removeBlock·moveBlock·duplicateBlock이 빈 자리에서 된다', () => {});
test('storyFault: hint 41자는 거절', () => {});
// placeholders.test.ts
test('findBlanks와 blankSentence', () => {});
test('빈 자리 제목의 ✍도 안내로 찾는다', () => {});
// types/store
test('빈 자리가 있으면 docVersion 3', () => {});
// storyview / pieces
test('BlankView: 점선 칸, 안내·"사진을 끌어 놓으세요"·배치 이름이 보인다', () => {});
test('unsavedIn은 빈 자리를 저장하지 않는 블록으로 본다', () => {});
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `npx vitest run tests/core/templates.test.ts tests/core/commands.test.ts tests/core/placeholders.test.ts`
Expected: FAIL

- [ ] **Step 3: 구현한다**
- `expandTemplate`: 블록마다 새 id. perMember 자리는 `cleanMembers(members)`마다 하나, 제목의 `MEMBER_TOKEN`을 이름으로. 이름이 없으면 하나, `NO_MEMBER`로. `perMember`는 문서 블록에 남기지 않는다.
- `templateFromStory`: 설계 6.6절의 표 그대로. "연속 컷"은 `sequence` 블록과 `want: 'sequence'`인 빈 자리를 함께 센다. 로고와 움짤은 넣지 않는다.
- `applyTemplate`: `blocks`가 비면 `EMPTY_TEMPLATE`. `at`은 다른 넣기 명령처럼 `clampInt(at, 0, insertLimit(blocks))`.
- `fillBlank`: 사진은 `requirePhotos` 뒤 앞의 `MAX_PER_BLOCK`장으로 `{ id: 자리 id, type: 'photos', layout, items, title }`, 나머지는 `toBlocks`로 바로 아래. 연속 컷은 `toCuts`로 `{ id: 자리 id, type: 'sequence', video, cuts, title }`. `photos`와 `sequence`가 둘 다 있거나 둘 다 없으면 `WRONG_FILL`.
- `setLayout`: 빈 사진 자리면 `layout`만 바꾼다. 빈 연속 컷 자리면 지금의 "사진 블록이 아닙니다".
- `setTitle`(itemId 없음): 빈 자리도 받는다(`titledBlock`이 빈 자리를 받게). `applyOverlay` 규칙 그대로.
- `touchedBundles`: `applyTemplate`·`fillBlank`는 `[]`.
- `storyFault`: 빈 자리의 `hint` 40자, 제목 크기.
- `findPlaceholders`: 빈 자리의 제목도 `${i}번째 블록 제목`으로 찾는다.
- `BlankView`: `<section data-block-id data-block-type="blank" class="blank">`, 높이 사진 자리 `scaled(360)`·연속 컷 자리 `scaled(240)`, 점선 테두리. 사진 자리는 안내(없으면 `LAYOUT_NAMES[layout]`), "사진을 끌어 놓으세요", 배치 이름. 연속 컷 자리는 안내(없으면 "연속 컷"), 제목 글, "눌러서 영상을 고르세요". 정확한 모양은 frontend-design 지침과 `story.css`의 지금 말투를 따른다.
- `storyTools.ts`: `KIND.blank = '빈 자리'`, 줄은 `` `${head} · ${b.want === 'photos' ? `사진 · ${LAYOUT_NAMES[b.layout]}` : '연속 컷'} · 안내 ${quote(b.hint)}${titled('제목', b.title)}` ``.
- `store.ts`: `KNOWN_BLOCK_TYPES`에 `'blank'`.

- [ ] **Step 4: 시험이 통과하는지 본다**

Run: `npx vitest run --maxWorkers=4` 그리고 `npm run typecheck`
Expected: PASS

- [ ] **Step 5: 커밋**

```bash
git add src tests
git commit -m "feat(core): blank blocks, templates, applyTemplate and fillBlank"
```

---

### Task 5: 틀 저장소

**Files:**
- Create: `src/core/templateStore.ts`
- Test: `tests/core/templatestore.test.ts`(새)

**Interfaces:**
- Consumes: Task 4의 `Template`, `TemplateBlock`, `TemplateBlocksSchema`, `GOLF_ROUND`, `templateOutline`
- Produces:
  - `export type TemplateSummary = { id: string; name: string; builtIn: boolean; savedAt?: string; outline: string };`
  - `export async function listTemplates(log?: (e: unknown) => void): Promise<TemplateSummary[]>` — 기본 틀 먼저, 사용자 틀은 `savedAt`이 새로운 것부터
  - `export async function readTemplate(id: string): Promise<Template>`
  - `export async function saveTemplate(name: string, blocks: TemplateBlock[], opts: { replace: boolean; now?: () => Date }): Promise<TemplateSummary>`
  - `export async function renameTemplate(id: string, name: string): Promise<TemplateSummary>`
  - `export async function deleteTemplate(id: string): Promise<void>`
  - 문구(모두 `RefusedError`): 404 `NO_TEMPLATE = '틀을 찾을 수 없습니다'`, 400 `NAME_RULE = '틀 이름은 1~40자로 적어 주세요'`, 400 `BUILTIN_NAME = '기본 틀과 같은 이름은 쓸 수 없습니다'`, 409 `SAME_NAME = '같은 이름의 틀이 있습니다'`, 400 `BUILTIN_FIXED = '기본 틀은 바꾸거나 지울 수 없습니다'`

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
test('처음에는 기본 틀 하나', async () =>
  expect(await listTemplates()).toEqual([{ id: 'golf-round', name: '골프 라운드', builtIn: true, outline: templateOutline(GOLF_ROUND.blocks) }]));
test('저장하면 userDir()/templates/<id>.json, 새것이 위에', async () => {});
test('같은 이름이면 409, replace면 같은 id로 덮어쓴다', async () => {});
test('이름 규칙: 앞뒤 공백을 빼고 1~40자, 기본 틀 이름은 거절', async () => {});
test('깨진 파일·모양이 다른 파일·version 2 파일은 목록에서 빠지고 그대로 남는다', async () => {
  // 파일 내용과 수정 시각이 그대로인지 확인
});
test('id 모양이 아니면 404 (../ 같은 길을 읽지 않는다)', async () => expect(readTemplate('../config')).rejects.toThrow(NO_TEMPLATE));
test('기본 틀은 이름 바꾸기·지우기가 거절된다', async () => {});
test('임시 CLUB_POST_MAKER_HOME 밖에는 쓰지 않는다', async () => {});
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `npx vitest run tests/core/templatestore.test.ts`
Expected: FAIL

- [ ] **Step 3: 구현한다**
- 폴더 `path.join(userDir(), 'templates')`, 파일 `{ version: 1, name, savedAt, blocks }`(JSON, 2칸 들여쓰기). id는 `crypto.randomBytes`로 만든 소문자 영숫자 12자.
- 쓰기: `assertWritable(file, { clubRoot: userDir(), activityDir: userDir() })` 뒤 같은 폴더의 임시 파일에 쓰고 `rename`. 저장소 함수들은 모듈 안의 한 줄 대기열로 하나씩 돈다(`src/core/config.ts`의 `serial`과 같은 모양, 따로 둔다).
- 읽지 못한 파일은 `log`로 알리고 건너뛴다. 지우거나 고치지 않는다.

- [ ] **Step 4: 시험이 통과하는지 본다**

Run: `npx vitest run tests/core/templatestore.test.ts` 그리고 `npm run typecheck`
Expected: PASS

- [ ] **Step 5: 커밋**

```bash
git add src/core/templateStore.ts tests/core/templatestore.test.ts
git commit -m "feat(core): template store under the tool's home folder"
```

---

### Task 6: 서버 길, Claude 묶음 명령, 내보내기에서 빈 자리 빼기

**Files:**
- Create: `src/server/templates.ts`
- Modify: `src/server/app.ts`(등록, `/export/prepare`의 `blanks`), `src/server/claude.ts`(묶음 길에서 틀 읽기), `src/core/batch.ts`, `src/core/export.ts`
- Test: `tests/server/templates.test.ts`(새), `tests/core/batch.test.ts`, `tests/core/export.test.ts`, `tests/server/claude.test.ts`, `tests/server/app.test.ts`

**Interfaces:**
- Consumes: Task 4·5의 함수
- Produces:
  - 길: 설계 8절 표 그대로. `POST /api/activities/:a/templates` 몸 `{ name: string; keepText: boolean; replace?: boolean }`, 답은 `TemplateSummary`. 블록이 없으면 400 `NOTHING_TO_SAVE = '틀로 저장할 블록이 없습니다'`.
  - `export function templateRoutes(app: FastifyInstance, deps: { activityRoots(req: FastifyRequest): Promise<Roots>; storeFor(roots: Roots): StoryStore }): void`
  - `BatchCommandSchema`에 `{ type: 'applyTemplate'; at: number; template: string; members: string[] }`, `{ type: 'fillBlank'; blockId: string; photos?: string[]; video?: string; cuts?: { path: string; t: number }[] }`
  - `runBatch(story, commands, assets, newId, templates: ReadonlyMap<string, Template> = new Map())`. 없는 틀은 `` fail(`없는 틀입니다: ${id}`) ``.
  - `export function shotBlocks(blocks: Block[]): Block[]` (`src/core/export.ts`, 움짤과 빈 자리를 뺀다. `shootStory`가 HTML을 만들 때 쓴다)
  - `/export/prepare` 답에 `blanks: Blank[]`

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
test('GET /api/templates는 기본 틀부터', async () => {});
test('POST /api/activities/:a/templates: 지금 이야기를 틀로, 같은 이름 409, replace로 덮기', async () => {});
test('빈 이야기를 틀로 저장하면 NOTHING_TO_SAVE', async () => {});
test('PATCH·DELETE 길, 기본 틀은 400', async () => {});
test('runBatch applyTemplate: 틀 표에서 블록을 채우고, 없는 id는 그 명령 번호로 거절', () => {});
test('runBatch fillBlank: 경로를 자료 목록으로 풀고 비율·시각을 채운다', () => {});
test('묶음 길은 applyTemplate의 틀을 저장소에서 읽어 넘긴다', async () => {});
test('shotBlocks는 움짤과 빈 자리를 뺀다', () => {});
test('/export/prepare는 blanks를 돌려준다', async () => {});
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `npx vitest run tests/server/templates.test.ts tests/core/batch.test.ts tests/core/export.test.ts`
Expected: FAIL

- [ ] **Step 3: 구현한다**
- `templates.ts`의 길은 지금 길들처럼 `parse(...)`로 몸을 읽고, `RefusedError`는 지금 오류 처리기가 상태 번호로 바꾼다.
- `claude.ts`의 묶음 길: 명령을 검사한 뒤 `applyTemplate`의 `template` id들을 모아 `readTemplate`으로 읽는다(404는 표에 넣지 않아 `runBatch`가 그 명령 번호로 거절). 읽은 표를 `runBatch`에 넘긴다.
- `fillBlank` 풀기: `photos`는 `input`, `video`·`cuts`는 `insertSequence`와 같은 풀기, 블록 자리는 `block(ref)`.
- `shootStory`의 HTML은 `shotBlocks(prepared.story.blocks)`로 만든다. 미리보기(`src/server/claude.ts`)도 `shootStory`를 쓰므로 함께 빠진다.

- [ ] **Step 4: 시험이 통과하는지 본다**

Run: `npx vitest run --maxWorkers=4` 그리고 `npm run typecheck`
Expected: PASS

- [ ] **Step 5: 커밋**

```bash
git add src/server src/core/batch.ts src/core/export.ts tests
git commit -m "feat(server): template routes, batch template commands, blanks left out of images"
```

---

### Task 7: MCP 도구와 안내

**Files:**
- Create: `src/mcp/templateTools.ts`
- Modify: `src/mcp/server.ts`, `src/mcp/storyTools.ts`(`save_image`, `edit_story` 설명), `src/mcp/guide.ts`
- Test: `tests/mcp/storytools.test.ts`, `tests/mcp/templatetools.test.ts`(새), `tests/mcp/readme.test.ts`(도구 수가 README에 적혀 있으면)

**Interfaces:**
- Consumes: `GET /api/templates`, Task 4의 `blankSentence`, Task 1의 `LAYOUT_FIT`·`LAYOUT_NAMES`
- Produces: MCP 도구 `list_templates`(입력 없음). 답 줄: `` `${id} · ${name}${builtIn ? ' (기본 틀)' : ''}: ${outline}` ``. 도구 수 14.

- [ ] **Step 1: 실패하는 시험을 쓴다**

```ts
test('도구는 14개이고 list_templates가 있다', async () => {});
test('list_templates는 틀마다 id·이름·뼈대 한 줄', async () => {});
test('read_story는 빈 자리를 한 줄로 보여 준다', () => {});
test('save_image는 빠지는 빈 자리를 blankSentence와 목록으로 알린다', async () => {});
test('안내에는 list_templates → applyTemplate → fillBlank 흐름과 14종 이름·장수가 있다', () => {
  for (const k of LAYOUT_KINDS) if (k !== 'auto') expect(INSTRUCTIONS).toContain(k);
  expect(INSTRUCTIONS).toContain('list_templates');
});
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `npx vitest run tests/mcp`
Expected: FAIL

- [ ] **Step 3: 구현한다**
- `guide.ts`(설계 7절):
  - 순서 5에 "빈 이야기이고 골프 라운드면 `list_templates`로 틀을 보고 `applyTemplate`으로 뼈대를 깐 뒤 `fillBlank`로 자리를 채운다. members는 `list_assets`가 알려 준 회원 가운데 사용자가 말한 참석자만 넣고, 모르면 빈 목록으로 둔다. 사진으로 얼굴을 짐작해 정하지 않는다. 못 채운 자리는 두면 저장할 때 빠진다"를 넣는다.
  - 놓기: "insertPhotos 하나로 1~4장" 줄은 그대로, "한 묶음에는 12장까지(addPhotosToBlock·fillBlank)"를 더한다.
  - 배치 줄은 14종을 `id 이름(잘 맞는 장수)` 꼴로 적는다(`LAYOUT_NAMES`·`LAYOUT_FIT`에서 만든다).
- `edit_story` 설명에 `applyTemplate`·`fillBlank` 한 줄씩.
- `save_image`: `Prepared`에 `blanks`를 더하고 `blankSentence(n)`와 `` `${where}: ${hint}` `` 줄을 붙인다.

- [ ] **Step 4: 시험이 통과하는지 본다**

Run: `npx vitest run --maxWorkers=4` 그리고 `npm run typecheck`
Expected: PASS

- [ ] **Step 5: 커밋**

```bash
git add src/mcp tests/mcp
git commit -m "feat(mcp): list_templates, blanks in read_story and save_image, guide for templates and 14 layouts"
```

---

### Task 8: 화면 — 틀로 시작하기

**Files:**
- Create: `src/web/TemplatePicker.tsx`
- Modify: `src/web/api.ts`, `src/web/DropSlot.tsx`(빈 이야기 단추), `src/web/StoryPane.tsx` 또는 `src/web/App.tsx`(창 열기와 명령 보내기), `src/web/app.css`
- Test: `tests/web/templatepicker.test.tsx`(새), `tests/web/api.test.ts`

**Interfaces:**
- Consumes: Task 6의 길, Task 4의 `applyTemplate` 명령, `GET /api/config`의 회원 이름
- Produces (`src/web/api.ts`):
  - `templates(): Promise<TemplateSummary[]>`, `template(id: string): Promise<Template>`
  - `saveTemplate(activity: string, body: { name: string; keepText: boolean; replace?: boolean }): Promise<TemplateSummary>`
  - `renameTemplate(id: string, name: string): Promise<TemplateSummary>`, `deleteTemplate(id: string): Promise<void>`
- 화면 글(상수): 단추 `START_LABEL = '틀로 시작하기'`, 창 제목 `'틀 고르기'`, 회원 단계 제목 `'참석 회원'`, 더 적기 칸 이름 `'목록에 없는 이름(쉼표로 나눠 적기)'`, 시작 단추 `` `${n}명으로 시작` ``·`'회원 없이 시작'`

- [ ] **Step 1: 실패하는 시험을 쓴다**

```tsx
test('빈 이야기에만 틀로 시작하기 단추가 보인다', () => {});
test('틀을 고르면 회원 단계, 아무도 고르지 않은 채로 시작', () => {});
test('회원을 둘 고르고 "Kim, Lee"를 적으면 4명으로 applyTemplate(at 0)', async () => {
  // run에 { type: 'applyTemplate', at: 0, blocks: GOLF_ROUND.blocks, members: ['Theo','Teddy','Kim','Lee'] }
});
test('회원별 자리가 없는 틀은 회원 단계 없이 바로 넣는다', () => {});
test('틀 목록을 읽지 못하면 알림을 보이고 창은 닫힌다', () => {});
test('Esc로 닫으면 아무것도 넣지 않는다', () => {});
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `npx vitest run tests/web/templatepicker.test.tsx tests/web/api.test.ts`
Expected: FAIL

- [ ] **Step 3: 구현한다**
- 창은 `WorkFiles.tsx`의 `<dialog>`·`useModal`과 같은 방식. 틀마다 이름, "기본 틀" 표시, `outline` 한 줄.
- 회원 단계: 설정 회원 이름 체크 상자(처음엔 모두 꺼짐), 더 적기 칸(쉼표로 나눔). 보내는 members는 체크한 차례(설정 차례) 다음 적은 차례.
- 넣은 뒤 첫 빈 자리를 고르고 화면에 보이게 굴린다(새 블록 고르기의 지금 방법을 쓴다).
- frontend-design 지침, 지금 토큰.

- [ ] **Step 4: 시험이 통과하는지 본다**

Run: `npx vitest run --maxWorkers=4` 그리고 `npm run typecheck`
Expected: PASS

- [ ] **Step 5: 커밋**

```bash
git add src/web tests/web
git commit -m "feat(web): start a story from a template with attending members"
```

---

### Task 9: 화면 — 빈 자리 채우기와 저장 창 알림

**Files:**
- Modify: `src/web/StoryPane.tsx`, `src/web/photoDrag.ts`(놓을 곳 종류), `src/web/App.tsx`(필름 띠 채우기 모드, 자료 칸 넣기), `src/web/ExportDialog.tsx`, `src/web/app.css`
- Test: `tests/web/blanks.test.tsx`(새), `tests/web/exportdialog.test.tsx`, `tests/web/drops.test.tsx`

**Interfaces:**
- Consumes: Task 4의 `fillBlank`, Task 6의 `blanks`
- Produces: 화면 글 `FILL_HERE = '이 자리에 넣기'`(필름 띠 넣기 단추), 연속 컷 자리를 고른 동안의 안내 `PICK_VIDEO = '왼쪽에서 영상을 누르면 이 자리에 넣을 컷을 고릅니다'`

- [ ] **Step 1: 실패하는 시험을 쓴다**

```tsx
test('사진을 빈 사진 자리에 끌어 놓으면 fillBlank(photos)', () => {});
test('빈 사진 자리를 고르고 자료 칸의 넣기를 누르면 그 자리를 채운다', () => {});
test('빈 연속 컷 자리를 고른 채 영상을 누르면 필름 띠가 "이 자리에 넣기"로 열리고 fillBlank(sequence)', () => {});
test('영상을 빈 사진 자리에 놓으면 채우지 않는다', () => {});
test('빈 자리도 고르고 옮기고 빼고 복제할 수 있다', () => {});
test('저장 창: blankSentence와 자리 목록, 저장 단추는 켜져 있다', () => {});
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `npx vitest run tests/web/blanks.test.tsx tests/web/exportdialog.test.tsx`
Expected: FAIL

- [ ] **Step 3: 구현한다**
- `DropTarget`에 `{ kind: 'blank'; blockId: string }`를 더한다. 끄는 동안 빈 사진 자리가 놓을 곳으로 밝아진다. 이미 이야기에 있는 사진을 끌어 오는 것(`movePhoto`)은 빈 자리를 놓을 곳으로 내놓지 않는다(설계 6.5).
- 필름 띠 상태에 `fill?: { blockId: string }`를 더해 `onSequence`가 `fillBlank`를 보내게 한다. 단추 글은 `FILL_HERE`.
- 빈 자리 블록의 고르기·옮기기·빼기·복제는 지금 블록 손잡이(`BlockHandles`)를 그대로 쓴다.
- 저장 창은 ✍ 안내 알림과 같은 자리에 `blankSentence`와 `` `${where}: ${hint || 배치 이름}` `` 목록.

- [ ] **Step 4: 시험이 통과하는지 본다**

Run: `npx vitest run --maxWorkers=4` 그리고 `npm run typecheck`
Expected: PASS

- [ ] **Step 5: 커밋**

```bash
git add src/web tests/web
git commit -m "feat(web): fill blank places from the asset pane and film strip, warn before saving"
```

---

### Task 10: 화면 — 틀로 저장과 설정의 틀 관리

**Files:**
- Create: `src/web/TemplateSave.tsx`, `src/web/TemplateList.tsx`
- Modify: `src/web/WorkFiles.tsx`(메뉴 항목), `src/web/App.tsx`, `src/web/Settings.tsx`, `src/web/app.css`
- Test: `tests/web/templatesave.test.tsx`(새), `tests/web/settings.test.tsx`, `tests/web/workfiles.test.tsx`

**Interfaces:**
- Consumes: Task 8의 api 함수
- Produces: 화면 글(상수)
  - 메뉴 `'틀로 저장…'`, 창 제목 `'틀로 저장'`, 고르기 `'글 남기기'`·`'글 비우기'`(처음엔 비우기)
  - 움짤 알림 `` `움짤 ${n}개는 틀에 들어가지 않습니다` ``, 덮어쓰기 묻기 `'같은 이름의 틀이 있습니다. 바꿀까요?'`, 다 한 알림 `` `틀로 저장했습니다: ${name}` ``
  - 설정 칸 제목 `'틀'`, `'기본 틀'`, 지우기 확인 `'지운 틀은 되돌릴 수 없습니다'`

- [ ] **Step 1: 실패하는 시험을 쓴다**

```tsx
test('작업 파일 메뉴에 틀로 저장…이 있고 창이 열린다', () => {});
test('처음엔 글 비우기, 저장하면 saveTemplate(keepText false)', async () => {});
test('409면 바꿀까요?를 묻고, 예면 replace: true로 다시 보낸다', async () => {});
test('움짤이 있으면 개수를 알린다', () => {});
test('설정: 기본 틀은 단추가 없고, 사용자 틀은 이름 바꾸기·지우기', async () => {});
test('지우기는 확인한 뒤에만 deleteTemplate', async () => {});
```

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `npx vitest run tests/web/templatesave.test.tsx tests/web/settings.test.tsx tests/web/workfiles.test.tsx`
Expected: FAIL

- [ ] **Step 3: 구현한다**
- 이름 칸의 처음 값은 빈 글. 40자 넘으면 저장 단추가 꺼지고 `NAME_RULE`을 보인다.
- 설정의 틀 칸은 회원 칸과 "Claude와 연결" 칸 사이에 둔다(`settings-body` 모양).
- 오류는 `explain(e, ...)`의 지금 방식으로 보인다.

- [ ] **Step 4: 시험이 통과하는지 본다**

Run: `npx vitest run --maxWorkers=4` 그리고 `npm run typecheck`
Expected: PASS

- [ ] **Step 5: 커밋**

```bash
git add src/web tests/web
git commit -m "feat(web): save a story as a template and manage templates in settings"
```

---

### Task 11: 안내 문서와 전체 확인

**Files:**
- Modify: `README.md`(틀과 배치 한 단락, MCP 도구 목록이 있으면 `list_templates`)
- Test: 전체

- [ ] **Step 1: README를 고친다** — 틀로 시작하기·틀로 저장·틀이 놓이는 곳(`~/.club-post-maker/templates`, 이 PC에만)을 3~5줄로.

- [ ] **Step 2: 전체 시험과 타입 검사**

Run: `npm run typecheck` 그리고 `npx vitest run --maxWorkers=4`
Expected: 모두 PASS, 파일 수·시험 수를 보고서에 적는다. `git status`에 baseline 스냅숏 변경이 없다.

- [ ] **Step 3: 화면 확인(R4)** — 임시 vite outDir로 화면을 만들고 `buildApp`을 포트 0에 띄운다(3단계의 `serve.mts` 방식, 임시 `CLUB_POST_MAKER_HOME`, 임시 활동 폴더에 만든 시험 그림만). 확인:
  - 빈 이야기 → 틀로 시작하기 → 회원 둘 → 뼈대
  - 빈 자리에 사진 채우기 → 동그라미 얼굴·파노라마·가지런한 줄·3열 격자 모습
  - 연속 컷 자리 채우기
  - 틀로 저장 → 설정에서 보임
  - 저장 창의 빈 자리 알림
  - 띄운 서버는 그 프로세스 id로 끈다.

- [ ] **Step 4: 커밋**

```bash
git add README.md
git commit -m "docs: templates and the 14 layouts in the README"
```
