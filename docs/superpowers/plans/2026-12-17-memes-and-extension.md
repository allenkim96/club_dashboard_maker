# 짤 가져오기와 크롬 확장 (5단계) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 캡처한 그림을 Ctrl+V(1부)나 크롬 확장의 끌기(2부)로 이야기의 지금 자리에 짤로 넣고, "최근 짤"에 모은다.

**Architecture:** 짤은 `등록/_도구/짤/`에 놓인 PNG 사진이다. 핵심(`src/core/memes.ts`)이 파일과 이 PC의 보관함을 다루고, 넣기는 지금의 `insertPhotos`·`addPhotosToBlock`에 선택 항목 `layout`을 더해 한 번의 되돌리기로 한다. 확장이 보낸 짤은 서버가 "가장 최근에 쓴 편집 화면"에 SSE로 넘기고, 편집 화면이 넣은 뒤 답한다.

**Tech Stack:** Node 24 + TypeScript ESM, Fastify 5, React 19, sharp, zod 4, Vitest(jsdom, 실제 Chrome/Edge는 playwright-core `channel`), Chrome 확장 Manifest V3(빌드 없는 JS).

**Spec:** `docs/superpowers/specs/2026-12-17-memes-and-extension-design.md` (원래 설계 `docs/superpowers/specs/2026-12-11-club-post-maker-design.md` 4.6)

## Global Constraints

- 쓰는 곳은 이미 정한 곳뿐이다: `<활동 폴더>\등록\_도구\**`, `~/.club-post-maker/**`(또는 `CLUB_POST_MAKER_HOME`). 원본은 읽기만 한다. 쓰기 전에 `assertWritable`(src/core/paths.ts)을 지나거나 `createNewFile`처럼 그 폴더만 쓰는 함수를 쓴다.
- 새 파일은 겹치지 않게 새로 만든다(`wx`, 겹치면 `이름 (2).png`). 덮어쓰지 않는다.
- 서버는 127.0.0.1에서만 듣는다. 확장은 이 PC의 도구(127.0.0.1/localhost, 포트 4300~4320)나 확장 설정에 적은 주소에만 보낸다.
- 인터넷은 이미지 검색 탭을 여는 데만 쓴다. 검색 주소는 정확히: 구글 `https://www.google.com/search?tbm=isch&q=<검색어>`, 네이버 `https://search.naver.com/search.naver?where=image&query=<검색어>` (검색어는 `encodeURIComponent`).
- 짤만을 위한 이야기 명령이나 블록 종류를 만들지 않는다. 짤 하나 넣기는 되돌리기 한 번이다. 이야기 문서의 판(version)은 바뀌지 않는다.
- 짤 파일은 PNG로 받은 그대로 저장한다(크기 줄이기·다시 압축 없음). 한 장 20 MB(`20 * 1024 * 1024` 바이트)까지.
- 화면과 알림의 말은 한국어이고, 이 문구를 그대로 쓴다: `짤을 넣었습니다`, `그림이 너무 큽니다(20 MB까지)`, `그림으로 읽을 수 없습니다`, `최근 짤 목록에 없는 짤입니다`, `열린 활동이 없어 최근 짤에만 넣었습니다`, `도구가 답하지 않았습니다. 최근 짤에는 넣었습니다`, `도구에 넣었습니다: <활동 폴더 이름>`, `도구가 꺼져 있습니다. 도구를 켠 뒤 다시 끌어 주세요.`
- 화면 작업은 `frontend-design:frontend-design` 기준을 따른다. 지금 화면의 말투·토큰(src/web/tokens.css)에 맞춘다.
- 시험은 사용자의 실제 폴더(G:\, Downloads, Documents)나 실제 `~/.club-post-maker`를 읽거나 쓰지 않는다(tests/helpers/setup.ts의 임시 홈, tests/helpers/fixtures.ts의 `makeClub`). 4300 포트와 `dist/web`을 쓰지 않는다(e2e는 임시 outDir + `buildApp` 포트 0). 글꼴이나 실행 파일을 내려받지 않는다.
- 커밋은 `feat/memes-extension` 가지에, 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. 글 문단·글 상자·제목·설정 칸에서 글자를 넣는 중에 Ctrl+V → 짤이 들어가지 않고 그 칸의 붙여넣기가 된다. (Task 4 시험)
2. 같은 그림을 두 번 붙여 넣음 → `등록/_도구/짤/`의 파일은 하나, 최근 짤 줄도 하나(맨 앞으로 올라옴). (Task 1, Task 3 시험)
3. 같은 활동을 두 탭에 열어 둔 채 확장이 보냄 → 가장 최근에 쓴 탭 하나에만 한 번 들어간다. (Task 6, Task 7 시험)
4. 화면 배율 125%·150%에서 끈 부분, 화면 가장자리에 걸친 끌기 → 실제 화소로 잘리고 그림 밖으로 나가지 않는다. (Task 8 시험)
5. 확장 출처(`chrome-extension://<ID>`)로 짤 받기·도구 찾기 말고 다른 주소를 부름 → 403. 다른 출처로 짤 받기를 부름 → 403. (Task 6 시험)

---

## 파일 구조

| 파일 | 맡는 일 |
|---|---|
| `src/core/paths.ts` (고침) | `memesDir(activityDir)` = `<a>/등록/_도구/짤`, `memeLibraryDir()` = `userDir()/짤` |
| `src/core/dropin.ts` (고침) | 이름 다듬기 `cleanStem`과 새 파일 만들기 `createNewFile`을 내보낸다 |
| `src/core/memes.ts` (새) | 짤 저장(활동 + 보관함), 같은 그림 찾기, 보관함 목록·이름 바꾸기·빼기·다시 넣기 |
| `src/core/memeSpot.ts` (새) | "지금 자리" 규칙(설계 6장): 더할 묶음인지, 어디에 넣는지, 보낼 명령 |
| `src/core/library.ts` (고침) | 자료 목록에 `kind: 'meme'`(`listMemes`, `describeMeme`) |
| `src/core/commands.ts` (고침) | `insertPhotos`·`addPhotosToBlock`에 선택 항목 `layout` |
| `src/server/memes.ts` (새) | 짤 주소들(편집 화면용, 보관함, 확장 받기)과 편집 화면 목록 |
| `src/server/extension.ts` (새) | `EXTENSION_ID`, `extensionIdFromKey(key)` |
| `src/server/app.ts` (고침) | 요청 검사에 확장 출처 예외 두 개, 짤 주소 등록, SSE에 편집 화면 이름 |
| `src/web/api.ts` (고침) | 짤 API, `onEvents`, `markActive`, `ackMeme` |
| `src/web/memePaste.ts` (새) | 클립보드에서 그림 꺼내기, PNG로 바꾸기 |
| `src/web/MemePanel.tsx` (새) | 자료 칸의 "짤 찾기"와 "최근 짤" |
| `src/web/App.tsx`, `StoryPane.tsx`, `AssetPane.tsx` (고침) | 붙여넣기, 짤 넣기, 편집 화면 알림, 끌어 넣기 |
| `src/mcp/format.ts`, `src/mcp/assetTools.ts`, `src/core/batch.ts`, `src/server/claude.ts` (고침) | `meme` 종류를 `짤`로 보이고 사진처럼 쓰게 함 |
| `extension/` (새) | 확장: `manifest.json`, `background.js`, `overlay.js`, `options.html`·`options.js`, `lib/crop.js`·`lib/term.js`·`lib/tool.js`와 각 `.d.ts` |
| `README.md` (고침) | 짤 넣기와 확장 불러오기 |

---

### Task 1: 짤 저장과 최근 짤 보관함 (핵심)

**Files:**
- Modify: `src/core/paths.ts`, `src/core/dropin.ts`, `src/core/library.ts`, `src/mcp/format.ts`, `src/mcp/assetTools.ts`, `src/core/batch.ts`, `src/server/claude.ts`
- Create: `src/core/memes.ts`
- Test: `tests/core/memes.test.ts`, `tests/core/library.test.ts`(있으면 더하고 없으면 새로), `tests/mcp/format.test.ts`(있는 것에 더함)

**Interfaces:**
- Produces (paths.ts): `memesDir(activityDir: string): string`, `memeLibraryDir(): string`
- Produces (dropin.ts, 지금 동작 그대로 내보내기만): `cleanStem(raw: string, fallback: string): string` (dropFileName의 이름 부분 규칙: 금지 문자 `_`, 끝 점·공백 제거, `STEM_MAX` 120자, 예약 이름 `_`), `createNewFile(dir: string, stem: string, ext: string): Promise<{ abs: string; handle: fs.FileHandle }>`. `dropFileName`은 `cleanStem(…, '사진')`을 쓰게 바꾼다.
- Produces (memes.ts):
  ```ts
  export const MEME_MAX_BYTES = 20 * 1024 * 1024;
  export const MEME_NOT_IMAGE = '그림으로 읽을 수 없습니다';
  export const MEME_TOO_BIG = '그림이 너무 큽니다(20 MB까지)';
  export const MEME_GONE = '최근 짤 목록에 없는 짤입니다';
  export const MEME_NAME_BAD = '이름을 1~120자로 적어 주세요';
  export type LibraryMeme = { id: string; name: string; width: number; height: number; bytes: number; addedAt: number; usedAt: number };
  export function memeStem(raw: string): string;                       // cleanStem(raw, '짤')
  export async function saveMeme(png: Buffer, rawName: string, activityDir: string | null, now?: () => number): Promise<{ meme: LibraryMeme; rel: string | null }>;
  export async function listLibrary(): Promise<LibraryMeme[]>;          // usedAt 큰 것부터
  export async function libraryMemePath(id: string): Promise<string>;   // 없으면 RefusedError(404, MEME_GONE)
  export async function renameLibraryMeme(id: string, name: string): Promise<LibraryMeme>;
  export async function removeLibraryMeme(id: string): Promise<void>;
  export async function placeFromLibrary(id: string, activityDir: string, now?: () => number): Promise<{ meme: LibraryMeme; rel: string }>;
  ```
  - `rel`은 활동 폴더 기준 `'/'` 경로: `등록/_도구/짤/<이름>.png`.
  - `id`는 내용 sha1의 앞 16자. 보관함 그림은 `memeLibraryDir()/<id>.png`, 목록은 `memeLibraryDir()/목록.json` = `{ version: 1, items: Array<LibraryMeme & { hash: string }> }`.
- Produces (library.ts): `AssetInfo['kind']`에 `'meme'`. `listMemes(activityDir): Promise<AssetInfo[]>`(`listCuts`와 같은 모양, `.png`, `takenAt: null`), `describeMeme(activityDir: string, rel: string): Promise<AssetInfo | null>`. `listAssets`가 끝에 `listMemes`를 붙인다.

- [ ] **Step 1: 실패하는 시험 쓰기** — `tests/core/memes.test.ts`(sharp로 만든 작은 PNG, `makeClub`의 활동 폴더):
  - `saveMeme(png, '무한도전 좌절', dir)` → `rel === '등록/_도구/짤/무한도전 좌절.png'`, 그 파일 바이트가 `png`와 같다, `listLibrary()`에 줄 하나(`name: '무한도전 좌절'`, `width`·`height`가 그림과 같음).
  - 같은 `png`를 이름 `'다른 이름'`으로 다시 저장 → 같은 `rel`, `짤` 폴더의 파일 수 1, 보관함 줄 1, 이름은 `'무한도전 좌절'` 그대로, `usedAt`만 커진다(`now` 주입).
  - 다른 그림을 같은 이름으로 → `등록/_도구/짤/무한도전 좌절 (2).png`.
  - 이름 `'con'`, `'a/b:c?'`, `''`, 200자 → 각각 `con_`, `a_b_c_`, `짤`, 120자로 다듬어진 파일 이름.
  - `activityDir === null` → `rel === null`, 보관함에만 생긴다.
  - JPEG 버퍼 → `RefusedError` 415 `MEME_NOT_IMAGE`. 아무 바이트 → 415. `MEME_MAX_BYTES + 1` 바이트 → 413 `MEME_TOO_BIG`(그림을 읽기 전에 거른다).
  - `renameLibraryMeme(id, '  새 이름 ')` → `'새 이름'`. 빈 이름·121자 → `RefusedError(400, MEME_NAME_BAD)`. 없는 id → 404 `MEME_GONE`.
  - `removeLibraryMeme(id)` → 보관함 그림과 줄이 없어지고, 활동 폴더의 짤 파일은 남는다.
  - `placeFromLibrary(id, 다른 활동)` → 그 활동의 `등록/_도구/짤/`에 같은 바이트 파일이 생긴다. 이미 같은 내용이 있으면 새로 만들지 않는다.
  - 동시에 `saveMeme` 다섯 번(서로 다른 그림) → 목록 줄 5개, 목록 파일이 깨지지 않는다.
  - `listAssets(dir)`에 `kind: 'meme'`, `ref.path: '등록/_도구/짤/무한도전 좌절.png'`가 있다. `describeMeme(dir, rel)`도 같은 값.
- [ ] **Step 2: 시험을 돌려 실패를 본다** — Run: `npx vitest run tests/core/memes.test.ts` · Expected: FAIL(`memes.ts` 없음)
- [ ] **Step 3: 구현** — 위 Interfaces대로. 목록 파일은 모듈 안의 순서 줄(config.ts의 `serial`과 같은 방식)로 하나씩 읽고 쓰고, 임시 파일에 쓴 뒤 `renameWithRetry`로 바꾼다(templateStore.ts:83-97의 방식). 그림 확인은 `sharp(buf).metadata()`의 `format === 'png'`. 활동 폴더의 같은 그림은 `memesDir`의 `.png`를 `contentHash(abs, 'photo')`로 견준다.
- [ ] **Step 4: `meme` 종류를 MCP·Claude에 이어 준다** — `format.ts`의 `KIND`에 `meme: '짤'`, `list_assets` 설명에 "짤", `batch.ts`의 `photo()`와 `claude.ts`의 사진 종류 검사가 `'meme'`도 받는다. 시험: `assetLine`이 `[짤]`을 쓴다.
- [ ] **Step 5: 통과 확인** — Run: `npx vitest run tests/core tests/mcp` 와 `npm run typecheck` · Expected: PASS, 타입 오류 0
- [ ] **Step 6: 커밋** — `feat(core): save memes into the activity and a this-PC library`

### Task 2: 짤 넣기 규칙과 넣는 명령의 `layout`

**Files:**
- Modify: `src/core/commands.ts`
- Create: `src/core/memeSpot.ts`
- Test: `tests/core/memespot.test.ts`, `tests/core/commands.test.ts`(더함)

**Interfaces:**
- Consumes: `memesDir` 경로 모양(Task 1), `isFree`(src/core/place.ts), `LAYOUT_FIT`(src/core/layout.ts)
- Produces (commands.ts): `insertPhotos { at, photos, layout?: LayoutKind }` — 주면 새로 만든 모든 묶음의 배치가 그것이다(없으면 지금처럼 `'auto'`). `addPhotosToBlock { blockId, photos, layout?: LayoutKind }` — 주면 더한 뒤 그 묶음의 배치를 그것으로 바꾼다. 직접 놓은 묶음(`isFree`)에 `layout`을 주면 `CommandError(ADD_LAYOUT_FREE)`, `ADD_LAYOUT_FREE = '직접 놓은 묶음에는 배치를 함께 바꿀 수 없습니다'`. 사진 수가 `LAYOUT_FIT`에 맞지 않으면 `setLayout`과 같은 거절.
- Produces (memeSpot.ts):
  ```ts
  export const MEME_DIR_PREFIX = '등록/_도구/짤/';
  export const MEME_ROW_MAX = 3;
  export function isMemeRow(block: Block): boolean;
  export type MemeSpot = { kind: 'add'; blockId: string } | { kind: 'insert'; at: number };
  export function memeSpot(story: Story, selectedBlockId: string | null, slot: number | null): MemeSpot;
  export function memeCommand(spot: MemeSpot, photo: PhotoInput): Command;
  ```
  - `isMemeRow`: 사진 묶음이고, 모든 사진의 `src.path`가 `MEME_DIR_PREFIX`로 시작하고, 어떤 사진에도 `box`가 없고, (사진 1장이고 배치 `'half'`) 또는 (사진 2장이고 배치 `'row'`)이다. 3장이면 더 더할 자리가 없으므로 `false`.
  - `memeSpot`: `slot`이 있으면 `{insert, at: slot}`. 아니면 골라진 블록이 `isMemeRow`이면 `{add, blockId}`, 다른 블록이면 `{insert, at: 그 블록 자리 + 1}`. 아무것도 없으면 `{insert, at: 로고 블록 앞(맨 끝)}`.
  - `memeCommand`: `add` → `addPhotosToBlock { blockId, photos: [photo], layout: 'row' }`, `insert` → `insertPhotos { at, photos: [photo], layout: 'half' }`.

- [ ] **Step 1: 실패하는 시험 쓰기**
  - `tests/core/commands.test.ts`: 가로 그림(비율 1.6) 하나를 `insertPhotos { layout: 'half' }` → 새 묶음 `layout === 'half'`, 그려진 자리(`bundleGeometry` 또는 `computeLayout`)의 폭이 `floor(이야기 폭/2)`, `x === 0`. 되돌리기 한 번으로 없어진다.
  - 그 묶음에 `addPhotosToBlock { layout: 'row' }` → 사진 2장, `layout === 'row'`, 두 사진의 높이가 같고 폭의 합이 이야기 폭.
  - 직접 놓은 묶음에 `layout` → `ADD_LAYOUT_FREE`. 사진 5장에 `'half'` → 거절.
  - `layout` 없는 `insertPhotos`·`addPhotosToBlock`의 지금 시험은 그대로 통과(기준 그림 바뀌지 않음).
  - `tests/core/memespot.test.ts`: 짤 1장 `half` 묶음 골라짐 → `add`; 짤 2장 `row` → `add`; 짤 3장 → `insert` 그 다음 자리; 짤 묶음인데 사진 하나에 `box`가 있음(손으로 옮김) → `insert` 다음 자리; 보통 사진이 섞인 묶음 → `insert` 다음 자리; 배치를 `grid`로 바꾼 짤 2장 → `insert`; `slot: 0` → 골라진 것과 상관없이 `{insert, at: 0}`; 아무것도 없음 → 맨 끝(로고 블록이 있으면 그 앞).
- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/core/memespot.test.ts tests/core/commands.test.ts` · Expected: FAIL
- [ ] **Step 3: 구현** — zod 스키마와 명령 처리에 선택 항목을 더한다. `insertPhotos`의 `layout`은 `toBlocks`가 만든 모든 묶음에 쓴다(짤은 늘 1장이다).
- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/core` 와 `npm run typecheck` · Expected: PASS
- [ ] **Step 5: 커밋** — `feat(core): insert and add photos can set the layout; meme spot rules`

### Task 3: 편집 화면과 보관함을 위한 짤 주소 (서버)

**Files:**
- Create: `src/server/memes.ts`
- Modify: `src/server/app.ts`, `src/web/api.ts`
- Test: `tests/server/memes.test.ts`, `tests/web/api.test.ts`(더함)

**Interfaces:**
- Consumes: Task 1의 `saveMeme`, `listLibrary`, `libraryMemePath`, `renameLibraryMeme`, `removeLibraryMeme`, `placeFromLibrary`, `describeMeme`; `thumbnail(abs, 320)`(src/core/images.ts)
- Produces (주소, 모두 지금의 요청 검사를 그대로 거친다):
  - `POST /api/activities/:a/memes` — 몸은 PNG 바이트 그대로(파일 넣기 `/files`처럼 `'*'` 내용 해석기), 머리 `x-meme-name`(`encodeURIComponent`, 없으면 빈 이름). `Content-Length`가 `MEME_MAX_BYTES`를 넘으면 413 `MEME_TOO_BIG`. 답: `{ asset: AssetInfo; meme: LibraryMeme }`.
  - `GET /api/memes` → `LibraryMeme[]`
  - `GET /api/memes/:id/image` → 320px JPEG(`thumbnail`)
  - `PATCH /api/memes/:id` 몸 `{ name: string }` → `LibraryMeme`
  - `DELETE /api/memes/:id` → 204
  - `POST /api/activities/:a/memes/from-library` 몸 `{ id: string }` → `{ asset: AssetInfo; meme: LibraryMeme }`
- Produces (api.ts): `addMeme(a: string, png: Blob, name: string): Promise<{ asset: AssetInfo; meme: LibraryMeme }>`, `memes(): Promise<LibraryMeme[]>`, `memeImageUrl(id: string): string`, `renameMeme(id: string, name: string): Promise<LibraryMeme>`, `removeMeme(id: string): Promise<void>`, `memeFromLibrary(a: string, id: string): Promise<{ asset: AssetInfo; meme: LibraryMeme }>`

- [ ] **Step 1: 실패하는 시험 쓰기** — `tests/server/memes.test.ts`(tests/server/folders.test.ts의 `newApp`·`setup` 방식, `app.inject`):
  - PNG를 `x-meme-name: encodeURIComponent('무한도전 좌절')`로 올림 → 200, `asset.kind === 'meme'`, `asset.ref.path === '등록/_도구/짤/무한도전 좌절.png'`; 이어서 `GET /assets`에도 있다; `GET /image?root=activity&path=…`가 그림을 준다.
  - 같은 PNG 다시 → 같은 `asset.ref`, `GET /api/memes` 줄 1.
  - JPEG → 415 `{ error: '그림으로 읽을 수 없습니다' }`. `Content-Length` 20 MB 넘음 → 413 `{ error: '그림이 너무 큽니다(20 MB까지)' }`.
  - `PATCH` 이름 바꾸기 → 200, 다시 `GET /api/memes`에 새 이름. 빈 이름 → 400. 없는 id → 404 `MEME_GONE`.
  - `DELETE` → 204, 목록에서 빠지고 활동 파일은 남는다.
  - `from-library`를 다른 활동 폴더에 → 그 활동의 `asset`.
  - 다른 웹 출처(`origin: http://evil.test`) → 403(지금 검사 그대로).
- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/server/memes.test.ts` · Expected: FAIL
- [ ] **Step 3: 구현** — 주소는 `src/server/memes.ts`의 `memeRoutes(app, deps)`로 모으고 `app.ts`에서 등록한다. 활동은 `activityRoots(req)`로 찾는다.
- [ ] **Step 4: api.ts 함수와 시험** — `tests/web/api.test.ts`에 `addMeme`이 `Content-Type: image/png`와 `X-Meme-Name`을 보내는지.
- [ ] **Step 5: 통과 확인** — Run: `npx vitest run tests/server tests/web/api.test.ts` 와 `npm run typecheck` · Expected: PASS
- [ ] **Step 6: 커밋** — `feat(server): meme upload, this-PC library and place-from-library routes`

### Task 4: Ctrl+V로 짤 넣기 (화면 1부)

**Files:**
- Create: `src/web/memePaste.ts`
- Modify: `src/web/App.tsx`, `src/web/StoryPane.tsx`(지금 열린 넣기 자리 알려 주기)
- Test: `tests/web/memepaste.test.tsx`, `tests/e2e/memes.test.ts`

**Interfaces:**
- Consumes: Task 2의 `memeSpot`, `memeCommand`; Task 3의 `api.addMeme`; `useStory().run`; App의 `selected`; `isTextField`(StoryPane.tsx)
- Produces (memePaste.ts): `clipboardImage(data: DataTransfer | null): File | null`(그림 파일 하나, 없으면 null), `toPng(image: Blob): Promise<Blob>`(이미 `image/png`면 그대로, 아니면 `createImageBitmap` + 캔버스로 PNG).
- Produces (App.tsx 안, Task 5·7이 쓴다): `placeMeme(asset: AssetInfo): Promise<{ ok: true } | { ok: false; message: string }>` — `memeSpot(story, selected?.blockId ?? null, openSlot)`로 자리를 정하고, `PhotoInput { src: asset.ref, takenAt: null, aspect: asset.width / asset.height }`로 `memeCommand`를 `run`한다. 성공하면 새로(또는 더한) 묶음을 고르고 `notice`에 `짤을 넣었습니다`. 실패하면 `run`이 남긴 오류 문구를 돌려준다.
- Produces (StoryPane.tsx): 사이 자리의 넣기 단추가 열려 있으면 그 자리 번호를 App에 알린다(`onOpenSlot(index | null)` 같은 속성; 이름은 구현자가 정한다). 없으면 `null`.
- App의 `memeTerm`(짤 찾기의 마지막 검색어, 처음엔 빈 문자열) — Task 5가 채운다. 붙여넣기 짤의 이름이다(비면 서버가 `짤`).

- [ ] **Step 1: 실패하는 시험 쓰기**
  - `tests/web/memepaste.test.tsx`(jsdom, `vi.spyOn(api, …)`): 편집 화면이 열린 채 `document`에 그림 `File`이 든 `paste` 사건 → `api.addMeme`이 한 번 불리고, 이어서 `api.command`가 `insertPhotos { layout: 'half', at: 맨 끝 }`으로 불린다. 짤 1장 `half` 묶음이 골라진 채 다시 붙여넣기 → `addPhotosToBlock { layout: 'row' }`.
  - **(Review Focus 1)** 글 문단 입력 칸, 글 상자 입력 칸, 제목 칸, 설정 칸에 초점이 있을 때의 `paste` → `api.addMeme`이 불리지 않는다.
  - 글만 든 `paste` → 아무 API도 불리지 않는다. 시작 화면(활동 없음)에서 → 불리지 않는다.
  - `api.addMeme`이 415로 실패 → 화면 알림에 `그림으로 읽을 수 없습니다`, 명령은 보내지 않는다.
  - `clipboardImage`: 파일 없는 것 → null, `image/jpeg` 파일 → 그 파일.
- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/web/memepaste.test.tsx` · Expected: FAIL
- [ ] **Step 3: 구현** — 편집 화면이 열려 있는 동안 `document`의 `paste`를 듣는다. `isTextField(document.activeElement)`이면 돌아간다. 그림이 있으면 `preventDefault`하고 `toPng` → `api.addMeme(activity, png, memeTerm)` → `placeMeme(asset)`. 짤을 넣는 동안은 자료 목록을 다시 받아 그림 비율과 작은 그림이 보이게 한다(App.tsx:585-593의 다시 받기를 그대로 쓴다).
- [ ] **Step 4: 실제 브라우저 시험** — `tests/e2e/memes.test.ts`(tests/e2e/notes.test.ts처럼 vite 임시 outDir, `buildApp` 포트 0, chrome→msedge): 빈 이야기에서 페이지에 `ClipboardEvent('paste', { clipboardData })`(sharp로 만든 640×360 PNG를 `DataTransfer`에 넣음)를 보냄 → 서버의 이야기에 묶음 1개, `layout: 'half'`; 그려진 그림 폭이 종이 폭의 절반(±2px); 다시 붙여넣기 → 같은 묶음 2장 `row`, 두 그림 높이 같음; 세 번째 → 3장; 네 번째 → 새 묶음. `등록/_도구/짤/`에 PNG 4개(서로 다른 그림). 글 문단 입력 중의 붙여넣기 → 묶음 수가 그대로.
- [ ] **Step 5: 통과 확인** — Run: `npx vitest run tests/web tests/e2e/memes.test.ts` 와 `npm run typecheck` · Expected: PASS
- [ ] **Step 6: 커밋** — `feat(web): paste a captured image as a meme at the current spot`

### Task 5: 자료 칸의 "짤 찾기"와 "최근 짤" (화면 1부)

**Files:**
- Create: `src/web/MemePanel.tsx`
- Modify: `src/web/AssetPane.tsx`, `src/web/App.tsx`, `src/web/StoryPane.tsx`(최근 짤을 끌어 놓기), `src/web/app.css`
- Test: `tests/web/memepanel.test.tsx`

**Interfaces:**
- Consumes: Task 3의 `api.memes`, `api.memeImageUrl`, `api.renameMeme`, `api.removeMeme`, `api.memeFromLibrary`; Task 4의 `placeMeme`, `memeTerm` 상태; StoryPane의 바깥 끌어 넣기 흐름(`placeCopied(target, refs, known)`, App.tsx:509-533)
- Produces: `MemePanel` 속성 `{ activity: string; onSearch(term: string): void; onPlace(asset: AssetInfo): Promise<void> }`(이름은 구현자가 다듬어도 된다). 끌기 자료형 `'application/x-club-meme'`(값: 보관함 id).

- [ ] **Step 1: 실패하는 시험 쓰기** — `tests/web/memepanel.test.tsx`:
  - 검색어 `무한도전 좌절`을 넣고 "구글" → `window.open`이 `https://www.google.com/search?tbm=isch&q=%EB%AC%B4%ED%95%9C%EB%8F%84%EC%A0%84%20%EC%A2%8C%EC%A0%88`와 `'_blank'`, `'noopener'`로 불린다. "네이버" → `https://search.naver.com/search.naver?where=image&query=…`. 빈 검색어면 두 단추가 막혀 있다. 검색하면 `onSearch('무한도전 좌절')`.
  - 최근 짤이 `usedAt` 순으로 보이고, 이름 찾기 칸에 `좌절`을 넣으면 이름에 그 글자가 든 것만 남는다.
  - 하나를 고르고 "이 자리에 넣기" → `api.memeFromLibrary(activity, id)` 뒤 `onPlace(asset)`.
  - 이름 바꾸기 → `api.renameMeme`; "목록에서 빼기" → `api.removeMeme` 뒤 목록에서 사라진다.
  - 목록이 비면 "캡처한 그림을 Ctrl+V로 붙여 넣으면 여기에 쌓입니다" 같은 안내 한 줄(말은 구현자가 다듬음).
- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/web/memepanel.test.tsx` · Expected: FAIL
- [ ] **Step 3: 구현** — AssetPane 안에 "짤" 칸으로 둔다(자리와 모양은 frontend-design). 붙여넣기나 확장으로 짤이 들어오면 목록을 다시 받는다. 최근 짤의 작은 그림을 이야기에 끌어 놓으면 `memeFromLibrary` 뒤 그 놓은 자리(`placeCopied`)에 넣는다.
- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/web` 와 `npm run typecheck` · Expected: PASS. 임시 서버로 화면을 열어 짤 칸이 자료 칸에 어울리는지 눈으로 확인하고 보고서에 스크린샷 경로를 적는다.
- [ ] **Step 5: 커밋** — `feat(web): meme search buttons and the recent memes list`

### Task 6: 확장이 보낸 짤을 받는 서버 쪽

**Files:**
- Create: `src/server/extension.ts`, `extension/manifest.json`(이 작업에서는 `manifest_version`, `name`, `version`, `key`만)
- Modify: `src/server/app.ts`, `src/server/memes.ts`
- Test: `tests/server/extension.test.ts`

**Interfaces:**
- Consumes: Task 1의 `saveMeme`, `describeMeme`
- Produces (extension.ts): `extensionIdFromKey(keyBase64: string): string`(DER 공개 키의 sha256 앞 32자 16진수를 `a`~`p`로 바꾼 크롬의 확장 ID 규칙), `EXTENSION_ID: string`, `EXTENSION_ORIGIN = \`chrome-extension://${EXTENSION_ID}\``.
- Produces (서버):
  - SSE `GET /api/activities/:a/events?editor=<id>` — `editor`가 있으면 그 연결을 편집 화면 목록에 올린다(연결이 끊기면 뺀다). 지금의 `{rev}` 알림은 그대로다. 짤 알림은 `data: {"meme":{"ticket":"<uuid>","asset":<AssetInfo>}}`.
  - `POST /api/activities/:a/active` 몸 `{ editor: string }` → 204. 그 편집 화면의 `activeAt`을 지금으로.
  - `POST /api/memes/incoming` — 몸 PNG, 머리 `x-meme-name`. 답 `{ placed: boolean; message: string }`:
    - 연결된 편집 화면 가운데 `activeAt`이 가장 큰 것(같으면 나중에 연결한 것)을 고른다. 없으면 `saveMeme(png, name, null)` 뒤 `{ placed: false, message: '열린 활동이 없어 최근 짤에만 넣었습니다' }`.
    - 있으면 `saveMeme(png, name, 그 활동)` → `describeMeme` → 그 편집 화면 하나에만 짤 알림 → 답을 기다린다.
    - 답 `ok` → `{ placed: true, message: '도구에 넣었습니다: <활동 폴더 이름>' }`. 답 실패 → `{ placed: false, message: <편집 화면이 보낸 까닭> }`. `memeAckMs` 안에 답이 없으면 `{ placed: false, message: '도구가 답하지 않았습니다. 최근 짤에는 넣었습니다' }`.
    - 크기·형식 오류는 Task 3과 같은 413/415 `{ error }`.
  - `POST /api/activities/:a/memes/ack` 몸 `{ ticket: string; ok: boolean; message?: string }` → 204(모르는 표는 무시하고 204).
  - `BuildOptions`에 `memeAckMs?: number`(기본 8000).
  - 요청 검사(app.ts:166-179): `Origin === EXTENSION_ORIGIN`이면 `GET /api/hello`와 `POST /api/memes/incoming`에서만 받는다(그때 `Sec-Fetch-Site`는 없거나 `none`·`cross-site`·`same-site`를 받는다). 그 밖의 주소는 403. 다른 출처의 규칙은 바꾸지 않는다. `/api/hello`가 Origin 없는 요청에 답하는 지금 동작은 그대로다.
- 확장 키: `node:crypto`의 `generateKeyPairSync('rsa', { modulusLength: 2048 })`로 한 번 만들어, 공개 키(SPKI DER base64)를 `extension/manifest.json`의 `key`에 넣는다. 비밀 키는 저장소에 넣지 않는다(쓸 데가 없다).

- [ ] **Step 1: 실패하는 시험 쓰기** — `tests/server/extension.test.ts`:
  - `extensionIdFromKey(manifest.key) === EXTENSION_ID`(manifest는 `extension/manifest.json`을 읽음). ID는 32자 `[a-p]`.
  - **(Review Focus 5)** `origin: EXTENSION_ORIGIN`으로 `GET /api/hello` → 200, `POST /api/memes/incoming` → 200; 같은 출처로 `GET /api/folders`, `GET /api/memes`, `POST /api/activities/:a/commands` → 403. `origin: chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`로 incoming → 403.
  - 편집 화면 없음 → `{ placed: false, message: '열린 활동이 없어 최근 짤에만 넣었습니다' }`, `GET /api/memes` 줄 1.
  - `app.listen(포트 0)` 뒤 `fetch`로 SSE를 `?editor=A`로 열고 짤 알림을 읽어 `ack { ok: true }` → incoming 답 `{ placed: true, message: '도구에 넣었습니다: 20260524 베르힐 영종 CC' }`.
  - **(Review Focus 3)** 같은 활동에 `editor=A`, `editor=B` 두 연결, B가 나중에 `active` → 짤 알림은 B에만 하나 간다(A의 흐름에는 없다).
  - 답 실패 `{ ok: false, message: '묶음이 너무 깁니다' }` → incoming 답 `{ placed: false, message: '묶음이 너무 깁니다' }`.
  - `newApp({ memeAckMs: 50 })`에서 답을 안 함 → `{ placed: false, message: '도구가 답하지 않았습니다. 최근 짤에는 넣었습니다' }`, 보관함과 활동 폴더에 짤이 있다.
  - 연결이 끊긴 편집 화면은 고르지 않는다.
- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/server/extension.test.ts` · Expected: FAIL
- [ ] **Step 3: 구현** — 편집 화면 목록과 기다리는 표는 `src/server/memes.ts`에 두고, SSE 경로는 그 목록에 넣고 빼기만 한다. 서버가 닫힐 때(`closers`) 기다리는 표를 모두 끝낸다.
- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/server` 와 `npm run typecheck` · Expected: PASS
- [ ] **Step 5: 커밋** — `feat(server): route extension memes to the most recently used editor`

### Task 7: 편집 화면이 짤 알림을 받아 넣고 답하기 (화면 2부)

**Files:**
- Modify: `src/web/api.ts`, `src/web/useStory.ts`, `src/web/App.tsx`
- Test: `tests/web/memeevents.test.tsx`, `tests/e2e/memes.test.ts`(더함)

**Interfaces:**
- Consumes: Task 6의 SSE 짤 알림, `active`, `ack`; Task 4의 `placeMeme`
- Produces (api.ts): `onEvents(a: string, editor: string, on: { rev(rev: number): void; meme(m: { ticket: string; asset: AssetInfo }): void }): () => void`(지금의 `onRev`는 이것을 쓰도록 바꾸거나 남겨 두되 SSE 연결은 하나), `markActive(a: string, editor: string): Promise<void>`, `ackMeme(a: string, ticket: string, result: { ok: boolean; message?: string }): Promise<void>`.
- 편집 화면 이름: 페이지를 열 때 `crypto.randomUUID()` 하나.
- `markActive`를 부르는 때: 편집 화면이 열릴 때, 창 `focus`, `visibilitychange`로 보이게 될 때, 편집 화면 안의 `pointerdown`·`keydown`(2초에 한 번까지).
- 짤 알림을 받으면 `placeMeme(asset)` → `ackMeme(ticket, { ok: true })` 또는 `{ ok: false, message }`. 자료 목록과 최근 짤을 다시 받는다.

- [ ] **Step 1: 실패하는 시험 쓰기** — `tests/web/memeevents.test.tsx`(jsdom, `EventSource`는 tests/web/api.test.ts의 `FakeSource` 방식):
  - 편집 화면이 열리면 `events?editor=<uuid>`로 연결하고 `markActive`가 불린다. `focus` 사건 → 다시 불린다. 2초 안의 여러 `keydown` → 한 번.
  - `{meme:{ticket:'t1', asset}}` 알림 → `api.command`가 `insertPhotos { layout: 'half' }`로 불리고 `ackMeme('t1', { ok: true })`.
  - 명령이 거절됨 → `ackMeme('t1', { ok: false, message: <거절 문구> })`.
  - `{rev}` 알림은 지금처럼 이야기를 다시 읽는다.
- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/web/memeevents.test.tsx` · Expected: FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 실제 브라우저 시험** — `tests/e2e/memes.test.ts`에 더함: 편집 화면을 연 뒤 Node에서 `fetch(base + '/api/memes/incoming', { headers: { origin: EXTENSION_ORIGIN, 'x-meme-name': …, 'content-type': 'image/png' }, body: png })` → 답 `placed: true`, 이야기에 짤 묶음이 생기고 화면에 그려진다. 같은 활동을 두 번째 페이지로 열고 그 페이지를 누른 뒤 보냄 → 두 번째 페이지에서만 한 번 들어간다(이야기의 짤 수가 1 늘어남).
- [ ] **Step 5: 통과 확인** — Run: `npx vitest run tests/web tests/e2e/memes.test.ts` 와 `npm run typecheck` · Expected: PASS
- [ ] **Step 6: 커밋** — `feat(web): the editor places memes the extension sends and answers`

### Task 8: 크롬 확장

**Files:**
- Modify: `extension/manifest.json`(Task 6의 `key`는 그대로), `README.md`
- Create: `extension/background.js`, `extension/overlay.js`, `extension/options.html`, `extension/options.js`, `extension/lib/crop.js`, `extension/lib/crop.d.ts`, `extension/lib/term.js`, `extension/lib/term.d.ts`, `extension/lib/tool.js`, `extension/lib/tool.d.ts`
- Test: `tests/extension/crop.test.ts`, `tests/extension/term.test.ts`, `tests/extension/tool.test.ts`, `tests/extension/manifest.test.ts`

**Interfaces:**
- Consumes: Task 6의 `POST /api/memes/incoming` 답 `{ placed, message }`와 413/415 `{ error }`; `GET /api/hello` 답 `{ app: 'club-post-maker', version }`
- Produces (빌드 없는 ES 모듈, 시험이 바로 가져다 쓴다):
  ```ts
  // lib/crop.js
  export const MIN_CROP = 8; // 실제 화소
  export function cropRect(rect: { x: number; y: number; w: number; h: number }, dpr: number, image: { width: number; height: number }): { x: number; y: number; w: number; h: number } | null;
  // lib/term.js
  export function searchTerm(url: string, title: string): string; // 구글 q, 네이버 query, 없으면 탭 제목, 그것도 없으면 '짤'; 앞뒤 공백 없이 120자까지
  // lib/tool.js
  export const PORTS: number[]; // 4300..4320
  export function findTool(fetchImpl: typeof fetch, saved: string | null, remembered: string | null): Promise<string | null>; // saved가 있으면 그것만, 아니면 remembered 다음 PORTS 차례로 /api/hello (각 800ms 제한)
  export function sendMeme(fetchImpl: typeof fetch, base: string, png: Blob, name: string): Promise<{ placed: boolean; message: string }>; // 413/415는 { placed:false, message: error }
  export const TOOL_OFF = '도구가 꺼져 있습니다. 도구를 켠 뒤 다시 끌어 주세요.';
  ```
  - `cropRect`: CSS 화소 사각형에 `dpr`을 곱해 왼쪽·위는 내림, 오른쪽·아래는 올림으로 바깥쪽으로 맞추고, 그림 안으로 자른다. 잘린 폭이나 높이가 `MIN_CROP`보다 작으면 `null`.
- `manifest.json`: `"manifest_version": 3`, `"name": "동호회 글 도구: 짤 보내기"`, `"version": "0.1.0"`, `"key"`, `"action": { "default_title": "짤 끌어서 도구로 보내기" }`, `"background": { "service_worker": "background.js", "type": "module" }`, `"permissions": ["activeTab", "scripting", "storage"]`, `"host_permissions": ["http://127.0.0.1/*", "http://localhost/*"]`, `"commands": { "capture": { "suggested_key": { "default": "Alt+Shift+X" }, "description": "짤 끌어서 도구로 보내기" } }`, `"options_page": "options.html"`. 다른 권한은 넣지 않는다.
- 동작: 단추나 단축키 → `chrome.scripting.executeScript`로 `overlay.js`를 그 탭에 → 어두운 막과 십자 커서, 끌기, Esc는 그만두기 → 놓으면 `{ rect, dpr }`를 보낸다 → `background.js`가 `chrome.tabs.captureVisibleTab(창, { format: 'png' })` → `createImageBitmap` + `OffscreenCanvas`로 `cropRect`만큼 자름 → `findTool`(설정의 주소는 `chrome.storage.local`의 `toolAddress`, 찾은 주소는 `lastTool`로 기억) → 없으면 `TOOL_OFF` → `sendMeme` → 그 탭에 `message`를 몇 초 보이고 막을 걷는다. 이름은 `searchTerm(tab.url, tab.title)`. 확장을 넣을 수 없는 쪽(chrome:// 등)이면 단추에 `!` 표시와 그 까닭을 제목으로.
- `options.html`: "도구 주소" 한 칸(비우면 자동으로 찾음)과 저장 단추. 한국어.
- README: "짤 넣기" 절(붙여넣기, 짤 찾기, 최근 짤)과 "크롬 확장 불러오기"(chrome://extensions → 개발자 모드 → "압축해제된 확장 프로그램 로드" → 저장소의 `extension` 폴더, 엣지도 같음, 단축키 Alt+Shift+X는 chrome://extensions/shortcuts에서 바꿈). README의 "아직 없는 것"에서 짤을 뺀다.

- [ ] **Step 1: 실패하는 시험 쓰기**
  - **(Review Focus 4)** `tests/extension/crop.test.ts`: `cropRect({x:10,y:20,w:100,h:50}, 1, {width:1920,height:1080})` → `{x:10,y:20,w:100,h:50}`; 같은 사각형 `dpr 1.25` → `{x:12,y:25,w:126,h:63}`(12.5→12, 오른쪽 137.5→138, 아래 87.5→88); `dpr 1.5` 화면 오른쪽 끝을 넘는 사각형 → 폭이 그림 끝에서 잘린다; 음수 x → 0부터; 3×3 CSS 화소 → `null`.
  - `tests/extension/term.test.ts`: `https://www.google.com/search?tbm=isch&q=%EB%AC%B4%ED%95%9C%EB%8F%84%EC%A0%84+%EC%A2%8C%EC%A0%88` → `무한도전 좌절`; 네이버 `query=` → 그 검색어; 다른 쪽 → 탭 제목; 제목도 없으면 `짤`; 200자 → 120자.
  - `tests/extension/tool.test.ts`(가짜 fetch): `saved`가 있으면 그 주소만 묻는다; 없으면 `remembered` 먼저, 그다음 4300부터; `app`이 다른 프로그램이면 건너뜀; 아무도 없으면 `null`; `sendMeme`이 413 `{error}`를 `{ placed:false, message:'그림이 너무 큽니다(20 MB까지)' }`로.
  - `tests/extension/manifest.test.ts`: 권한이 정확히 `["activeTab","scripting","storage"]`, `host_permissions`가 정확히 위 두 개, `background.type === 'module'`, `key`가 있다.
- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/extension` · Expected: FAIL
- [ ] **Step 3: 구현** — `lib/*.js`는 브라우저 API를 쓰지 않는 순수 함수로, `background.js`·`overlay.js`가 가져다 쓴다. `.d.ts`는 시험과 `npm run typecheck`를 위한 것이다(tsconfig가 `extension/lib`의 `.d.ts`를 보도록 필요하면 더한다).
- [ ] **Step 4: 실제 크롬에 불러 보기(되는 만큼)** — playwright-core의 `chromium.launchPersistentContext(임시 폴더, { channel: 'chrome' 또는 'msedge', headless: false 또는 새 headless, args: ['--disable-extensions-except=<extension>', '--load-extension=<extension>'] })`로 확장이 올라오는지(서비스 워커가 5초 안에 보이는지) 본다. 올라오면: 임시 서버(`buildApp` 포트 0, 확장 설정 `toolAddress`를 그 주소로)와 검색 결과 대신 쓸 작은 로컬 페이지로 끌기 → 짤이 들어가는지, 그때 서버가 받은 `Origin`과 `Sec-Fetch-Site` 값을 보고서에 적는다. 브라우저가 명령줄 확장 불러오기를 막으면(최근 브랜드 크롬은 막는다) 시험을 이유와 함께 건너뛰고(skip) 보고서에 그렇게 적는다. 이 경우 확장 전체 확인은 사용자의 실제 시험으로 남는다.
- [ ] **Step 5: 통과 확인** — Run: `npx vitest run tests/extension` 와 `npm run typecheck` · Expected: PASS
- [ ] **Step 6: 커밋** — `feat(extension): drag a part of the search tab into the tool`

---

## 끝난 뒤 (컨트롤러)

- 가지 전체 검토 뒤, 임시 서버로 화면 확인: 붙여넣기 4번(반쪽 → 한 줄 2·3장 → 새 묶음), 글 상자 입력 중 붙여넣기, 짤 찾기 단추가 여는 주소, 최근 짤에서 넣기·이름 바꾸기·빼기, 확장 대신 Node에서 incoming 보내기(편집 화면 둘), 긴 이미지 저장에 짤이 들어가는지.
- 사용자에게 남길 것: 실제 크롬에 확장 불러오기와 끌기, 실제 검색 결과 캡처의 크기와 모양.
