# 편집 화면 UI 개선 (시안 A 스튜디오) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 편집 화면·활동 목록·설정·저장 대화 상자를 설계 문서의 시안 A(어두운 도구 면, 고른 것 위의 도구 띠, 미니맵, 확대·축소) 모습으로 바꾼다.

**Architecture:** 바뀌는 것은 `src/web`뿐이다. 이야기 문서·명령·서버·`src/render`는 그대로 두고, 명령을 내는 화면 장치를 바꾼다. 먼저 바탕(색 변수, 글꼴, 아이콘, 공통 단추)을 바꾸고, 편집 화면의 틀 → 자료 칸 → 작업 면(확대·축소, 손잡이) → 미니맵 → 도구 띠와 판 → 글자 손잡이 → 다른 화면 순서로 옮긴다. 작업마다 테스트가 통과하는 상태로 끝낸다.

**Tech Stack:** React 19, TypeScript, Vite, vitest + jsdom + @testing-library/react, CSS(변수). 새 실행 의존성 없음.

**Spec:** `docs/superpowers/specs/2026-12-12-editor-ui-redesign-design.md` (그림 `2026-12-12-ui-studio-mock.png`)

## Global Constraints

- `src/core`, `src/server`, `src/render`는 고치지 않는다. 새 API를 만들지 않는다.
- 실행 중 인터넷을 쓰지 않는다. 글꼴(Pretendard 가변 woff2 + OFL 문서)과 아이콘(SVG)은 저장소에 넣는다.
- 확대·축소는 `.paper`를 CSS `transform: scale()`로 줄이는 것뿐이다. 종이는 언제나 `story.width`(1200) 폭으로 그린다.
- 남기는 이름: `.paper`, `section[data-block-type]`, `figure[data-item-id]`, 대화 상자 이름 `긴 이미지로 저장`, 단추 `저장`, 목록 `저장한 파일`, 손잡이 이름 `n번째 블록, 끌어서 순서 바꾸기`, 글자 손잡이 이름 `글자 "…", 끌어서 옮기기`, 빈 이야기 문장.
- 색은 `tokens.css`의 변수만 쓴다: `--chrome #1B2321`, `--panel #232D2A`, `--raise #2E3936`, `--edge #3A4743`, `--text #EEF2F0`, `--text-dim #9AA8A3`, `--canvas #E4E6E3`, `--paper #FFFFFF`, `--go #43B075`(위의 글자 `--on-go #08130D`), `--pick #3F83F8`, `--danger #E5534B`. 주황은 화면 장치에 쓰지 않는다.
- 그림자는 두 가지: `--shadow-paper: 0 1px 2px rgba(20,30,26,.12), 0 12px 32px rgba(20,30,26,.14)`, `--shadow-float: 0 8px 24px rgba(0,0,0,.28)`.
- 글자 크기 11.5 / 13 / 14 / 15 / 20px. 모서리: 단추·입력 8px, 뜨는 띠·판 12px, 자료 사진 5px. 종이와 종이 안 사진은 각지다.
- 아이콘만 있는 단추에는 `aria-label`과 `title`을 붙인다. 브라우저 기본 모양의 `select`, `input[type=range]`, 라디오, 체크 상자를 화면에 드러내지 않는다.
- 움직임은 설계 문서 6절의 목록대로 넣는다(2026-12-12 사용자 요청으로 늘림): 화면·칸이 바뀔 때 나타나는 움직임, 누르기·고르기·열고 닫기의 답하는 움직임. 빠르기 변수 `--t-fast 120ms`, `--t-mid 200ms`, `--t-slow 280ms`, `--ease-out: cubic-bezier(0.2, 0.7, 0.2, 1)`. `prefers-reduced-motion`이면 자리 움직임을 끄고 80ms 흐림만 남긴다. 움직임을 기다려야 하는 조작은 없다. 각 작업의 CSS에 그 화면의 움직임을 함께 넣고, Task 11에서 화면을 보며 맞춘다.
- 문구: 하는 일을 그대로, 오류는 한 문장, 사과하지 않는다. 영문 대문자 꼬리표·가운뎃점 정보 줄·화살표 꼬리 금지.
- 테스트를 지워서 통과시키지 않는다. 옛 테스트가 지키던 행동을 새 화면에서 다시 확인한다.
- 작업마다 `npx vitest run`과 `npm run typecheck`가 통과한 뒤 커밋한다. 원격에 올리지 않는다.

## Review Focus

1. 배율 25%나 100%에서, 또는 고른 블록이 작업 면의 위·아래 끝에 걸쳐 있을 때 → 도구 띠가 작업 면 밖으로 나가거나 가려지지 않는다. Task 6 `bar flips below when there is no room above`, `bar stays inside the stage`.
2. 자유 글자의 크기나 기울기를 손잡이로 키워 사진 밖으로 나가게 될 때 → 같은 명령에서 자리가 안쪽으로 당겨지고 기울기는 ±45에서 멈춘다. Task 7 `resize near the edge pulls the centre in`, `rotate stops at 45`.
3. 찍은 시각이 없는 사진(카카오톡 사본)과 영상이 섞인 폴더 → 자료 칸이 깨지지 않고, 시각 없는 것은 맨 끝의 `시간 모름` 묶음에 모인다. Task 3 `assets without takenAt go last`.
4. 블록 60개짜리 긴 이야기 → 미니맵이 자기 높이를 넘어도 틀이 따라가고, 미니맵을 눌러 맨 끝까지 갈 수 있다. Task 5 `a story taller than the minimap scrolls with the view`.
5. 판(제목)이 열린 채 다른 블록을 누르거나 Esc·Delete를 누를 때 → 입력 중인 글은 먼저 보내지고, Esc는 판 → 고른 것 순서로 닫히며, 글 칸에서의 Delete는 블록을 지우지 않는다. Task 6 `Escape closes the panel first`, `Delete inside the title field does not remove the block`.

---

## File Structure

```
src/web/tokens.css        색·글꼴·크기·그림자 변수(전부 새로)
src/web/app.css           화면별로 다시 쓴다(공통 단추 → 편집 화면 → 자료 → 작업 면 → 띠·판 → 다른 화면)
src/web/fonts/            PretendardVariable.woff2, Pretendard-LICENSE.txt 추가(SUIT는 남긴다: 대신 글꼴)
src/web/Icon.tsx          새 파일. 선 아이콘 한 벌
src/web/App.tsx           편집 화면의 틀(머리줄, 아이콘 띠, 자료 칸, 작업 면, 미니맵)
src/web/assetGroups.ts    새 파일. 시간대 나누기, 거르기
src/web/AssetPane.tsx     시간대 묶음, 거르기, 제 비율, 고른 수 띠
src/web/useZoom.ts        새 파일. 배율 상태와 단축키
src/web/ZoomBar.tsx       새 파일. − 47% + 폭에 맞추기
src/web/BlockHandles.tsx  새 파일(YardRail.tsx를 대신). ⋮⋮ 손잡이와 끌어 옮기기
src/web/Minimap.tsx       새 파일. 전체 그림, 틀, 눈금, 전체 길이
src/web/StoryPane.tsx     배율을 밖에서 받고, 손잡이·⊕·도구 띠를 얹는다
src/web/fields.ts         새 파일. useDraft, withMember, 색·크기 상수(Inspector.tsx에서 옮김)
src/web/Toolbar.tsx       새 파일(Inspector.tsx를 대신). 고른 것 위의 띠
src/web/TitlePanel.tsx    새 파일. 제목 판(글, 회원 딱지, 색, 크기, 글로 내리기)
src/web/LabelLayer.tsx    크기·돌리기 손잡이 추가
src/web/ActivityPicker.tsx 카드 격자
src/web/Setup.tsx         가운데 판, 가로 단계, 경로 조각, 회원 딱지, 로고 두 바탕
src/web/ExportDialog.tsx  미리 보기 + 설정, 단추 묶음, 스위치, 경로 복사
지움: src/web/Inspector.tsx, src/web/YardRail.tsx (Task 6, Task 4 끝에)
tests/web/*               화면이 바뀌는 만큼 고친다(아래 작업별)
```

---

### Task 1: 바탕 — 색 변수, 글꼴, 아이콘, 공통 단추

**Files:**
- Modify: `src/web/tokens.css`, `src/web/app.css`(공통 부분), `README.md`(글꼴 절)
- Create: `src/web/Icon.tsx`, `src/web/fonts/PretendardVariable.woff2`, `src/web/fonts/Pretendard-LICENSE.txt`
- Test: `tests/web/icon.test.tsx`

**Interfaces:**
- Produces:

```ts
// Icon.tsx
export type IconName = 'back' | 'image' | 'video' | 'type' | 'gear' | 'undo' | 'redo' | 'download' | 'plus' | 'minus' | 'grip'
  | 'trash' | 'check' | 'user' | 'title' | 'fit' | 'folder' | 'copy' | 'close' | 'chevron' | 'rotate' | 'layers'
  | 'layout-auto' | 'layout-row' | 'layout-column' | 'layout-bigTop' | 'layout-grid' | 'layout-half';
export function Icon(props: { name: IconName; size?: number }): React.JSX.Element; // svg aria-hidden, stroke currentColor 1.7
```

CSS 클래스(뒤 작업이 쓴다): `.btn`(글자 단추), `.btn-go`(주요), `.btn-ghost`(도구 면 위 조용한 단추), `.icon-btn`(36×36), `.seg`(단추 묶음, 안의 `button[aria-pressed=true]`가 고른 것), `.chip`(딱지, `aria-pressed`), `.switch`(체크 상자를 감춘 스위치), `.float`(뜨는 띠·판의 바탕과 그림자), `.field`(입력 칸), `.num`(고정폭 숫자), `.sr-only`.
옛 변수(`--fog`, `--ink`, `--fairway`, `--blue-tee`, `--red-tee`, `--font-display` 등)는 `tokens.css`에서 지우고, 이 작업에서 `app.css`의 쓰임을 새 변수로 바꿔 화면이 깨지지 않게 한다(모양은 뒤 작업에서 다듬는다).

- [ ] **Step 1: 실패하는 테스트**

```tsx
test('Icon draws an aria-hidden svg of the asked size', () => {
  const { container } = render(<Icon name="trash" size={20} />);
  const svg = container.querySelector('svg')!;
  expect(svg.getAttribute('aria-hidden')).toBe('true');
  expect(svg.getAttribute('width')).toBe('20');
});
test('every layout kind has an icon', () => {
  for (const k of ['auto', 'row', 'column', 'bigTop', 'grid', 'half'] as const) {
    const { container } = render(<Icon name={`layout-${k}`} />);
    expect(container.querySelector('svg')!.childElementCount).toBeGreaterThan(0);
  }
});
```

- [ ] **Step 2:** `npx vitest run tests/web/icon.test.tsx` → FAIL (모듈 없음)
- [ ] **Step 3:** `Icon.tsx` 구현(경로는 `.superpowers/ui-compare/mock/shared.js`의 것을 옮기고 없는 것은 같은 굵기로 그린다). 글꼴: `npm install --no-save pretendard` 뒤 `node_modules/pretendard/dist/web/variable/woff2/PretendardVariable.woff2`와 `LICENSE`를 `src/web/fonts/`로 복사. `tokens.css`: `@font-face 'Pretendard Variable'`(weight 100 900), `--font: 'Pretendard Variable', 'SUIT', 'Malgun Gothic', sans-serif`, Global Constraints의 변수. `app.css` 공통 클래스.
- [ ] **Step 4:** `npx vitest run && npm run typecheck` → PASS
- [ ] **Step 5:** README 글꼴 절 고침. 커밋 `feat(web): studio tokens, Pretendard, icon set, base controls`

### Task 2: 편집 화면의 틀

**Files:**
- Modify: `src/web/App.tsx`, `src/web/useStory.ts`, `src/web/app.css`
- Test: `tests/web/editor.test.tsx`, `tests/web/exportdialog.test.tsx`(Editor save button), `tests/web/storypane.test.tsx`(Editor with useStory)

**Interfaces:**
- Produces: `useStory`가 `busy: boolean`(보낸 명령이 답을 기다리는 중)을 더 돌려준다. `Editor`의 DOM: `header.bar`(‹ `aria-label="활동 목록"`, `h1` 활동 이름, `p[role=status].save-state`, 되돌리기·다시 하기 `aria-label`, `긴 이미지로 저장`), `nav.rail`(`자료` `aria-pressed`, `글`, `설정`), `aside.assets`(자료 칸; 닫히면 그리지 않는다), `main.stage[data-slot=story][aria-label=이야기]`. 오른쪽 `aside.col-settings`는 이 작업에서는 임시로 남긴다(Task 6에서 지운다: Inspector를 `main.stage` 위에 겹친 임시 칸으로 둔다).
- `Editor`가 `writeRequest: number` 상태를 두고 `글`을 누르면 올린다 → `StoryPane`의 새 prop `writeKey?: number`(바뀌면 고른 블록 아래, 없으면 끝에 `TextEntry`를 연다).

- [ ] **Step 1: 실패하는 테스트** (`editor.test.tsx`에 더한다)

```tsx
test('the header shows the save state: saved, then saving while a command is out', async () => { /* role=status가 '모두 저장됨' → run 중 '저장하는 중' → 다시 '모두 저장됨' */ });
test('a failed command puts its sentence in the header status', async () => { /* api.command reject → status에 서버 문장, role=alert */ });
test('자료 toggles the asset panel', async () => { /* 누르면 aside.assets 사라지고 aria-pressed=false */ });
test('글 opens a text entry after the selected block, or at the end when nothing is selected', async () => { /* '넣을 글' 입력 칸이 뜨고 Ctrl+Enter로 insertText at = 고른 블록 index+1 */ });
test('undo and redo buttons call the api', async () => {});
```

- [ ] **Step 2:** 실패 확인
- [ ] **Step 3:** 구현. 머리줄 날짜는 `splitActivityName`으로 나눠 흐리게. `설정`은 띠 맨 아래. 옛 `.editor-*`, `.col-*` CSS를 새 틀로 바꾼다.
- [ ] **Step 4:** 옛 테스트 가운데 "활동 목록"/"설정" 글자 단추를 찾던 것을 `getByRole('button', { name })`으로 맞춘다. 전체 PASS
- [ ] **Step 5:** 커밋 `feat(web): editor shell with dark bar, icon rail and save state`

### Task 3: 자료 칸

**Files:**
- Create: `src/web/assetGroups.ts`
- Modify: `src/web/AssetPane.tsx`, `src/web/App.tsx`, `src/web/app.css`
- Test: `tests/web/assetgroups.test.ts`, `tests/web/assetpane.test.tsx`

**Interfaces:**
- Produces:

```ts
// assetGroups.ts
export type AssetFilter = 'all' | 'photo' | 'video' | 'unused';
export type AssetGroup = { key: string; startAt: number | null; assets: AssetInfo[] }; // startAt null = 시간 모름
/** takenAt 순서 그대로, 앞 자료와 GAP_MS(core/arrange) 넘게 떨어지면 새 묶음. takenAt이 없는 것은 맨 끝 한 묶음. */
export function groupByTime(assets: AssetInfo[]): AssetGroup[];
export function groupTitle(startAt: number | null): string;   // '오전 8:40' | '시간 모름'
export function groupNote(assets: AssetInfo[]): string;       // '사진 5장, 영상 2개' | '사진 3장' | '영상 1개'
// AssetPane props에 더함
onInsert?(refs: AssetRef[]): void; // "묶음으로 넣기", "이야기 끝에 넣기"
```

`App.tsx`의 `onInsert`: `toPhotoInputs` 뒤 `run({ type: 'insertPhotos', at: <로고 앞 블록 수>, photos })`, 그리고 `placed()`.

- [ ] **Step 1: 실패하는 테스트**

```ts
test('a gap over ten minutes starts a new group; videos join by time', () => { /* 07:02,07:04 | 08:40,08:45(video),08:46 → 2 groups, sizes 2 and 3 */ });
test('assets without takenAt go last', () => { /* startAt null 묶음이 마지막, groupTitle(null) === '시간 모름' */ });
test('groupTitle and groupNote', () => { expect(groupTitle(new Date(2026,4,24,8,40).getTime())).toBe('오전 8:40'); expect(groupNote([p,p,v])).toBe('사진 2장, 영상 1개'); });
```
```tsx
test('photos keep their own aspect ratio', () => { /* 1600x900 타일의 style.aspectRatio가 16/9 값 */ });
test('used photos carry a check and still read as 사용됨', () => { /* aria-label에 ', 사용됨', '사용됨' 글자 노드는 없음 */ });
test('filters: 안 쓴 것 hides used photos; 영상 shows only videos', async () => {});
test('묶음으로 넣기 sends the unused photos of that group and is disabled when none are left', async () => {});
test('picking photos shows "2장 골랐습니다" with 이야기 끝에 넣기', async () => {});
test('a video tile tells that cuts come in the next stage when pressed', async () => { /* role=status '영상 컷은 다음 단계에서 넣을 수 있습니다' */ });
```
옛 테스트 `videos are listed but disabled with "다음 단계에서 지원"`은 마지막 것으로 바꾸고, 방향키 이동은 "←/→로 앞뒤 타일"로 고친다(↑/↓는 줄이 고르지 않으므로 뺀다).

- [ ] **Step 2~4:** 실패 확인 → 구현(타일 높이 92px, `aspect-ratio: w / h`, 영상은 정사각형 어두운 칸) → PASS
- [ ] **Step 5:** 커밋 `feat(web): asset panel grouped by time with filters and true ratios`

### Task 4: 작업 면 — 확대·축소, 블록 손잡이, ⊕

**Files:**
- Create: `src/web/useZoom.ts`, `src/web/ZoomBar.tsx`, `src/web/BlockHandles.tsx`
- Modify: `src/web/StoryPane.tsx`, `src/web/App.tsx`, `src/web/app.css`
- Delete: `src/web/YardRail.tsx`, `tests/web/yardrail.test.tsx`(행동은 `blockhandles.test.tsx`로 옮긴다)
- Test: `tests/web/zoom.test.tsx`, `tests/web/blockhandles.test.tsx`, `tests/web/storypane.test.tsx`

**Interfaces:**
- Produces:

```ts
// useZoom.ts
export const ZOOM = { min: 0.25, max: 1, step: 0.05 } as const;
export function fitZoom(stageWidth: number, storyWidth: number): number; // 종이가 작업 면의 절반: clamp(round5(stageWidth * 0.5 / storyWidth))
export function useZoom(activity: string, stageWidth: number, storyWidth: number): { zoom: number; set(z: number): void; in(): void; out(): void; fit(): void };
// localStorage 'club-post-maker.zoom.<activity>'. 없으면 fitZoom. Ctrl+휠, Ctrl+'+'/'-'/'0'(0 = fit)을 document에서 듣는다(글 칸 안에서도).
// ZoomBar.tsx
export function ZoomBar(props: { zoom: number; onIn(): void; onOut(): void; onFit(): void }): React.JSX.Element; // 단추 이름 '축소', '확대', '폭에 맞추기', 가운데 '47%'
// BlockHandles.tsx (YardRail의 끌기 논리를 옮긴다. nearestBoundary도 여기서 export)
export function BlockHandles(props: { blockTops: number[]; blockHeights: number[]; end: number; scale: number; selectedIndex: number | null; hoverIndex: number | null;
  onSelect(i: number): void; onMove(from: number, to: number): void; onDragTarget(b: number | null): void }): React.JSX.Element;
// StoryPane props: scale: number (밖에서 준다. frameWidth로 계산하던 것을 없앤다), writeKey?: number, onGeometry?(g: { total: number; blockTops: number[] }): void
```

손잡이는 종이 왼쪽 바깥 34px에, 마우스가 그 블록 위에 있거나 고른 블록일 때만 보인다(초점이 가면 보인다). 스크롤 주체는 `main.stage`(자동 굴리기가 `.col` 대신 `.stage`를 찾는다). 고른 블록의 아래 가운데에 `⊕`(`aria-label="아래에 글 넣기"`) → `setEntry({ kind: 'insert', at: selectedIndex + 1 })`.

- [ ] **Step 1: 실패하는 테스트**

```tsx
test('fitZoom makes the paper half the stage: 1064 wide stage, 1200 story → 0.45', () => { expect(fitZoom(1064, 1200)).toBe(0.45); });
test('fitZoom stays within 25% and 100%', () => { expect(fitZoom(200, 1200)).toBe(0.25); expect(fitZoom(4000, 1200)).toBe(1); });
test('zoom is remembered per activity', () => {});
test('Ctrl+wheel and Ctrl+plus change the zoom by one step; Ctrl+0 fits', () => {});
test('the paper is scaled by the zoom and keeps the story width', () => { /* .paper style.width 1200px, transform scale(0.45) */ });
test('one handle per block named "n번째 블록, 끌어서 순서 바꾸기"', () => {});
test('a drag whose trailing click never comes does not swallow the next click', () => { /* yardrail 테스트에서 옮김 */ });
test('⊕ under the selected block opens a text entry below it', async () => {});
```

- [ ] **Step 2~4:** 실패 확인 → 구현 → `storypane.test.tsx`의 옛 호출에 `scale={1}`을 더해 PASS
- [ ] **Step 5:** 커밋 `feat(web): zoomable stage, block handles beside the paper`

### Task 5: 미니맵

**Files:**
- Create: `src/web/Minimap.tsx`
- Modify: `src/web/App.tsx`, `src/web/StoryPane.tsx`(shown 이야기를 `onShown?(s: Story)`로 올린다), `src/web/app.css`
- Test: `tests/web/minimap.test.tsx`

**Interfaces:**
- Consumes: Task 4의 `onGeometry`.
- Produces:

```ts
export const MINI_WIDTH = 56;
export function miniTicks(total: number): { y: number; label: string }[]; // 1000마다: 1000→'1,000' … (0은 없다)
export function Minimap(props: { story: Story; ctx: RenderCtx /* urlFor는 320 사본 */; total: number;
  view: { top: number; height: number } /* 이미지 px */; onJump(imageY: number): void }): React.JSX.Element;
// aria-label '전체 보기', 맨 아래 '4,870px'. 그림은 StoryView를 width story.width로 그려 scale(56/width).
```

`App.tsx`가 `main.stage`의 `scrollTop`/`clientHeight`와 배율로 `view`를 계산하고, `onJump(y)`는 `stage.scrollTop = y * zoom - clientHeight / 2`. 미니맵 높이가 칸을 넘으면 틀이 보이도록 미니맵 칸의 `scrollTop`을 맞춘다.

- [ ] **Step 1: 실패하는 테스트**

```tsx
test('miniTicks: 2,400 → 1,000 and 2,000', () => { expect(miniTicks(2400)).toEqual([{ y: 1000, label: '1,000' }, { y: 2000, label: '2,000' }]); });
test('shows the total as "4,870px"', () => {});
test('the view frame sits at view.top and view.height scaled to the minimap', () => { /* total 4000, view {1000, 800} → top 14px, height 11.2px */ });
test('pressing the minimap jumps to that image y', () => { /* clientY로 계산한 y가 onJump로 */ });
test('a story taller than the minimap scrolls with the view', () => {});
```

- [ ] **Step 2~5:** 실패 확인 → 구현 → PASS → 커밋 `feat(web): minimap of the whole image replaces the yard rail`

### Task 6: 도구 띠와 제목 판 (Inspector를 대신한다)

**Files:**
- Create: `src/web/fields.ts`, `src/web/Toolbar.tsx`, `src/web/TitlePanel.tsx`
- Modify: `src/web/StoryPane.tsx`, `src/web/App.tsx`, `src/web/app.css`
- Delete: `src/web/Inspector.tsx`
- Test: `tests/web/toolbar.test.tsx`(`inspector.test.tsx`의 `describe('Inspector')`를 옮긴다), `tests/web/inspector.test.tsx`는 `tests/web/overlays.test.tsx`로 이름을 바꿔 `overlays on the paper`만 남긴다

**Interfaces:**
- Produces:

```ts
// fields.ts (Inspector.tsx에서 옮긴다)
export const TITLE_COLORS, LABEL_COLORS, TITLE_SIZE, LABEL_SIZE, TILT, NEW_LABEL, LAYOUTS;
export const SIZE_STEPS = [{ name: '작게', value: 26 }, { name: '보통', value: 34 }, { name: '크게', value: 48 }] as const;
export function withMember(text: string, member: string, members: string[]): string;
export function useDraft(value: string, onCommit: (text: string) => boolean | void): { draft: string; setDraft(v: string): void; commit(v: string): void; reset(): void };
/** 띠의 자리: 고른 상자(화면 px, 작업 면 기준) 위 8px. 위에 자리가 없으면 아래. 좌우는 작업 면 안으로 당긴다. */
export function barPosition(box: { left: number; top: number; width: number; height: number }, bar: { width: number; height: number },
  stage: { width: number; scrollTop: number; height: number }): { left: number; top: number; below: boolean };
// Toolbar.tsx
export function Toolbar(props: { story: Story; selected: NonNullable<Selection>; members: string[]; assets: Map<string, AssetInfo>;
  run(cmd: Command): Promise<void>; onSelect(s: Selection): void; onPreview(cmd: Command | null): void }): React.JSX.Element | null;
// role="toolbar" aria-label: '사진 묶음 도구' | '사진 도구' | '글자 도구' | '글 도구'
// TitlePanel.tsx
export function TitlePanel(props: { legend: '묶음 제목' | '사진 제목'; overlay: Overlay | undefined; members: string[]; focus: 'text' | 'members';
  canLower: boolean; onCommit(t: Overlay | null): void; onPreview(t: Overlay | null): void; onLower(): void; onClose(): void }): React.JSX.Element; // role="dialog" aria-label=legend
```

띠의 내용은 설계 문서 4.7의 표 그대로. 배치 단추는 `aria-label`이 이름(자동, 한 줄, 쌓기, 큰 사진+아래, 격자, 절반), `aria-pressed`. 자동일 때 풀린 배치 단추에 `data-resolved="true"`. 회원 딱지는 `.chip` 단추(이름 그대로). 크기는 `.seg` 세 단추 + `input[type=number]`(범위 밖은 범위 끝으로). 자유 글자 띠의 글 칸 이름 `글자 내용`, "글자 추가" 뒤 그 칸이 선택된 채 초점(옛 행동 그대로).
`StoryPane`이 `Toolbar`를 `.paper-box` 밖 `.stage` 기준 겹침으로 그린다. `App.tsx`에서 `aside.col-settings`를 지운다.
키보드: 블록을 고른 뒤 Tab이 띠의 첫 단추로 간다(띠를 고른 표시 바로 뒤 DOM 순서에 둔다). Esc: 판이 열려 있으면 판만 닫고 초점을 `제목` 단추로, 아니면 고른 것을 푼다. `StoryPane`의 document keydown은 띠·판 안의 글 칸에서는 지금처럼 `isTextField`로 빠진다.

- [ ] **Step 1: 실패하는 테스트** — 옛 Inspector 테스트 8개를 새 화면의 말로 옮긴다(이름은 그대로 두되 "지우기"는 `aria-label`로 찾는다):

```tsx
test('picking a member prefixes the title once', ...);                 // 제목 판의 딱지 'Theo' → setTitle 'Theo : …', 두 번 눌러도 한 번
test('layout buttons run setLayout', ...);
test('"사진 위에 얹기" is offered only when previous block is photos', ...);
test('clearing the title text runs setTitle null', ...);
test('a photo title commits once on Enter with the itemId; colour and size keep the rest', ...);
test('"글자 추가" adds the default label at the centre, then selects it with its text ready to type over', ...);
test('label settings: text on Enter, colour and size steps, 지우기', ...); // 크게 → updateLabel { size: 48 }
test('지우기 removes the selected block or photo; nothing selected shows no bar', ...);
// 새로
test('size steps 작게 보통 크게 send 26, 34, 48; the number field clamps to 20..80 for titles', ...);
test('auto layout marks the resolved layout button', ...);
test('barPosition: bar flips below when there is no room above', () => { expect(barPosition({ left: 100, top: 10, width: 400, height: 300 }, { width: 380, height: 44 }, { width: 900, scrollTop: 0, height: 700 })).toMatchObject({ below: true, top: 318 }); });
test('barPosition: bar stays inside the stage', () => { /* left가 0보다 작아지지 않고 width - bar.width를 넘지 않는다 */ });
test('Escape closes the panel first', ...);
test('Delete inside the title field does not remove the block', ...);
```

- [ ] **Step 2~4:** 실패 확인 → 구현 → PASS
- [ ] **Step 5:** 커밋 `feat(web): floating toolbar and title panel replace the settings column`

### Task 7: 자유 글자의 크기·돌리기 손잡이

**Files:**
- Modify: `src/web/LabelLayer.tsx`, `src/web/StoryPane.tsx`, `src/web/app.css`
- Test: `tests/web/overlays.test.tsx`

**Interfaces:**
- Produces: `LabelLayer`의 `onPreview`/`onCommit`이 자리만이 아니라 `Partial<Pick<Label, 'x' | 'y' | 'size' | 'rotate'>>`를 준다. 고른 글자에만 모서리 손잡이 넷(`aria-label="글자 크기 바꾸기"`)과 위쪽 돌리기 손잡이(`aria-label="글자 기울이기"`).

```ts
/** 크기: 가운데에서 포인터까지의 거리 비율로 size를 곱한다. LABEL_SIZE 안으로 자르고 정수로. */
export function resizedLabel(start: { size: number }, startDist: number, dist: number): number;
/** 기울기: 가운데→포인터 각도의 변화만큼. TILT(-45..45) 안으로 자르고 정수로. */
export function rotatedLabel(start: { rotate: number }, startAngleDeg: number, angleDeg: number): number;
```

크기·기울기가 바뀌면 잰 상자를 같은 비율로 키워(`size` 비율) `clampLabelCenter`로 가운데를 다시 잡아 같은 patch에 넣는다. `[` / `]` 키: 고른 글자의 기울기 ∓1(화살표 이동과 같은 400ms 모아 보내기).

- [ ] **Step 1: 실패하는 테스트**

```tsx
test('resizedLabel scales by the distance ratio and clamps to 20..96', () => { expect(resizedLabel({ size: 34 }, 100, 200)).toBe(68); expect(resizedLabel({ size: 34 }, 100, 1000)).toBe(96); expect(resizedLabel({ size: 34 }, 100, 10)).toBe(20); });
test('rotate stops at 45', () => { expect(rotatedLabel({ rotate: -12 }, 0, 90)).toBe(45); expect(rotatedLabel({ rotate: -12 }, 0, -90)).toBe(-45); });
test('dragging a corner handle previews, then commits one updateLabel with size', ...);
test('resize near the edge pulls the centre in', ...); // 사진 오른쪽 끝의 글자를 키우면 patch.x가 줄어든다
test('] tilts the selected label by one degree and sends one updateLabel after a pause', ...);
```

- [ ] **Step 2~5:** 실패 확인 → 구현 → PASS → 커밋 `feat(web): resize and rotate handles on free labels`

### Task 8: 활동 목록

**Files:** Modify `src/web/ActivityPicker.tsx`, `src/web/app.css` · Test `tests/web/activitypicker.test.tsx`(새로)

**Interfaces:** props는 그대로. 머리줄(`header.bar`: 동호회 이름 `h1` `title=전체 경로`, 설정 아이콘 단추 `aria-label="설정"`), 카드 격자 `ul.cards`, 카드 단추의 읽는 이름은 `"2026. 5. 24. 베르힐 영종 CC, 만드는 중"` 꼴. 상태 글자: `아직 시작 안 함` / `만드는 중`(`hasStory`).

- [ ] **Step 1:** 테스트

```tsx
test('each activity is a card with date, place and state', async () => { /* hasStory true → '만드는 중', false → '아직 시작 안 함' */ });
test('the folder path is not printed, only kept as the title of the club name', async () => {});
test('picking a card calls onPick with the folder name', async () => {});
test('an empty club folder says so in one sentence', async () => {});
```
- [ ] **Step 2~5:** 실패 확인 → 구현 → PASS → 커밋 `feat(web): activity list as cards`

### Task 9: 처음 설정과 설정

**Files:** Modify `src/web/Setup.tsx`, `src/web/app.css` · Test `tests/web/setup.test.tsx`(새로)

**Interfaces:** props와 단계·건너뛰기 규칙은 그대로.

```ts
export function pathCrumbs(p: string): { label: string; path: string }[]; // 'C:\\동호회\\골프' → [{C:, 'C:\\'}, {동호회, 'C:\\동호회'}, {골프, …}]
export function addMembers(current: string[], typed: string): string[];  // 줄·쉼표로 나눠 다듬고, 이미 있는 이름은 더하지 않는다
```
회원 칸: `input[aria-label="회원 이름 더하기"]`에서 Enter → 딱지, 붙여 넣기는 줄마다. 딱지의 × 단추 `aria-label="Theo 빼기"`. 저장은 지금처럼 `저장하고 다음`/`저장`을 눌러 `api.setMembers`. 단계 표시는 `ol[aria-label="설정 단계"]`의 단추 셋(`aria-current="step"`). 로고: 흰 바탕·어두운 바탕 두 칸.

- [ ] **Step 1:** 테스트

```tsx
test('pathCrumbs splits a Windows path into pressable parts', () => { expect(pathCrumbs('C:\\동호회\\골프').map((c) => c.label)).toEqual(['C:', '동호회', '골프']); });
test('addMembers splits lines, trims, and skips names already there', () => { expect(addMembers(['Theo'], ' Eaton \nTheo\n김민수')).toEqual(['Theo', 'Eaton', '김민수']); });
test('typing a name and Enter makes a chip; × removes it; 저장 sends the list', async () => {});
test('pressing a crumb opens that folder', async () => {});
test('first run walks folder → members → logo, and members can be skipped', async () => {});
```
- [ ] **Step 2~5:** 실패 확인 → 구현 → PASS → 커밋 `feat(web): setup as one centred panel with member chips`

### Task 10: 저장 대화 상자

**Files:** Modify `src/web/ExportDialog.tsx`, `src/web/App.tsx`(미리 보기에 쓸 `story`, `ctx`를 넘긴다), `src/web/app.css` · Test `tests/web/exportdialog.test.tsx`

**Interfaces:** `ExportDialog` props에 `story: Story; ctx: RenderCtx`를 더한다. 왼쪽 `div.export-preview[aria-label="저장될 모습"]`에 `StoryView`를 폭 300으로 줄여 그린다(로고 블록이 없고 `ctx.logoUrl`이 있으면 끝에 로고를 붙여 보이는 것은 `StoryPane`과 같은 규칙 — 그 규칙을 `StoryPane.tsx`에서 `withEndLogo(story, ctx): Story`로 export해 함께 쓴다). 형식은 `.seg`의 두 단추(`aria-pressed`, 이름 `PNG 1.4MB` / `JPG 377KB`), 나누기는 `.switch`(이름 `여러 장으로 나누기`). 저장한 뒤 `경로 복사` 단추 → `navigator.clipboard.writeText(<폴더 경로>)`, 눌린 뒤 `복사했습니다`. 크기 글자는 `1200 × 5,953`처럼 세로에 쉼표(1만 미만에도) — e2e가 쓰는 꼴이 바뀌므로 `tests/e2e/smoke.test.ts`의 기대 문자열을 `toLocaleString('en-US')`로 고친다.

- [ ] **Step 1:** 옛 테스트 13개를 새 조작으로 맞추고 더한다:

```tsx
test('the preview draws the story at 300px wide', ...);
test('경로 복사 writes the folder of the saved file to the clipboard', ...);
test('format is chosen with two pressed-state buttons, not radios', ...);
```
- [ ] **Step 2~5:** 실패 확인 → 구현 → PASS(`npx vitest run` 전체, e2e 포함) → 커밋 `feat(web): export dialog with preview, segmented format and copy path`

### Task 11: 마무리 — 옛 CSS 걷어 내기, 화면으로 확인

**Files:** Modify `src/web/app.css`, `README.md`, `docs/superpowers/plans/2026-12-11-stage1-editor.md`("화면 디자인 방향" 절 머리에 "이 절은 2026-12-12 설계 문서가 대신한다" 한 줄)

- [ ] **Step 1:** `app.css`에서 쓰이지 않는 선택자를 지운다(`grep`으로 `className`에 없는 것). 옛 변수 이름이 남아 있지 않은지 `grep -n "fog\|fairway\|blue-tee\|red-tee\|font-display" src/web` → 없음
- [ ] **Step 2:** `npx tsx scripts/demo-club.ts`로 시험용 폴더를 만들고 임시 `CLUB_POST_MAKER_HOME`으로 띄워 `.superpowers/ui-compare/capture.ts`를 새 화면에 맞게 고쳐 캡처한다. 시안(`2026-12-12-ui-studio-mock.png`)과 나란히 보고 어긋난 곳을 고친다. 창 폭 1280과 1920에서도 본다. 블록 60개 이야기를 API로 만들어 미니맵·확대·축소를 본다. 끝나면 프로세스와 임시 폴더를 정리한다.
- [ ] **Step 3:** 키보드만으로 한 바퀴: 자료 고르기 → 이야기 끝에 넣기 → 블록 고르기 → 띠의 배치 → 제목 판 → Esc → Alt+↓ → 저장 대화 상자 → Esc.
- [ ] **Step 4:** `npx vitest run && npm run typecheck` → PASS
- [ ] **Step 5:** 커밋 `chore(web): remove the old editor styles; docs point to the new design`
