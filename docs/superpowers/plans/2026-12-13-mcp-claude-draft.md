# 3단계: MCP로 Claude 초안 만들기 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Claude 앱이 이 PC의 도구를 MCP로 써서 활동 폴더의 자료를 살펴보고 초안 이야기를 만들게 하되, 사람이 화면에서 고친 것을 덮지 않고, Claude에게 한 번 시킨 일은 Ctrl+Z 한 번으로 되돌아가게 한다.

**Architecture:**
- MCP 서버(`src/mcp/`)는 Claude 앱이 stdio로 띄우는 별도 프로세스다. 켜진 도구 서버에 HTTP로 요청하고, 도구가 꺼져 있으면 켠다.
- 도구 서버에 새로 붙는 것:
  - 고치기: 명령 묶음(`runBatch`)을 저장소의 한 단계(`applyBatch`)로 적용한다.
  - 판(rev) 확인
  - Claude 단계만 되돌리기
  - 모아 보기·미리보기 그림
  - 남은 안내 찾기
  - 한 PC에 하나만 켜기
- 편집 화면은 지금처럼 변경 알림으로 문서를 다시 읽는다. 여기에 더해, 모르는 자료가 문서에 나타나면 자료 목록도 다시 읽는다.

**Tech Stack:**
- Node 24 + TypeScript ESM, zod 4, Fastify 5, React 19, sharp
- 시험: Vitest. core는 node, web은 파일 머리의 `// @vitest-environment jsdom`. 실제 브라우저는 playwright-core의 Chrome/Edge 채널.
- 새 의존성: `@modelcontextprotocol/server@^2.5.0`(dependencies), `@modelcontextprotocol/client@^2.5.0`(devDependencies, 시험 전용)

**Spec:** `docs/superpowers/specs/2026-12-13-mcp-claude-draft-design.md`. 아래에서 "설계 N절"은 이 문서다. 구현자는 자기 작업이 가리키는 절을 읽는다.

**기준:** 이 브랜치(`feat/mcp-claude-draft`)는 main dce57cb + 문서 커밋 두 개다. 그 상태에서 `npm run typecheck`가 깨끗하고 `npx vitest run --maxWorkers=4`는 59개 파일·1206개 테스트가 통과한다.

## Global Constraints

**쓰는 곳**
- 원본 사진·영상은 읽기만 한다.
- 쓰는 곳은 `assertWritable`(`src/core/paths.ts`)이 받는 곳뿐이다. 이 계획에서 새로 쓰는 파일은 `~/.club-post-maker/server.json` 하나다(`userDir()` 아래).
- MCP는 끌어다 놓기 복사 길(`POST /api/activities/:a/files`)을 부르지 않는다.

**연결과 의존성**
- 도구 서버는 `127.0.0.1`에서만 듣는다(`LISTEN`, 4300~4320).
- MCP는 `http://127.0.0.1:<포트>`로만 요청한다. Origin 머리글은 보내지 않는다.
- 인터넷을 쓰지 않는다. 바이너리·글꼴을 내려받지 않는다.
- 새 의존성은 위의 두 패키지뿐이다. MCP SDK v1(`@modelcontextprotocol/sdk`)은 쓰지 않는다.

**사진이 Claude로 나가는 때**
- 이미지 내용을 돌려주는 MCP 도구는 `look_at_photos`, `look_at_photo`, `look_at_video`, `preview_story` 넷뿐이다.
- 크기 한도:
  - 모아 보기: 긴 변 1568px 이하
  - 한 장 보기: 긴 변 1024px 이하
  - 미리보기: 폭 800px, 한 장 높이 1568px 이하

**고치기**
- Claude의 고침도 화면과 같은 `applyCommand`를 지난다. 문서를 직접 쓰는 길을 만들지 않는다.
- Claude가 쓸 수 없는 명령: `insertGif`, `setGifRange`, `addLogo`

**문구**
- 거절 문장과 화면 글은 한국어이고, 이 계획에 적힌 글자 그대로다. 적힌 문장은 상수로 두고 시험이 그 상수와 비교한다.
- 영어 오류 문장은 편집 화면에 내지 않는다. MCP가 Claude에게 주는 형식 오류에는 필드 경로를 덧붙일 수 있다.

**값**
| 이름 | 값 |
|---|---|
| `BATCH_LIMIT` | 200 |
| `LABEL_MAX` | 40글자 |
| 기록 이름 앞말 | `Claude: ` |
| 버전 이유 | `'claude'`, 화면 표시 "Claude가 고치기 전" |
| 안내 표시 | `✍`(U+270D)가 들어 있는 글 |
| 모아 보기 | 칸 384px, 4열, 최대 12장 |
| 미리보기 | 폭 800, 한 장 높이 1568, 최대 8장 |
| JPEG 품질 | 80 |
| `API_VERSION` | 1 |

**시험**
- 시험과 구현자는 사용자의 실제 폴더(`G:\`, Downloads, Documents)를 읽지도 쓰지도 않는다.
- OS 임시 폴더만 쓴다: `makeClub()`(`tests/helpers/fixtures.ts`), 임시 `CLUB_POST_MAKER_HOME`(`tests/helpers/setup.ts`가 이미 정한다).
- **시험은 4300~4320 포트를 찾거나 거기에 붙지 않는다.** 사용자가 쓰는 도구가 켜져 있을 수 있다.
  - 서버는 `listen({ host: '127.0.0.1', port: 0 })`으로 띄운다.
  - 찾기 함수에는 포트 목록을 직접 넘긴다.
  - 진짜 도구를 켜는 `launchTool`은 시험에서 부르지 않는다.
- 옛 테스트를 지우거나 약하게 해서 통과시키지 않는다.

**작업 순서와 커밋**
- 작업마다 `npm run typecheck`와 `npx vitest run --maxWorkers=4`가 모두 통과한 뒤 커밋한다.
- 영상·ffmpeg·Chrome 시험이 시간 초과로 실패하면, 같은 PC의 다른 시험 때문일 수 있다. 그 파일만 다시 돌려 보고 판단한다.
- 원격에 올리지 않는다(push 없음). 합치지 않는다.
- 커밋 메시지는 저장소의 꼴(`feat: …`, `feat(web): …`, `feat(mcp): …`, `test: …`, 영어 소문자)을 따른다. 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`를 붙인다.

**UI 작업 규칙** (작업 머리에 `UI`라고 적힌 것)
- `frontend-design:frontend-design` 스킬을 적용한다.
- `docs/superpowers/specs/2026-12-12-editor-ui-redesign-design.md`를 따른다:
  - 색은 `src/web/tokens.css` 변수만 쓴다.
  - 문구 규칙
  - `prefers-reduced-motion`
- 끝에 실제 브라우저로 증명한다.
  1. `npx tsx scripts/demo-club.ts`로 임시 폴더를 만든다.
  2. 임시 `CLUB_POST_MAKER_HOME`과 `CLUB_POST_MAKER_NO_OPEN=1`을 두고 `npm run build:web`, 이어서 `npx tsx src/server/main.ts`를 띄운다. 이미 다른 도구가 4300에 있으면 Task 6 뒤의 서버는 켜지지 않고 끝나므로, 그때는 임시 `CLUB_POST_MAKER_HOME`과 다른 포트로 `buildApp`을 직접 띄우는 작은 스크립트를 쓴다.
  3. `POST /api/folders {path}`로 연다.
  4. playwright-core(`chromium.launch({ channel: 'chrome' })`, 없으면 `'msedge'`)로 `/#/<id>`를 조작한다.
  5. 캡처를 `.superpowers/shots/mcp/task-N-*.png`에 남긴다(git이 무시한다).
  6. 끝나면 띄운 서버와 임시 폴더를 치운다.

## Review Focus

설계가 말하지 않았지만 사람이 겪기 쉬운 것들이다. 각 줄의 시험은 그 코드를 가진 작업에 넣었다.

1. **사용자가 도구 창을 닫은 뒤 Claude가 다음 도구를 부른다.**
   - 기대: 영영 실패하지 않는다. 다음 부름에서 도구를 다시 찾거나 켠다.
   - 시험: Task 8 `re-resolves after the tool goes away`
2. **연 폴더가 옮겨지거나 지워졌다.**
   - 기대: 서버의 한국어 404 문장이 `isError` 결과로 Claude에게 간다. MCP가 죽지 않는다.
   - 시험: Task 9 `a moved folder comes back as the server's sentence`
3. **하위 폴더에 있고 이름에 한글·공백·대문자 확장자가 섞인 자료**(예: `티샷 사진/IMG 0001.JPG`)
   - 기대: 목록 → 살펴보기 → 고치기가 그대로 된다.
   - 시험: Task 9, Task 10의 기본 자료가 이 이름을 쓴다.
4. **아주 긴 이야기의 미리보기**
   - 기대: 수십 장의 이미지를 보내지 않는다. 8장에서 끊고 "블록 범위를 골라 나머지를 보세요"라고 알린다.
   - 시험: Task 5 `preview stops at eight pages and says so`
5. **MCP 프로세스의 표준 출력**
   - 기대: 어떤 `console.log`도 프로토콜을 깨지 않는다.
   - 시험: Task 11 `stdio lists the tools and prints nothing else`

## 계획에서 정한 것 (설계와 다른 곳)

1. **모아 보기 길은 POST다** (설계 7.3, 11절은 GET). 경로 목록을 본문으로 받는다.
2. **`list_assets`는 영상 길이를 주지 않는다** (설계 7.2). 길이를 알려면 영상마다 영상을 열어 움직임을 계산해야 해서, 목록이 느려진다. 길이는 `look_at_video`가 준다.
3. **`#n` 거절 문장을 바꿨다** (설계 8.1의 예). "#3으로"처럼 숫자 뒤의 조사가 숫자마다 달라서, 조사가 숫자 뒤에 붙지 않는 문장으로 바꿨다(Task 1).
4. **글자 모양의 기본값**
   - Claude가 색·크기를 빼면 도구가 채운다.
   - 제목: `auto`, 34. 화면의 `textToTitle`과 같다.
   - 사진 위 글자: 흰색, 34, 기울기 0
   - 꾸밈 글자(주황, -12도)는 Claude가 값을 직접 줄 때만 된다.
5. **`openBrowser`는 `src/server/browser.ts`로 옮긴다.** MCP가 서버 전체(`main.ts`)를 불러오지 않고 쓰기 위해서다(Task 6).

---

### Task 1: Claude의 명령 묶음 풀기 (`src/core/batch.ts`)

설계 8.1. 순수 함수다. 파일을 읽지 않는다.

**Files:**
- Create: `src/core/batch.ts`
- Modify:
  - `src/core/assetIndex.ts`: `assetKey`, `assetAspect`를 옮겨 온다.
  - `src/render/StoryView.tsx`: 옮긴 둘을 다시 내보낸다. 지금 쓰는 곳의 import가 바뀌지 않게 하기 위해서다.
- Test: `tests/core/batch.test.ts`

**Interfaces:**
- Consumes:
  - `applyCommand(story, cmd, newId)`, `CommandError`, `Command`, `Aspects`(`src/core/commands.ts`)
  - `indexAssets(list): Map<string, AssetInfo>`(`src/core/assetIndex.ts`)
- Produces:
  ```ts
  export const BATCH_LIMIT = 200;
  export const TITLE_DEFAULTS = { color: 'auto', size: 34 } as const;
  export const LABEL_DEFAULTS = { rotate: 0, color: '#FFFFFF', size: 34 } as const;
  export type BatchCommand = z.infer<typeof BatchCommandSchema>;
  export const BatchCommandSchema: z.ZodType<BatchCommand>;
  /** index는 1부터. message는 `${index}번째 명령: ${reason}`. */
  export class BatchError extends CommandError { readonly index: number }
  export function runBatch(story: Story, commands: BatchCommand[], assets: Map<string, AssetInfo>, newId: () => string): { story: Story; created: string[][] };
  ```

`BatchCommand`는 `Command`와 같은 `type`과 필드 이름을 쓴다. 다른 점은 아래 네 가지다.

- **자료는 경로 문자열로 받는다.** 폴더 기준 상대 경로이고, 구분자는 `/`다. root는 늘 `'activity'`다.
  - `insertPhotos.photos`, `addPhotosToBlock.photos`: `string[]`(1개 이상)
  - `replacePhoto.src`: `string`
  - `insertSequence.video`: `string`
  - `insertSequence.cuts`, `setSequenceCuts.cuts`: `{ path: string; t: number }[]`
- **사실 필드는 받지 않는다.** 도구가 채운다.
  - `takenAt`, `aspect`(사진 입력)
  - `setItemBox`·`reorderPhoto`·`swapPhotos`의 `aspects`
  - `movePhoto`의 `aspect`
- **블록 id 자리에 `"#n"`을 쓸 수 있다.** 그 자리는 `blockId`와 `movePhoto.to.blockId`다.
- **글자 모양은 선택이다.**
  - `setTitle.title`은 `{ text; color?; size? } | null`이다. 빠진 값은 `TITLE_DEFAULTS`로 채운다.
  - `addLabel.label`은 `{ text; x; y; rotate?; color?; size? }`다. 빠진 값은 `LABEL_DEFAULTS`로 채운다.
- `insertGif`, `setGifRange`, `addLogo`는 스키마에 없다.

`runBatch`의 규칙:
- 명령을 차례로 `applyCommand`에 넣는다. 각 명령을 하기 직전의 문서로 다음을 채운다.
  - 사진 입력: `assets.get(assetKey({root:'activity', path}))`의 `takenAt`과 `width/height`
  - `aspects`: 그 블록의 모든 사진에 대해 `assetAspect(item.src, assets)`
  - `movePhoto.aspect`: 옮기는 사진의 `assetAspect`
- `created[i]`는 i번째 명령 뒤에 처음 나타난 블록 id들이다(문서 순서).
- `"#n"`은 `created[n-1]`을 가리킨다. 그 블록이 정확히 하나일 때만 쓸 수 있다.
- 거절 문장(모두 `BatchError(i, …)`). `i`는 1부터 센다:
  - 목록에 없는 경로: `자료 목록에 없는 사진입니다: ${path}`
  - 사진·컷이 아닌 자료(영상, 움짤)를 사진 자리에 줌: `사진이 아닌 자료입니다: ${path}`
  - `insertSequence.video`가 영상이 아님: `영상이 아닌 자료입니다: ${path}`
  - 컷 경로가 `kind: 'cut'`이 아님: `make_cuts로 만든 컷이 아닙니다: ${path}`
  - `n < 1`이거나 `n >= i`: `#${n}은(는) 이 묶음에서 앞에 있는 명령을 가리켜야 합니다`
  - `created[n-1]`의 길이가 1이 아님: `${n}번째 명령이 만든 블록이 ${k}개입니다. #${n} 대신 블록 id를 쓰세요(read_story로 확인).`
  - `applyCommand`가 던진 `CommandError`: 그 문장을 그대로 쓴다.
- 받은 `story`는 바꾸지 않는다.

- [ ] **Step 1: 실패하는 시험 쓰기** (`tests/core/batch.test.ts`)

`AssetInfo`를 직접 만든다. 기본 자료:
- `티샷 사진/IMG 0001.JPG`: 4000×3000, takenAt 0
- `티샷 사진/IMG 0002.JPG`: 3000×4000, takenAt 60_000
- `늦게.jpg`: 4000×3000, takenAt 20·60_000
- `스윙.mp4`: kind video
- `등록/_도구/컷/a.jpg`, `b.jpg`, `c.jpg`, `d.jpg`: kind cut

`newId`는 `id1`, `id2`, …를 내는 계수기다.

```ts
it('fills takenAt and aspect from the asset list', () => {
  const r = runBatch(empty, [{ type: 'insertPhotos', at: 0, photos: ['티샷 사진/IMG 0001.JPG'] }], assets, ids());
  expect(r.story).toEqual(applyCommand(empty, { type: 'insertPhotos', at: 0,
    photos: [{ src: { root: 'activity', path: '티샷 사진/IMG 0001.JPG' }, takenAt: 0, aspect: 4000 / 3000 }] }, ids()));
  expect(r.created).toEqual([[r.story.blocks[0].id]]);
});
it('#n points at the block the n-th command made', () => {
  const r = runBatch(empty, [{ type: 'insertText', at: 0, text: '가' }, { type: 'updateText', blockId: '#1', paragraphs: ['나'] }], assets, ids());
  expect(r.story.blocks[0]).toMatchObject({ type: 'text', paragraphs: ['나'] });
  expect(r.created[1]).toEqual([]);
});
it('#n is refused when that command made two blocks', () => {
  const run = () => runBatch(empty, [
    { type: 'insertPhotos', at: 0, photos: ['티샷 사진/IMG 0001.JPG', '늦게.jpg'] }, // 20분 떨어져 두 묶음
    { type: 'setLayout', blockId: '#1', layout: 'grid' },
  ], assets, ids());
  expect(run).toThrow(new BatchError(2, '1번째 명령이 만든 블록이 2개입니다. #1 대신 블록 id를 쓰세요(read_story로 확인).'));
});
it('#n must point backwards', () => { /* updateText '#2' as the 1st command → BatchError(1, '#2은(는) 이 묶음에서 앞에 있는 명령을 가리켜야 합니다') */ });
it('an unlisted path is refused with its index', () => { /* 2nd command photos ['없는/x.jpg'] → message '2번째 명령: 자료 목록에 없는 사진입니다: 없는/x.jpg' */ });
it('a video in a photo slot is refused', () => { /* '사진이 아닌 자료입니다: 스윙.mp4' */ });
it('a sequence takes cut paths from make_cuts', () => { /* insertSequence video '스윙.mp4', cuts 4 cut paths with t → equals applyCommand with AssetRefs; a photo path as a cut → 'make_cuts로 만든 컷이 아닙니다: …' */ });
it('template bundles get aspects for every photo', () => {
  /* insertPhotos [0001, 0002](2분 차이, 한 묶음) + setLayout '#1' grid + setItemBox on '#1' itemId id2(계수기로 앎) box {...}
     → equals applying the same three Commands by hand with aspects { id2: 4/3, id3: 3/4 } */
});
it('title and label take defaults', () => {
  /* setTitle { text: '1조' } → title { text: '1조', color: 'auto', size: 34 }; addLabel { text: '1조: Allen', x: 0.5, y: 0.1 } → rotate 0, color '#FFFFFF', size 34 */
});
it('gif and logo commands are not in the schema', () => {
  for (const type of ['insertGif', 'setGifRange', 'addLogo']) expect(BatchCommandSchema.safeParse({ type }).success).toBe(false);
});
it('leaves the given story untouched', () => { /* deep-equal snapshot of input before/after a batch that fails at command 2 */ });
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/core/batch.test.ts`
Expected: FAIL. `src/core/batch.ts`가 없다.

- [ ] **Step 3: 구현**
  - `assetKey`와 `assetAspect`를 `src/core/assetIndex.ts`로 옮긴다. `StoryView.tsx`는 `export { assetKey, assetAspect } from '../core/assetIndex'`로 다시 내보낸다.
  - `src/core/batch.ts`를 위의 Interfaces대로 쓴다. 스키마는 `commands.ts`의 `CommandSchema` 꼴을 따른다(`z.discriminatedUnion('type', …)`).

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run tests/core/batch.test.ts && npm run typecheck && npx vitest run --maxWorkers=4`
Expected: 모두 PASS.

- [ ] **Step 5: 커밋**

```bash
git add src/core/batch.ts src/core/assetIndex.ts src/render/StoryView.tsx tests/core/batch.test.ts
git commit -m "feat: claude command batches resolve paths, facts and #n refs"
```

---

### Task 2: 저장소의 Claude 단계 (`applyBatch`, `undoClaude`)

설계 8.2, 8.3, 8.4.

**Files:**
- Modify:
  - `src/core/store.ts`
  - `src/core/versions.ts`: `VersionReason`과 스키마 enum에 `'claude'`를 더한다.
- Test: `tests/core/storeclaude.test.ts`

**Interfaces:**
- Consumes: Task 1의 `runBatch`(시험에서 `run`으로 넘긴다)
- Produces (`src/core/store.ts`):
  ```ts
  export const CLAUDE_PREFIX = 'Claude: ';
  export const LABEL_MAX = 40;
  export const STALE_STORY = '그사이 화면에서 이야기가 바뀌었습니다. read_story로 다시 읽고 고쳐 주세요.';
  export const NOT_CLAUDE_STEP = '가장 최근 고침은 화면에서 한 것입니다. 되돌리려면 화면에서 Ctrl+Z를 눌러 주세요.';
  export const NOTHING_TO_UNDO = '되돌릴 단계가 없습니다.';
  export type BatchRequest = { label: string; rev: number; continue: boolean };
  // StoryStore
  applyBatch(req: BatchRequest, run: (current: Story) => { story: Story; created: string[][] }): Promise<{ story: Story; created: string[][] }>;
  undoClaude(): Promise<Story>;
  ```
- 기록 칸(`Step`)에 `by?: 'claude'`를 더한다.
  - `StepSchema`에서는 `by: z.literal('claude').optional()`이다. 옛 기록 파일도 그대로 읽힌다.
  - `move()`는 칸을 반대쪽으로 옮길 때 `by`도 함께 옮긴다.
  - `StepInfo`(화면에 주는 것)는 바꾸지 않는다.

`applyBatch`의 규칙. `enqueue` 안에서, 아래 순서대로 한다.
1. 지금 문서를 읽는다. `current.rev !== req.rev`이면 `RefusedError(409, STALE_STORY)`를 던진다. `run`을 부르지 않고, 아무것도 쓰지 않는다.
2. 기록을 읽는다. `run(current)`가 던지면 그대로 던지고, 아무것도 쓰지 않는다.
3. 기록 이름을 정한다.
   - 이름 = `CLAUDE_PREFIX` + label.
   - label은 앞뒤 공백을 지우고 `Array.from`으로 앞 40글자만 쓴다.
   - 비었으면 `'고침'`을 쓴다.
4. 합칠지 새 단계인지 정한다.
   - **합치기:** `req.continue`이고 undo의 마지막 칸이 `by === 'claude'`일 때.
     - 그 칸의 `story`는 그대로 둔다.
     - `label`은 새 이름, `at`은 지금 시각이다.
     - 버전은 남기지 않는다.
   - **새 단계:** 그 밖의 모든 경우.
     - 먼저 `writeVersion('claude', current)`를 부른다. 실패하면 `this.log`에 적기만 하고 계속한다. `autoVersion`과 같다.
     - 그다음 `{ story: current, label, at, by: 'claude' }`를 undo에 넣는다(`capped`).
5. `rev = max(current.rev, history.rev) + 1`이다. redo는 비운다. 기록을 쓰고, 문서 `{ ...result.story, rev }`를 쓴다.

`undoClaude`의 규칙(`enqueue` 안):
- undo가 비었으면 `RefusedError(409, NOTHING_TO_UNDO)`
- 마지막 칸의 `by !== 'claude'`면 `RefusedError(409, NOT_CLAUDE_STEP)`
- 그 밖에는 `move('undo', 1)`

- [ ] **Step 1: 실패하는 시험 쓰기** (`tests/core/storeclaude.test.ts`)

`makeClub()`의 roots로 `StoryStore`를 만든다. 사람 고침은 `store.apply({ type: 'insertText', … })`다. `run`은 `(cur) => runBatch(cur, cmds, new Map(), randomUUID)`다(글 명령만 쓰므로 자료 표가 비어도 된다).

```ts
it('a batch is one step named Claude: <label>', async () => {
  const before = await store.load();
  await store.applyBatch({ label: '초안 만듦', rev: before.rev, continue: false }, run([insertText('가'), insertText('나')]));
  expect((await store.history()).undo[0].label).toBe('Claude: 초안 만듦');
  expect((await store.undo())!.blocks).toEqual(before.blocks);
});
it('continue merges into the previous Claude step', async () => {
  /* batch A (continue:false) → batch B (continue:true, rev from A) → history().undo length 1, label 'Claude: B';
     one undo() returns the story before A */
});
it('continue after a human edit makes a new step', async () => { /* A, store.apply(human), B continue:true with fresh rev → undo labels [B, human, A] */ });
it('continue:false always makes a new step', async () => { /* A, B continue:false → 2 steps */ });
it('a stale rev is refused and nothing is written', async () => {
  /* rev = load().rev; apply(human); applyBatch({rev}) rejects { status: 409, message: STALE_STORY }; load() and history() equal to the values after the human edit */
});
it('saving an export does not make the rev stale', async () => { /* rev; recordExport('a.png'); applyBatch({rev}) resolves */ });
it('a claude version is kept before a new step only', async () => {
  /* human insertText first(블록 있는 문서); A → versions() has one reason 'claude' with blocks 1; B continue:true → still one claude version */
});
it('a failing run writes nothing', async () => { /* run throws new CommandError('x') → rejects; rev, history, versions unchanged */ });
it('undoClaude refuses a human step', async () => { /* A, apply(human) → undoClaude rejects 409 NOT_CLAUDE_STEP; story unchanged */ });
it('undoClaude undoes a Claude step', async () => { /* A → undoClaude() returns story before A; history().redo[0].label 'Claude: A' */ });
it('undo then redo keeps the Claude owner', async () => { /* A, undo(), redo(), undoClaude() resolves */ });
it('undoClaude with no steps is refused', async () => { /* 409 NOTHING_TO_UNDO */ });
it('a long label is cut to 40 characters', async () => { /* label 'ㄱ'.repeat(50) → 'Claude: ' + 'ㄱ'.repeat(40); label '   ' → 'Claude: 고침' */ });
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/core/storeclaude.test.ts`
Expected: FAIL. `applyBatch is not a function`

- [ ] **Step 3: 구현.** 위 규칙대로 `store.ts`와 `versions.ts`를 고친다.

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run tests/core/storeclaude.test.ts tests/core/store.test.ts && npm run typecheck && npx vitest run --maxWorkers=4`
Expected: 모두 PASS.

- [ ] **Step 5: 커밋**

```bash
git add src/core/store.ts src/core/versions.ts tests/core/storeclaude.test.ts
git commit -m "feat: store applies a claude batch as one undo step with a rev check"
```

---

### Task 3: 남은 안내 알리기 (UI)

설계 10절.

**Files:**
- Create: `src/core/placeholders.ts`
- Modify:
  - `src/server/app.ts`: `export/prepare`의 답에 `placeholders`를 더한다.
  - `src/web/api.ts`: 내보내기 준비 답의 타입
  - `src/web/ExportDialog.tsx`
  - `src/web/app.css`
- Test:
  - `tests/core/placeholders.test.ts`
  - `tests/server/app.test.ts`: prepare 한 건을 더한다.
  - `tests/web/exportdialog.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  export const PLACEHOLDER_MARK = '✍';
  export type Placeholder = { where: string; text: string };
  export function findPlaceholders(story: Story): Placeholder[];
  export function placeholderSentence(n: number): string; // `아직 채우지 않은 안내 ${n}곳이 있습니다`
  ```
  - 준비 답: `placeholders: Placeholder[]`

**찾는 순서와 `where` 글자.** `i`, `j`는 1부터 센다.
1. 이야기 제목: `이야기 제목`
2. 블록마다 문서 순서로:
   - 글 블록의 문단 하나하나: `${i}번째 블록 글`
   - 묶음·연속 컷 제목: `${i}번째 블록 제목`
   - 사진 제목: `${i}번째 블록 ${j}번째 사진 제목`
   - 사진 위 글자: `${i}번째 블록 ${j}번째 사진 위 글자`

**`text` 글자.** 앞뒤 공백을 지운다. 30글자를 넘으면 앞 30글자 뒤에 `…`를 붙인다.

**판단 기준.** `✍`가 글 어디에 있든 안내로 본다.

**저장 창**
- `placeholders`가 있으면 `export-missing`과 같은 자리·모양의 알림을 보인다.
  - 첫 줄: `placeholderSentence(n)`
  - 이어서 `where: text`를 5개까지 보인다. 더 있으면 `외 ${n - 5}곳`을 붙인다.
- 저장 단추는 막지 않는다.

- [ ] **Step 1: 실패하는 시험 쓰기**

```ts
// tests/core/placeholders.test.ts
it('finds the mark anywhere in titles, paragraphs and labels', () => {
  /* story: title '✍ 제목', text block paragraphs ['보통', 'Theo : ✍ 한 줄 평을 적어 주세요'], sequence title '✍ 이름 : 한 줄 평을 적어 주세요',
     photos block item 2 title '✍ 사진', item 1 label '✍' → where 순서
     ['이야기 제목', '1번째 블록 글', '2번째 블록 제목', '3번째 블록 1번째 사진 위 글자', '3번째 블록 2번째 사진 제목'] */
});
it('ignores text without the mark', () => { expect(findPlaceholders(storyWithout)).toEqual([]); });
it('cuts long text at 30 characters', () => { /* '✍' + 'ㄱ'.repeat(40) → text length 31, ends with '…' */ });
// tests/server/app.test.ts
it('prepare lists placeholders', async () => { /* setTitleText '✍ 제목' 명령 뒤 prepare → placeholders [{ where: '이야기 제목', text: '✍ 제목' }] */ });
// tests/web/exportdialog.test.tsx
it('shows the placeholder notice and still lets you save', async () => { /* plan.placeholders 7개 → '아직 채우지 않은 안내 7곳이 있습니다', 5 lines, '외 2곳', save button enabled */ });
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/core/placeholders.test.ts tests/web/exportdialog.test.tsx`
Expected: FAIL

- [ ] **Step 3: 구현.** UI 작업 규칙을 따른다. 실제 브라우저 증명에서는, 제목에 `✍`가 든 이야기로 저장 창을 연 캡처를 남긴다.

- [ ] **Step 4: 통과 확인**

Run: `npm run typecheck && npx vitest run --maxWorkers=4`
Expected: 모두 PASS.

- [ ] **Step 5: 커밋**

```bash
git add src/core/placeholders.ts src/server/app.ts src/web/api.ts src/web/ExportDialog.tsx src/web/app.css tests/core/placeholders.test.ts tests/server/app.test.ts tests/web/exportdialog.test.tsx
git commit -m "feat: export lists unfilled ✍ placeholders without blocking the save"
```

---

### Task 4: 도구 서버의 Claude 길 (고치기, 되돌리기, 보는 화면 수)

설계 8.1, 8.3, 11절. 새 길은 `src/server/claude.ts`에 둔다. `app.ts`가 더 길어지지 않게 하기 위해서다.

**Files:**
- Create: `src/server/claude.ts`
- Modify: `src/server/app.ts`
  - `claudeRoutes`를 부른다.
  - 변경 알림(`/events`) 연결 수를 폴더별로 센다.
- Test: `tests/server/claude.test.ts`

**Interfaces:**
- Consumes:
  - `runBatch`, `BatchCommandSchema`, `BATCH_LIMIT`(Task 1)
  - `applyBatch`, `undoClaude`(Task 2)
  - `listAssets`, `indexAssets`
- Produces:
  ```ts
  export type ClaudeRouteDeps = {
    activityRoots(req: FastifyRequest): Promise<Roots>;
    storeFor(roots: Roots): StoryStore;
    watchers(roots: Roots): number;
  };
  export function claudeRoutes(app: FastifyInstance, deps: ClaudeRouteDeps): void;
  ```
- 길과 답:
  | 길 | 받는 것 | 돌려주는 것 |
  |---|---|---|
  | `POST /api/activities/:a/commands/batch` | `{ label: string, rev: int ≥ 0, continue: boolean, commands: unknown[] }` | `{ rev: number, created: string[][] }` |
  | `POST /api/activities/:a/claude/undo` | 본문 없음 | `{ rev: number }` |
  | `GET /api/activities/:a/watchers` | | `{ count: number }`(그 폴더의 열린 `/events` 연결 수) |
- 오류는 `RefusedError`로 던진다. `app.ts`의 오류 처리가 상태 코드와 `{ error }`로 바꾼다.

**`commands/batch`의 검사.** 모두 400이다.
- 바깥 모양이 틀림: `고치기 요청이 올바르지 않습니다`
- 명령 수가 1~200이 아님: `한 번에 보낼 수 있는 명령은 1~200개입니다`
- i번째 명령이 `BatchCommandSchema`에 맞지 않음: `${i}번째 명령의 형식이 올바르지 않습니다 (${첫 이슈의 path.join('.')})`. path가 비었으면 괄호를 붙이지 않는다.

**`commands/batch`의 순서**
1. `listAssets(roots.activityDir)`
2. `indexAssets`
3. `store.applyBatch(req, (cur) => runBatch(cur, cmds, assets, randomUUID))`

`BatchError`는 `CommandError`이므로 400이다.

- [ ] **Step 1: 실패하는 시험 쓰기** (`tests/server/claude.test.ts`)

`makeClub({ photos: [{ name: '티샷 사진/IMG 0001.JPG', … }] })`로 만든다. 하위 폴더가 필요하면 시험이 먼저 만든다. 폴더는 `openFolderId`로 열고, 요청은 `buildApp()` + `inject`다.

```ts
it('applies a batch and names the step', async () => {
  /* rev from GET story; POST batch { label: '초안', rev, continue: false, commands: [insertText, updateText '#1'] }
     → 200 { rev: rev + 1, created: [[id], []] }; GET history undo[0].label 'Claude: 초안' */
});
it('fills a photo by its path', async () => { /* insertPhotos ['티샷 사진/IMG 0001.JPG'] → story item src.path matches */ });
it('a stale rev is 409 with the sentence', async () => { /* POST /commands (human) then batch with old rev → 409 { error: STALE_STORY } */ });
it('reports which command failed', async () => { /* 2nd command removeBlock 'nope' → 400, error starts with '2번째 명령: ' */ });
it('refuses a malformed command by index', async () => { /* commands [insertText ok, { type: 'insertText' }] → 400 '2번째 명령의 형식이 올바르지 않습니다 (at)' */ });
it('refuses more than 200 commands', async () => { /* 201 → 400 '한 번에 보낼 수 있는 명령은 1~200개입니다' */ });
it('claude undo refuses a human step', async () => { /* batch, human command, POST claude/undo → 409 NOT_CLAUDE_STEP */ });
it('claude undo reverts a claude step', async () => { /* batch → claude/undo → 200 { rev }; story back */ });
it('counts editors watching a folder', async () => {
  /* app.listen port 0; watchers → { count: 0 }; open fetch to /events (AbortController) and read the first event
     → watchers { count: 1 }; abort → poll until { count: 0 } (1초 안) */
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/server/claude.test.ts`
Expected: FAIL (404)

- [ ] **Step 3: 구현.** 연결 수 세기:
  - `app.ts`의 `/events`에서 `storeFor`와 같은 키(대소문자를 가리지 않는 절대 경로)로 `Map<string, number>`를 늘린다.
  - `close()`에서 줄인다. 0이면 지운다.
  - `deps.watchers`는 이 값을 읽는다.

- [ ] **Step 4: 통과 확인**

Run: `npm run typecheck && npx vitest run --maxWorkers=4`
Expected: 모두 PASS.

- [ ] **Step 5: 커밋**

```bash
git add src/server/claude.ts src/server/app.ts tests/server/claude.test.ts
git commit -m "feat(server): batch, claude undo and watcher count routes"
```

---

### Task 5: 모아 보기와 미리보기 그림

설계 7.3.

**결정(설계와 다름):** 모아 보기 길은 GET이 아니라 POST다. 경로 목록을 본문으로 받기 때문이다.

**Files:**
- Create: `src/core/sheet.ts`
- Modify: `src/server/claude.ts`
- Test:
  - `tests/core/sheet.test.ts`
  - `tests/server/claudeimages.test.ts`

**Interfaces:**
- Consumes:
  - `thumbnail(abs, 1600)`(`src/core/images.ts`)
  - `previewFrame(abs, i)`, `openVideo`(`src/core/video.ts`)
  - `shootStory(story, roots)`, `Shot`(`src/core/export.ts`)
  - `listAssets`, `resolveAsset`
- Produces:
  ```ts
  export const SHEET = { cell: 384, cols: 4, max: 12, quality: 80 } as const;
  export const PREVIEW = { width: 800, pageHeight: 1568, maxPages: 8, quality: 80 } as const;
  /** 1..n 번호를 칸 왼쪽 위에 찍은 JPEG. 칸은 읽는 순서(왼→오, 위→아래). n은 1~12. */
  export async function contactSheet(images: Buffer[]): Promise<Buffer>;
  /** 블록 사진들을 이어 폭 800으로 줄이고 한 장 높이 1568 이하로 나눈 JPEG들. */
  export async function previewPages(shots: Shot[], storyWidth: number): Promise<{ pages: Buffer[]; truncated: boolean }>;
  ```
- 길:
  | 길 | 받는 것 | 돌려주는 것 |
  |---|---|---|
  | `POST /api/activities/:a/contact-sheet` | `{ photos: string[] }` 또는 `{ video: string, frames: int[] }`, 각 1~12개 | `image/jpeg` |
  | `POST /api/activities/:a/preview` | `{ from?: int, to?: int }`(0부터, 둘 다 포함, 빠지면 처음·끝) | `{ pages: string[] /* base64 JPEG */, missing: string[], truncated: boolean }` |

**모아 보기의 모양**
- 열 수는 `min(4, n)`, 줄 수는 `ceil(n / 열)`이다. 칸은 384×384이고 바탕은 `#EEEEEE`다.
- 그림은 칸 안에 다 보이게(contain) 넣는다.
- 번호는 SVG `<text>`(`font-family="Arial, sans-serif"`, 굵게, 흰 글자)를 검은 둥근 사각 위에 그려 `composite`한다.

**모아 보기의 입력과 거절**
- 사진은 목록에 있는 사진·컷만 받는다. 아니면 400 `자료 목록에 없는 사진입니다: ${path}`
- 영상은 목록에 있는 영상만 받는다(`listedVideo`와 같은 검사). 프레임은 `previewFrame`으로 읽는다.
- 프레임이 영상 길이를 벗어나면 `previewFrame`의 문장을 그대로 400으로 돌려준다.

**미리보기**
- 블록 사진을 위에서부터 쌓아 폭 800으로 줄인다.
- 한 장에 다음 블록이 들어가지 않으면 새 장을 시작한다. 한 장보다 높은 블록은 1568씩 잘라 여러 장에 나눈다.
- 8장을 넘으면 8장에서 멈추고 `truncated: true`로 답한다.
- `missing`은 `shootStory`가 준 것의 파일 이름이다.

- [ ] **Step 1: 실패하는 시험 쓰기**

```ts
// tests/core/sheet.test.ts
it('lays out three images in one row', async () => { /* meta of contactSheet(3 solid images) → 1152×384, format jpeg */ });
it('lays out twelve in four columns', async () => { /* 1536×1152 */ });
it('refuses more than twelve', async () => { await expect(contactSheet(thirteen)).rejects.toThrow(); });
it('draws a number in the corner', async () => { /* 모두 회색 그림 → 첫 칸 왼쪽 위 48×48 영역의 픽셀 표준편차 > 20(글자가 있다) */ });
it('packs blocks into pages and splits a tall block', async () => {
  /* shots heights [1200, 4500] at width 1200 → scaled [800, 3000] → page heights [800, 1568, 1432] */
});
it('preview stops at eight pages and says so', async () => { /* one shot 1200×20000 → 8 pages, truncated true */ });
// tests/server/claudeimages.test.ts
it('returns a contact sheet of listed photos', async () => { /* 2 photos → content-type image/jpeg, 768×384 */ });
it('refuses an unlisted photo', async () => { /* 400 '자료 목록에 없는 사진입니다: 없는.jpg' */ });
it('previews the story at 800 wide', async () => { /* insertPhotos 1장 → pages[0] decoded width 800 (Chrome 필요: export.test.ts와 같은 방식) */ });
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/core/sheet.test.ts tests/server/claudeimages.test.ts`
Expected: FAIL

- [ ] **Step 3: 구현.** 위 규칙대로 쓴다.

- [ ] **Step 4: 통과 확인**

Run: `npm run typecheck && npx vitest run --maxWorkers=4`
Expected: 모두 PASS.

- [ ] **Step 5: 커밋**

```bash
git add src/core/sheet.ts src/server/claude.ts tests/core/sheet.test.ts tests/server/claudeimages.test.ts
git commit -m "feat: contact sheets and an 800px story preview for claude"
```

---

### Task 6: 도구 하나만 켜기 (`/api/hello`, `server.json`)

설계 6.2.

**Files:**
- Create:
  - `src/server/discovery.ts`
  - `src/server/browser.ts`: `main.ts`의 `openBrowser`를 옮겨 온다.
- Modify:
  - `src/server/app.ts`: `GET /api/hello`
  - `src/server/main.ts`
- Test:
  - `tests/server/discovery.test.ts`
  - `tests/server/main.test.ts`: 한 건을 더한다.

**Interfaces:**
- Produces (`src/server/discovery.ts`):
  ```ts
  export const APP_NAME = 'club-post-maker';
  export const API_VERSION = 1;
  export const OLD_TOOL = '이전 판의 도구가 켜져 있습니다. 도구 창에서 Ctrl+C로 끄고 다시 켜 주세요.';
  export type ServerInfo = { port: number; pid: number; version: number };
  export type Found = { kind: 'ours'; port: number; version: number } | { kind: 'old'; port: number } | null;
  export function serverFilePath(): string; // path.join(userDir(), 'server.json')
  export async function writeServerFile(info: ServerInfo): Promise<void>;
  export async function removeServerFile(pid: number): Promise<void>; // 파일의 pid가 같을 때만 지운다
  /** ports를 주면 그것만 본다. 안 주면 server.json의 포트, 그다음 LISTEN.port..LISTEN.lastPort. */
  export async function findRunningTool(opts?: { ports?: number[]; timeoutMs?: number }): Promise<Found>;
  export function startDecision(found: Found): { kind: 'start' } | { kind: 'open'; url: string } | { kind: 'refuse'; message: string };
  ```
- `GET /api/hello`는 `{ app: APP_NAME, version: API_VERSION }`를 돌려준다.
- `export function openBrowser(url: string): void`(`src/server/browser.ts`). `main.ts`는 여기서 가져온다. Task 9, 11이 쓴다.

**`findRunningTool`**
- 포트마다 `GET http://127.0.0.1:${p}/api/hello`를 보낸다. 시간 한도는 기본 800ms이고, 포트들은 함께 본다.
- 판단:
  - 200이고 `app === APP_NAME`이면 `ours`다.
  - 404이고 `GET /api/folders`가 200 배열이면 `old`다.
  - 그 밖은 없는 것이다.
- `ours`가 있으면 가장 낮은 포트를 돌려준다. 없고 `old`가 있으면 그것을, 둘 다 없으면 `null`이다.

**`startDecision`**
| found | 결정 |
|---|---|
| `null` | `start` |
| `ours`, 같은 판 | `open`, url `http://127.0.0.1:${port}` |
| `ours`, 다른 판 | `refuse`, `OLD_TOOL` |
| `old` | `refuse`, `OLD_TOOL` |

**`start()`의 순서**
1. `findRunningTool()` → `startDecision`
2. 결정에 따라:
   - `open`: `이미 켜져 있습니다: ${url}`를 찍는다. `CLUB_POST_MAKER_NO_OPEN`이 아니면 브라우저로 연다. 듣지 않고 돌아간다.
   - `refuse`: 문장을 `console.error`로 찍고 `process.exitCode = 1`로 돌아간다.
   - `start`: 지금처럼 듣는다.
3. 들은 뒤 `writeServerFile({ port, pid: process.pid, version: API_VERSION })`를 부른다.
4. `app.addHook('onClose', () => removeServerFile(process.pid))`를 둔다.

- [ ] **Step 1: 실패하는 시험 쓰기**

```ts
it('hello names the app and version', async () => { /* inject GET /api/hello → { app: 'club-post-maker', version: 1 } */ });
it('writes and removes server.json for its own pid only', async () => {
  /* write {port: 1, pid: 111, version: 1}; removeServerFile(222) → file stays; removeServerFile(111) → gone */
});
it('finds our tool on the given ports', async () => { /* buildApp listen port 0 → findRunningTool({ ports: [p] }) → { kind: 'ours', port: p, version: 1 } */ });
it('recognizes an older tool', async () => {
  /* bare Fastify on port 0: GET /api/folders → [], everything else 404 → { kind: 'old', port } */
});
it('finds nothing on a closed port', async () => { /* listen then close → null */ });
it('decides how to start', () => {
  expect(startDecision(null)).toEqual({ kind: 'start' });
  expect(startDecision({ kind: 'ours', port: 4301, version: 1 })).toEqual({ kind: 'open', url: 'http://127.0.0.1:4301' });
  expect(startDecision({ kind: 'ours', port: 4301, version: 2 })).toEqual({ kind: 'refuse', message: OLD_TOOL });
  expect(startDecision({ kind: 'old', port: 4300 })).toEqual({ kind: 'refuse', message: OLD_TOOL });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/server/discovery.test.ts`
Expected: FAIL

- [ ] **Step 3: 구현.** 위 규칙대로 쓴다.

- [ ] **Step 4: 통과 확인**

Run: `npm run typecheck && npx vitest run --maxWorkers=4`
Expected: 모두 PASS.

- [ ] **Step 5: 커밋**

```bash
git add src/server/discovery.ts src/server/browser.ts src/server/app.ts src/server/main.ts tests/server/discovery.test.ts tests/server/main.test.ts
git commit -m "feat(server): one tool per pc, found through server.json and /api/hello"
```

---

### Task 7: 편집 화면이 Claude를 따라온다 (UI)

설계 8.5와 11절의 "화면".

**Files:**
- Modify:
  - `src/core/assetIndex.ts`: `storyRefs`를 `export.ts`에서 옮겨 와 내보낸다.
  - `src/core/export.ts`: 옮긴 것을 쓴다.
  - `src/web/api.ts`: `VersionReason`에 `'claude'`
  - `src/web/VersionPanel.tsx`: `TAGS.claude = 'Claude가 고치기 전'`
  - `src/web/app.css`: `.version-tag.is-claude`
  - `src/web/App.tsx`
- Test:
  - `tests/web/versions.test.tsx`: 한 건
  - `tests/web/editor.test.tsx`: 한 건

**Interfaces:**
- Produces: `export function storyRefs(story: Story): AssetRef[]`(`src/core/assetIndex.ts`). 동작은 지금과 같다.

**자료 목록 다시 읽기.** `Editor`에서 문서가 바뀔 때:
1. `storyRefs(story)` 가운데 자료 표(별칭 포함)에 없는 것의 키들을 정렬해 이어 붙인다.
2. 그 글자가 비지 않았고, 지난번 다시 읽은 때의 글자와 다르면 `api.assets(activity)`를 다시 부른다.
3. 같은 빠진 자료 때문에 되풀이해서 읽지 않는다.
4. 실패하면 있던 목록을 그대로 둔다. 지금의 `focus` 다시 읽기와 같다.

- [ ] **Step 1: 실패하는 시험 쓰기**

```ts
// tests/web/versions.test.tsx
it('tags a claude version', async () => { /* versions [{ reason: 'claude', … }] → 'Claude가 고치기 전' 보임 */ });
// tests/web/editor.test.tsx
it('reloads the asset list when the story shows a new cut', async () => {
  /* api.assets mock: 첫 답은 컷 없음, 둘째 답은 컷 포함. 변경 알림으로 컷을 쓴 sequence 블록이 든 문서가 오면
     api.assets가 두 번 불리고, 회색 칸 대신 컷 그림이 보인다. 같은 문서가 다시 와도 세 번째로 부르지 않는다 */
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/web/versions.test.tsx tests/web/editor.test.tsx`
Expected: FAIL

- [ ] **Step 3: 구현.** UI 작업 규칙을 따른다. 실제 브라우저 증명:
  1. 화면을 열어 둔다.
  2. 다른 프로세스에서 영상 컷 만들기(`POST video/cuts`)와 고치기 묶음(`insertSequence`)을 보낸다.
  3. 창을 누르지 않아도 컷 그림이 보이는 캡처를 남긴다.
  4. 버전 패널의 "Claude가 고치기 전" 캡처를 남긴다.

- [ ] **Step 4: 통과 확인**

Run: `npm run typecheck && npx vitest run --maxWorkers=4`
Expected: 모두 PASS.

- [ ] **Step 5: 커밋**

```bash
git add src/core/assetIndex.ts src/core/export.ts src/web/api.ts src/web/VersionPanel.tsx src/web/app.css src/web/App.tsx tests/web/versions.test.tsx tests/web/editor.test.tsx
git commit -m "feat(web): the editor follows claude's cuts and tags claude versions"
```

---

### Task 8: MCP의 도구 연결 (`connect.ts`, `client.ts`)

설계 6.1, 6.2. 아직 SDK는 쓰지 않는다.

**Files:**
- Create:
  - `src/mcp/client.ts`
  - `src/mcp/connect.ts`
  - `bin/start-tool.mjs`: MCP가 도구를 켤 때 실행하는 파일
- Test:
  - `tests/mcp/client.test.ts`
  - `tests/mcp/connect.test.ts`

**Interfaces:**
- Consumes: `findRunningTool`, `API_VERSION`, `OLD_TOOL`(Task 6)
- Produces:
  ```ts
  // src/mcp/client.ts
  export const TOOL_GONE = '도구와 연결이 끊겼습니다. 다시 시도해 주세요.';
  export class ToolError extends Error { readonly gone: boolean }
  export class ToolClient {
    constructor(readonly base: string, fetchImpl?: typeof fetch);
    get<T>(path: string): Promise<T>;
    post<T>(path: string, body?: unknown): Promise<T>;
    image(path: string, body?: unknown): Promise<Buffer>; // body가 있으면 POST, 없으면 GET
  }
  // src/mcp/connect.ts
  export const REPO_ROOT: string; // import.meta.url에서 두 단계 위
  export const START_FAILED = '도구를 켜지 못했습니다. 저장소 폴더에서 npm start를 실행해 주세요.';
  export type ConnectDeps = { find?: () => Promise<Found>; launch?: (repoRoot: string) => void; timeoutMs?: number; pollMs?: number };
  export async function ensureTool(deps?: ConnectDeps): Promise<ToolClient>;
  export function launchTool(repoRoot: string): void;
  /** 한 번 찾은 도구를 쓰다가, ToolError.gone이 나면 다음 부름에서 다시 찾는다. */
  export function toolGetter(deps?: ConnectDeps): { get(): Promise<ToolClient>; forget(): void };
  ```

**`ToolClient`의 오류**
| 상황 | 던지는 것 |
|---|---|
| 2xx가 아니고 본문이 `{ error }` | `ToolError(error)` |
| 그 밖의 2xx 아님 | `ToolError('도구가 ${status}로 답했습니다')` |
| fetch 자체가 실패 | `ToolError(TOOL_GONE)`, `gone = true` |

**`ensureTool`**
- `find()`의 결과로 정한다.
  - `ours`이고 같은 판이면, 그 포트의 `ToolClient`를 돌려준다.
  - 다른 판이거나 `old`면 `ToolError(OLD_TOOL)`를 던지고 켜지 않는다.
  - `null`이면 `launch(REPO_ROOT)`를 한 번 부른다. 그다음 `pollMs`(500) 간격으로 `find()`를 다시 본다.
- `timeoutMs`(90_000, 화면 빌드를 포함한다) 안에 `ours`가 나오지 않으면 `ToolError(START_FAILED)`를 던진다.

**`launchTool`**
- 환경에 `CLUB_POST_MAKER_NO_OPEN=1`을 더해 `bin/start-tool.mjs`를 실행한다.
  - Windows: `cmd.exe /d /s /c start "동호회 글 만들기" /min "<node>" "<bin/start-tool.mjs>"`로 실행한다. 최소화된 별도 콘솔 창이 생기고, 사용자는 그 창을 닫아 끌 수 있다. `detached: true`, `stdio: 'ignore'`, `windowsHide: true`, `windowsVerbatimArguments: true`로 둔다.
  - 그 밖의 OS: `spawn(process.execPath, [script], { detached: true, stdio: 'ignore' })` 뒤 `unref()`
- 어느 경우든 MCP가 끝나도 도구는 남는다.

**`bin/start-tool.mjs`**
1. `import { register } from 'tsx/esm/api'; register();`
2. `dist/web/index.html`이 없으면 `node node_modules/vite/bin/vite.js build`를 저장소 폴더에서 동기로 돌린다(`stdio: 'inherit'`). 창에 진행이 보인다.
3. `await import('../src/server/main.ts')`의 `start()`를 부른다.

- [ ] **Step 1: 실패하는 시험 쓰기**

```ts
// tests/mcp/client.test.ts — buildApp listen port 0
it('returns json', async () => { /* new ToolClient(base).get('/api/folders') → [] */ });
it('passes the server sentence through', async () => {
  /* post('/api/folders', { path: '상대/경로' }) rejects ToolError with the server's sentence, gone false */
});
it('marks a closed tool as gone', async () => { /* app.close() then get → ToolError(TOOL_GONE), gone true */ });
// tests/mcp/connect.test.ts — fakes only, launchTool은 부르지 않는다
it('uses a running tool without launching', async () => { /* find → ours 4301 v1; launch spy not called; client.base 'http://127.0.0.1:4301' */ });
it('launches once and waits', async () => { /* find → null, null, ours; launch called once with REPO_ROOT; pollMs 1 */ });
it('refuses an old tool', async () => { /* find → old → ToolError(OLD_TOOL), launch not called */ });
it('gives up after the timeout', async () => { /* find → null always, timeoutMs 20, pollMs 5 → ToolError(START_FAILED) */ });
it('re-resolves after the tool goes away', async () => {
  /* toolGetter({ find }) get() twice → find called once; forget(); get() → find called again */
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/mcp`
Expected: FAIL

- [ ] **Step 3: 구현.** 위 규칙대로 쓴다. Windows에서 `cmd start`의 따옴표는 경로에 공백이 있어도 되게 만든다. 손으로 한 번 확인하되, 사용자의 실제 폴더는 쓰지 않는다. 확인 방법과 결과는 보고에 적는다.

- [ ] **Step 4: 통과 확인**

Run: `npm run typecheck && npx vitest run --maxWorkers=4`
Expected: 모두 PASS.

- [ ] **Step 5: 커밋**

```bash
git add src/mcp/client.ts src/mcp/connect.ts bin/start-tool.mjs tests/mcp/client.test.ts tests/mcp/connect.test.ts
git commit -m "feat(mcp): find, start and talk to the local tool"
```

---

### Task 9: MCP 도구 (1) — 폴더와 자료 살펴보기

설계 7.1, 7.2의 앞 8개 도구.

**Files:**
- Modify:
  - `package.json`: `@modelcontextprotocol/server@^2.5.0`(dependencies), `@modelcontextprotocol/client@^2.5.0`(devDependencies)
  - `package-lock.json`
- Create:
  - `src/mcp/server.ts`
  - `src/mcp/assetTools.ts`
  - `src/mcp/format.ts`
  - `tests/helpers/mcp.ts`
- Test: `tests/mcp/assettools.test.ts`

**Interfaces:**
- Consumes:
  - `ToolClient`, `ToolError`(Task 8)
  - `pickCandidates`(`src/core/motion.ts`)
  - Task 4·5의 길
- Produces:
  ```ts
  // src/mcp/server.ts
  export type McpDeps = { tool(): Promise<ToolClient>; forget(): void; openBrowser(url: string): void };
  export function createMcpServer(deps: McpDeps): McpServer; // import { McpServer } from '@modelcontextprotocol/server'
  // tests/helpers/mcp.ts
  export async function connectMcp(): Promise<{ client: Client; base: string; folder: string /* 폴더 id */; folderDir: string; opened: string[]; close(): Promise<void> }>;
  ```
- `createMcpServer`:
  - `new McpServer({ name: 'club-post-maker', version: '0.1.0' }, { instructions: INSTRUCTIONS })`로 만든다. `INSTRUCTIONS`는 Task 10이 채우고, 그 전에는 빈 문자열을 둔다.
  - 도구 처리기를 감싼다. `ToolError`를 잡아 `{ content: [{ type: 'text', text: e.message }], isError: true }`로 돌려준다. `e.gone`이면 `deps.forget()`을 부른다.
- MCP 프로세스 안에 폴더별 마지막 자료 목록(`Map<folderId, AssetInfo[]>`)을 둔다. 번호로 자료를 가리킬 때 쓴다.
- `connectMcp`:
  1. `makeClub`으로 임시 폴더를 만든다. 자료는 `티샷 사진/IMG 0001.JPG`(4000×3000, 한 시각), `티샷 사진/IMG 0002.JPG`(3000×4000, 2분 뒤), 그리고 `makeVideo`로 만든 `스윙 영상.mp4`(2초)다.
  2. `buildApp`을 port 0으로 띄우고 `openFolderId`를 부른다.
  3. `InMemoryTransport.createLinkedPair()`로 `Client`와 `createMcpServer({ tool: async () => new ToolClient(base), forget() {}, openBrowser: (u) => opened.push(u) })`를 잇는다. `InMemoryTransport`는 `@modelcontextprotocol/client`에서 import한다. 두 끝은 같은 패키지에서 와야 한다.

**도구 (입력은 zod 객체, `folder`는 폴더 id)**
| 도구 | 입력 | 하는 일과 돌려주는 글 |
|---|---|---|
| `list_folders` | `{ query?: string }` | `GET /api/folders`. 이름·경로에 query가 든 것만 보인다. 한 줄에 `id`, 이름, 경로, 없어진 폴더면 `(없음)` |
| `browse_dirs` | `{ path?: string }` | `GET /api/dirs?path=`. 지금 경로, 위 폴더, 하위 폴더 이름들 |
| `open_folder` | `{ path?: string; id?: string }`, 정확히 하나 | id면 목록에서 경로를 찾는다. `POST /api/folders {path}` 뒤 `GET watchers`가 0이면 `openBrowser(\`${base}/#/${id}\`)`. 글: `폴더를 열었습니다: <이름> (id <id>)`, 이어서 `편집 화면을 열었습니다` 또는 `편집 화면이 이미 열려 있습니다` |
| `list_assets` | `{ folder }` | `GET assets`, `GET story`, `GET /api/config`. 한 줄에 하나씩 `${n}. [사진|영상|컷|움짤] ${path} · ${찍은 시각 YYYY-MM-DD HH:mm 또는 '시각 없음'} · ${w}×${h}${이야기에 씀이면 ' · 이야기에 씀'}`. 끝에 `회원: …`. 목록을 폴더별로 기억한다 |
| `look_at_photos` | `{ folder; items: (int \| string)[] }`, 1~12개 | `POST contact-sheet {photos}`. 이미지 하나와 `1 = <path>` 줄들 |
| `look_at_photo` | `{ folder; item: int \| string }` | `GET image?root=activity&path=&size=1600`을 sharp로 긴 변 1024 이하 JPEG(품질 80)로 만든다. 이미지와 경로·크기 글 |
| `look_at_video` | `{ folder; item: int \| string; frames?: int[] }`, frames는 1~12개 | `GET video/sheet?path=`. frames가 없으면 `pickCandidates(sheet.motion, 30, 12)`. `POST contact-sheet {video, frames}`. 글: `영상 길이 ${duration.toFixed(1)}초(${frameCount}프레임)`, 이어서 `${n} = 프레임 ${f} (${(f/30).toFixed(2)}초${sheet.candidates.includes(f) ? ', 도구 후보' : ''})` |
| `make_cuts` | `{ folder; video: int \| string; frames: int[] }`, 4~6개 | `POST video/cuts {path, frames}`. 글에 edit_story에 그대로 넣을 `video`와 `cuts: [{ path, t }]`를 JSON으로 준다 |

- 번호 `int`는 그 폴더의 마지막 `list_assets` 목록의 순번(1부터)이다.
- 목록이 없는데 번호를 주면 isError `먼저 list_assets로 자료 목록을 읽어 주세요`
- 범위 밖 번호는 isError `${n}번 자료가 목록에 없습니다`
- 경로 문자열은 그대로 쓴다.

- [ ] **Step 1: 실패하는 시험 쓰기** (`tests/mcp/assettools.test.ts`)

```ts
it('lists folders and opens the editor once', async () => {
  /* list_folders → text contains the folder id; open_folder { id } → opened.length 1, url ends '#/' + id;
     an /events connection open → open_folder again → opened.length stays 1, text '편집 화면이 이미 열려 있습니다' */
});
it('lists assets with numbers and members', async () => { /* text has '1. [사진] 티샷 사진/IMG 0001.JPG', '[영상] 스윙 영상.mp4', '회원:' */ });
it('looks at photos by number', async () => {
  /* list_assets then look_at_photos { items: [1, 2] } → one image content, decoded 768×384; text '1 = 티샷 사진/IMG 0001.JPG' */
});
it('numbers need a listing first', async () => { /* fresh client: look_at_photo { item: 1 } → isError '먼저 list_assets로 자료 목록을 읽어 주세요' */ });
it('looks at one photo at most 1024 on the long edge', async () => { /* image long edge ≤ 1024 */ });
it('looks at video frames and makes cuts', async () => {
  /* look_at_video → image + '영상 길이 2.0초'; make_cuts with 4 frames from the text → text has cuts JSON with 4 paths under 등록/_도구/컷 */
});
it("a moved folder comes back as the server's sentence", async () => {
  /* fs.rename(folderDir) then list_assets → isError, text is the server's Korean 404 sentence; next call still answers */
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/mcp/assettools.test.ts`
Expected: FAIL

- [ ] **Step 3: 구현.**
  - `npm install @modelcontextprotocol/server@^2.5.0`와 `npm install -D @modelcontextprotocol/client@^2.5.0`를 실행한다.
  - SDK v2의 import를 쓴다: `McpServer`(`@modelcontextprotocol/server`), `Client`·`InMemoryTransport`(`@modelcontextprotocol/client`).
  - `registerTool(name, { description, inputSchema: z.object(...) }, handler)` 꼴로 등록한다. 설명은 한국어로 쓴다.

- [ ] **Step 4: 통과 확인**

Run: `npm run typecheck && npx vitest run --maxWorkers=4`
Expected: 모두 PASS.

- [ ] **Step 5: 커밋**

```bash
git add package.json package-lock.json src/mcp/server.ts src/mcp/assetTools.ts src/mcp/format.ts tests/helpers/mcp.ts tests/mcp/assettools.test.ts
git commit -m "feat(mcp): folder and asset tools with reduced images"
```

---

### Task 10: MCP 도구 (2) — 이야기 고치기, 미리보기, 저장, 안내

설계 7.2의 뒤 5개 도구, 7.4, 8절, 9절.

**Files:**
- Create:
  - `src/mcp/storyTools.ts`
  - `src/mcp/guide.ts`
- Modify: `src/mcp/server.ts`
- Test: `tests/mcp/storytools.test.ts`

**Interfaces:**
- Consumes:
  - `BatchCommandSchema`, `BATCH_LIMIT`(Task 1)
  - `placeholderSentence`(Task 3)
  - Task 3·4·5의 길
  - `connectMcp`(Task 9)
- Produces:
  ```ts
  // src/mcp/guide.ts
  export const INSTRUCTIONS: string;
  export function draftPostPrompt(folder: string, note?: string): string;
  ```

**도구**
| 도구 | 입력 | 하는 일과 돌려주는 글 |
|---|---|---|
| `read_story` | `{ folder }` | `GET story`. 아래 "read_story의 글"을 따른다 |
| `edit_story` | `{ folder; label: string; rev: int; continue: boolean; commands: BatchCommand[] }`, commands는 1~200개 | `POST commands/batch`. 이어서 `GET story`로 새로 생긴 블록을 설명한다: `고쳤습니다. 새 판(rev) ${rev}`, 그리고 만든 블록마다 `${i}번째 명령 → 블록 ${id} (${종류}${사진이면 ': 사진 ' + itemId + '=' + path 목록})`. 새 판은 고치기 답의 것을 쓴다 |
| `preview_story` | `{ folder; from?: int; to?: int }` | `POST preview`. 장마다 이미지 하나. 글: `${pages.length}장`, `missing`이 있으면 `회색 칸으로 남는 자료: …`, truncated면 `8장까지만 보였습니다. 블록 범위를 골라 나머지를 보세요.` |
| `undo` | `{ folder }` | `POST claude/undo`. 글: `되돌렸습니다. 새 판(rev) ${rev}` |
| `save_image` | `{ folder }` | `POST export/prepare` 뒤 `POST export/commit { token, format: 'png', maxHeight: 10000 }`. 화면의 기본값(`ExportDialog`)과 같다. 글: 저장한 파일 경로들, stale 이름, 회색 칸 자료, 그리고 `placeholders`가 있으면 `placeholderSentence(n)`과 `where: text` 줄들 |

**read_story의 글**
- 첫 줄: `판(rev) ${rev} / 제목: ${title}`
- 다음 줄: `블록 번호는 0부터다. at=n은 n번 블록 바로 앞, 블록 수와 같으면 맨 끝이다.`
- 블록마다 `[${i}] ${id} ${종류}`를 쓰고, 종류에 따라 덧붙인다.
  - 글: 문단들
  - 사진 묶음: 배치(`auto` 등, 자유 배치면 `직접 놓음`), 묶음 제목, 사진마다 `itemId=path`, 사진 제목, 사진 위 글자(`labelId: text`)
  - 연속 컷: 영상 경로, 컷 `path@t`, 제목

**바로가기:** `registerPrompt('draft_post', { title: '등록 초안 만들기', description, argsSchema: z.object({ folder: z.string(), note: z.string().optional() }) }, …)`. 메시지는 `user` 역할의 글 하나(`draftPostPrompt`)다.

**`INSTRUCTIONS`**
- 설계 9절을 한국어로 옮긴다. 순서, 고르기, 놓기, 글, 연속 컷, 사진 위 글자, 하지 않는 것, 거절받았을 때를 모두 담는다.
- 아래 줄은 글자 그대로 넣는다.
  - `연속 컷 제목에는 안내만 둔다: ✍ 이름 : 한 줄 평을 적어 주세요`
  - `사용자에게서 새로 시킴을 받아 처음 고칠 때는 continue: false, 같은 시킴을 마무리하며 다시 고칠 때는 continue: true로 보낸다.`
  - `edit_story에는 read_story나 앞선 edit_story가 알려 준 판(rev)을 함께 보낸다. 판이 달라 거절되면 read_story로 다시 읽고, 사람이 고친 것을 살려서 다시 보낸다.`
  - `사용자가 준 말과 사진에서 본 것만 쓴다. 사실을 지어내지 않는다.`
  - `회원 한 줄 평은 쓰지 않는다. 사용자가 시킬 때만 쓴다.`
  - `꾸밈 글자(기울인 주황 글자: rotate -12, color #F2792B)는 사용자가 시킬 때만 쓴다.`
- 길이는 4000자 안이다.

`draftPostPrompt`는 폴더와 덧붙인 말을 넣고, 9절의 순서대로 하라고 지시한다.

- [ ] **Step 1: 실패하는 시험 쓰기** (`tests/mcp/storytools.test.ts`)

```ts
it('drafts, refines as one step and undoes it', async () => {
  /* read_story → rev; edit_story { label: '초안 만듦', rev, continue: false, commands: [insertText, insertPhotos ['티샷 사진/IMG 0001.JPG', '티샷 사진/IMG 0002.JPG'], setTitle '#2' { text: '✍ 제목' }] }
     → text '새 판(rev) ' + (rev+1), '사진 '; edit_story continue:true rev+1 updateText … → GET history undo labels ['Claude: …'] (1칸);
     undo tool → GET story equals the first read */
});
it('a human edit in between makes edit_story ask for a re-read', async () => {
  /* edit_story ok → POST /commands (human) → edit_story with old rev → isError, text STALE_STORY */
});
it('undo refuses the human step', async () => { /* … → isError NOT_CLAUDE_STEP */ });
it('previews at 800 wide', async () => { /* preview_story → image content decoded width 800 */ });
it('saves and lists placeholders', async () => {
  /* after a '✍' title: save_image → text has '등록', '아직 채우지 않은 안내 1곳이 있습니다' */
});
it('offers the draft_post prompt', async () => { /* listPrompts has 'draft_post'; getPrompt({ folder: 'x' }) text includes 'x' and 'list_assets' */ });
it('only the four looking tools return images', async () => {
  /* call all 13 tools once with valid args(동일 세션). content에 type 'image'가 있는 도구 이름 집합 ==
     {'look_at_photos','look_at_photo','look_at_video','preview_story'}; 모든 image의 긴 변 ≤ 1568 */
});
it('the instructions carry the fixed lines', async () => { /* client.getInstructions() contains each 글자 그대로 줄 */ });
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/mcp/storytools.test.ts`
Expected: FAIL

- [ ] **Step 3: 구현.** 위 규칙대로 쓴다.

- [ ] **Step 4: 통과 확인**

Run: `npm run typecheck && npx vitest run --maxWorkers=4`
Expected: 모두 PASS.

- [ ] **Step 5: 커밋**

```bash
git add src/mcp/storyTools.ts src/mcp/guide.ts src/mcp/server.ts tests/mcp/storytools.test.ts
git commit -m "feat(mcp): story tools, the draft_post prompt and drafting instructions"
```

---

### Task 11: MCP 시작 파일, 등록 안내, 표준 입출력 시험

설계 5절 1, 11절의 "안내 문서".

**Files:**
- Create:
  - `src/mcp/main.ts`
  - `bin/mcp.mjs`
- Modify:
  - `package.json`: `"mcp": "node bin/mcp.mjs"`
  - `README.md`
- Test: `tests/mcp/stdio.test.ts`

**Interfaces:**
- Consumes:
  - `createMcpServer`(Task 9)
  - `toolGetter`(Task 8)
  - `openBrowser`(`src/server/browser.ts`, Task 6)
- Produces: 실행 파일 `bin/mcp.mjs`

**`src/mcp/main.ts`**
1. 맨 먼저 `console.log = console.error`, `console.info = console.error`로 바꾼다. 표준 출력은 프로토콜만 쓴다.
2. `const t = toolGetter()`로 `createMcpServer({ tool: t.get, forget: t.forget, openBrowser })`를 만든다.
3. `new StdioServerTransport()`(`@modelcontextprotocol/server/stdio`)에 연결한다.
4. 시작할 때 도구를 찾거나 켜지 않는다. 첫 도구 부름 때 한다.

**`bin/mcp.mjs`**
1. `import { register } from 'tsx/esm/api'; register();`
2. `await import('../src/mcp/main.ts')`

**README의 "Claude와 함께 쓰기" 절**
- Claude 데스크톱 앱 등록:
  - 설정 → 개발자 → 설정 편집으로 `claude_desktop_config.json`을 연다.
  - 다음을 넣는다. `<저장소 폴더>`는 자리표시다.
    ```json
    { "mcpServers": { "club-post-maker": { "command": "node", "args": ["<저장소 폴더>\\bin\\mcp.mjs"] } } }
    ```
  - `node`를 찾지 못하면 `node.exe`의 전체 경로를 쓴다.
- Claude Code 등록: `claude mcp add club-post-maker -- node <저장소 폴더>/bin/mcp.mjs`
- 쓰는 법: "등록 초안 만들기" 바로가기, 또는 "○○ 폴더로 등록 초안 만들어 줘"
- 사진이 나가는 때와 크기: 모아 보기 1568px, 한 장 1024px, 미리보기 폭 800px. 그 밖의 도구는 글자만 준다.
- 도구가 꺼져 있으면 Claude가 최소화된 "동호회 글 만들기" 창으로 켠다. 끄려면 그 창을 닫는다.
- 이전 판의 도구가 켜져 있을 때 보이는 문장과 할 일

- [ ] **Step 1: 실패하는 시험 쓰기** (`tests/mcp/stdio.test.ts`)

```ts
it('stdio lists the tools and prints nothing else', async () => {
  /* StdioClientTransport({ command: process.execPath, args: [path to bin/mcp.mjs], env: { ...process.env, CLUB_POST_MAKER_HOME: tmp }, stderr: 'pipe' })
     (import from '@modelcontextprotocol/client/stdio') → client.connect → listTools names sorted ==
     ['browse_dirs','edit_story','list_assets','list_folders','look_at_photo','look_at_photos','look_at_video','make_cuts','open_folder','preview_story','read_story','save_image','undo'];
     listPrompts names ['draft_post']; client.close(). 연결이 깨지지 않았다(=표준 출력에 프로토콜 밖의 글이 없다). */
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/mcp/stdio.test.ts`
Expected: FAIL. `bin/mcp.mjs`가 없다.

- [ ] **Step 3: 구현.** 위 규칙대로 쓴다.

- [ ] **Step 4: 통과 확인**

Run: `npm run typecheck && npx vitest run --maxWorkers=4`
Expected: 모두 PASS.

- [ ] **Step 5: 커밋**

```bash
git add src/mcp/main.ts bin/mcp.mjs package.json README.md tests/mcp/stdio.test.ts
git commit -m "feat(mcp): stdio entry and how to register it with claude"
```
