# 자유 배치와 사진 도구 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 사진 묶음의 템플릿을 "처음 자리"로 바꾸고, 사진을 끌어 옮기기·크기 바꾸기·자르기·돌리기·바꾸기·맞바꾸기·다른 묶음으로 옮기기를 화면·키보드·명령으로 할 수 있게 하되, 옛 문서는 글자 하나까지 그대로 그리고 저장한다.

**Architecture:** 사진마다 있어도 되는 `box`·`zoom`·`turn`을 문서에 더한다(하나라도 있으면 문서 버전 2, 없으면 1). 자리 계산은 모두 `src/core/place.ts`의 순수 함수이고 그리기(`StoryView`), 명령(`applyCommand`), 편집 화면이 같은 함수를 부른다. 화면의 손짓은 미리 보기로 얹었다가 `Command` 하나로 끝나며, main의 작업 기록(10단계)·버전 기록·작업 파일은 새 값을 그대로 싣고 다닌다.

**Tech Stack:** Node 24 + TypeScript ESM, zod, Vitest(core는 node, web은 파일 머리의 `// @vitest-environment jsdom`, 실제 브라우저는 playwright-core의 Chrome/Edge 채널), Fastify, React 19, sharp. 새 의존성 없음.

**Spec:** docs/superpowers/specs/2026-12-12-free-placement-design.md (+ the approved sample docs/superpowers/specs/2026-12-12-free-placement-ux-sample.html). 아래에서 "설계 N절"은 이 문서다. 구현자는 자기 작업이 가리키는 절을 읽는다.

**줄 번호:** `src/web/StoryPane.tsx`, `Toolbar.tsx`, `FocusDrag.tsx`, `LabelLayer.tsx`, `src/render/*`, `src/core/layout.ts`, `types.ts`, `export.ts`의 줄 번호는 `feat/free-placement`의 de45783 기준이고 Task 0의 합치기로 바뀌지 않는다(`export.ts`만 9행 뒤가 한 줄 밀린다). `commands.ts`, `store.ts`, `labels.ts`, `workfiles.ts`, `App.tsx`, `useStory.ts`는 합친 뒤의 모습이라 이름으로 가리킨다. `app.css`는 선택자 이름과 합친 뒤(efbdabc)의 줄 번호로 가리킨다. **앞 작업이 고친 파일은 그 뒤 작업에서 줄 번호가 밀린다**(예: Task 12가 `StoryPane.tsx`를 고친 뒤로 그 파일의 줄 번호는 모두 어긋난다). 구현자는 코드를 함수·선택자 이름으로 찾고, 줄 번호는 찾을 곳의 짐작으로만 쓴다.

## Global Constraints

- 원본 사진·영상은 읽기만 한다. 돌리기·자르기·바꾸기는 `story.json`의 숫자일 뿐이고 돌린 파일을 만들지 않는다.
- 쓰는 곳은 `assertWritable`(`src/core/paths.ts`)이 받는 곳뿐이다: `<활동>\등록\_도구\`, `<활동>\등록\`의 내보낸 파일과 `작업 파일\*.cpm.json`, `<동호회>\_등록도구\`, 사용자 설정 폴더. 이 기능은 새 파일·새 폴더·새 서버 길을 만들지 않는다.
- 서버는 `127.0.0.1`에서만 듣는다(`src/server/main.ts`의 `LISTEN`). 인터넷을 쓰지 않는다. 바이너리·글꼴을 내려받지 않는다. 새 의존성을 넣지 않는다.
- 테스트와 구현자는 사용자의 실제 폴더(`G:\`, Downloads, Documents)를 읽지도 쓰지도 않는다. OS 임시 폴더만 쓴다: `makeClub()`(`tests/helpers/fixtures.ts`), `npx tsx scripts/demo-club.ts`, 임시 `CLUB_POST_MAKER_HOME`.
- 화면 글과 거절 문장은 한국어이고 이 계획에 적힌 글자 그대로다. 영어 오류 문장을 화면에 내지 않는다.
- 그리기는 하나다: 화면·미니맵·버전 미리 보기·내보내기가 같은 `StoryView`를 쓴다. 자리를 계산하는 코드를 `src/core/place.ts` 밖에 두지 않는다.
- **`box`·`zoom`·`turn`이 하나도 없는 문서는 그린 HTML과 적히는 JSON이 지금과 글자 하나까지 같다.** Task 1의 기준 파일(`tests/render/baseline/`, `tests/core/baseline/`)이 이것을 잰다. 어떤 작업도 기준 파일을 다시 쓰지 않는다(`vitest -u` 금지).
- 명령은 순수 함수다: `applyCommand(story, cmd, newId)`는 파일을 읽지 않는다. 화면은 문서를 직접 고치지 않고 명령만 보낸다. 손짓 하나(끌기 한 번, 단추 한 번, 0.4초 안의 키 묶음)는 명령 하나이고 작업 기록 한 칸이다.
- 같은 묶음의 두 칸은 겹치지 않는다. 가장자리가 맞닿는 것은 겹침이 아니다. 칸은 묶음 폭 안의 정수 px이다.
- 값: 이야기 폭 `story.width`(1200). `MIN_SIDE = 80`, `MAX_BUNDLE_HEIGHT = 20000`, `MIN_ASPECT = 0.05`, `MAX_ASPECT = 20`, `MISSING_ASPECT = 4/3`, `zoom` 1~4(소수 둘째 자리, 1은 적지 않는다), `turn` 90·180·270(0은 적지 않는다), 한 묶음 4장(`MAX_PER_BLOCK`), 작업 기록 10단계(`HISTORY_LIMIT`).
- 화면 값(화면 px, 배율과 상관없다): 끌기 문턱 4, 맞춤 거리 6, 밖으로 나가는 거리 40, 묶음 위·아래 띠 18%(`EDGE_BAND`), 모으는 시간 400ms(`NUDGE_SETTLE_MS`), 안내선 색 `--guide: #d4537e`. 움직임은 `--t-fast 120ms`, 160ms, `--t-mid 200ms`, `--t-slow 280ms`, `--ease-out`.
- 문서 버전: `version = docVersion(문서)`. 저장소가 쓰는 문서는 늘 이 값이다. 버전 3 이상은 열지 않는다.
- 지금의 키는 그대로다: Alt+↑/↓(블록 옮기기), 글자의 화살표와 `[` `]`, Delete, Esc, Ctrl+Z/Y, Ctrl+휠·Ctrl+`+ − 0`(종이 배율).
- 옛 테스트를 지우거나 약하게 해서 통과시키지 않는다. 약속이 바뀐 테스트는 그 작업이 이름을 대며 다시 쓴다.
- 작업마다 `npm run typecheck`와 `npx vitest run`이 모두 통과한 뒤 커밋한다. "모두 통과"의 기준은 Task 0이 적은 efbdabc의 45개 파일·759개 테스트이고, 작업마다 그 기준에 앞 작업들과 그 작업이 더한 테스트를 더한 것이 모두 통과해야 한다(빠지는 것은 작업이 이름을 대며 다시 쓰거나 지운 테스트뿐이다). 영상·ffmpeg 테스트는 같은 PC에서 다른 세션이 테스트를 돌리면 시간 초과가 날 수 있다: 그 파일만 다시 돌려 보고 판단한다.
- 원격에 올리지 않는다(push 없음). 합치지 않는다(merge는 Task 0의 컨트롤러뿐). 커밋 메시지는 저장소의 꼴(`feat: …`, `fix: …`, `feat(web): …`, 영어 소문자)이고 끝의 꼬리표는 구현자 자신의 세션 설정을 따른다.
- **UI 작업 규칙**(작업에 `UI`라고 적힌 것): `frontend-design:frontend-design` 스킬을 적용한다. `docs/superpowers/specs/2026-12-12-editor-ui-redesign-design.md`를 따른다(색은 `src/web/tokens.css` 변수만, 문구 규칙, 6절의 움직임, `prefers-reduced-motion`이면 자리 움직임 없음). 새 아이콘 단추에는 `aria-label`과 `title`. 끝에 실제 브라우저로 증명한다: `npx tsx scripts/demo-club.ts`로 임시 동호회를 만들고, 임시 `CLUB_POST_MAKER_HOME`으로 `npm run build:web` 뒤 `npx tsx src/server/main.ts`를 띄우고, `PUT /api/config`로 그 폴더를 고른 뒤 playwright-core(`chromium.launch({ channel: 'chrome' })`, 없으면 `'msedge'`)로 조작해 캡처를 `.superpowers/shots/free-placement/task-N-*.png`(git이 무시한다)에 남기고 보고에 경로와 본 것을 적는다. 끝나면 서버와 임시 폴더를 치운다.

## Design amendments

설계가 알 수 없었던 것(main에 먼저 들어가는 작업 기록 10단계·버전 기록·작업 파일)과 만나며 정한 것. 설계 17절에도 같은 내용을 적었다.

1. **통째로 바꾸는 길도 버전을 다시 정한다.** 설계 5.5는 `applyCommand`만 `version`을 적는다. 되돌리기·다시 하기·여러 단계 건너뛰기(`move`), 버전으로 되돌리기와 작업 파일 불러오기(`replace`), 깨진 문서 되살리기(`recover`)도 쓰는 문서에 `version: docVersion(문서)`를 적는다 — 이 길들은 `applyCommand`가 본 적 없는 문서(손으로 고친 작업 파일 등)를 쓴다.
2. **작업 파일의 겉 `version`은 1 그대로다.** 겉 포장은 바뀌지 않았다. 안의 `story`가 제 버전(1 또는 2)을 싣는다. `parseWorkFile`의 "더 새 문서" 검사는 저장소와 같은 `isNewerDocument`(이제 3 이상)를 쓴다. 버전 파일과 작업 기록의 칸도 `StorySchema`로 읽으므로 버전 2 문서를 그대로 싣는다 — 이 빌드가 쓴 것을 이 빌드가 거절하는 일이 없다.
3. **이 기능이 없는 빌드가 만나는 것**(설계 5.5의 "옛 빌드"에 더한다): 버전 2 칸이 든 작업 기록 목록은 빈 것으로 읽고(설계대로), 버전 2 문서가 든 버전 파일은 목록에서 빠질 뿐 지워지지 않으며, 버전 2 문서가 든 작업 파일은 `이 문서는 더 새로운 도구로 만든 것입니다…`로 거절한다.
4. **`storyFault`가 새 값을 본다.** 작업 파일 불러오기는 명령이 만들 수 없는 문서를 거절한다: 일부 사진에만 `box`가 있는 묶음, `repairBoxes(칸들, 폭)`이 바꾸는 칸들(겹침, 폭 밖, 소수, 0 크기), `cleanZoom(zoom) !== zoom`인 확대. 묶음 높이는 보지 않는다(얼린 템플릿은 20,000을 넘을 수 있다, 설계 4.2). 버전 숫자는 보지 않는다(1번이 고쳐 적는다).
5. **자르기 상태의 키도 0.4초 모아서 명령 하나로 보낸다.** 설계 9.8은 휠과 옮기기 화살표만 모은다. 기록이 10단계뿐이라 자르기의 화살표·`+`·`−`를 키마다 보내면 열 번에 기록이 다 찬다.
6. **"먼저 보내기"는 되돌리기·다시 하기·작업 내역의 건너뛰기 셋 모두에 건다.** 설계 9.8은 되돌리기·다시 하기만 말한다(건너뛰기는 그 뒤에 생겼다).
7. **끝에서 끝까지 시험의 "되돌리기를 끝까지"는 10단계 안에서 한다.** 설계 11.5의 7: 그 흐름이 처음 손댄 뒤로 보내는 명령을 10개 이하로 두고 그만큼 되돌린다. 11번째 손짓 뒤에는 템플릿 상태가 되돌리기에서 사라지고 돌아가는 길은 템플릿 단추다 — Task 7의 저장소 시험이 앞의 것을, Task 8이 템플릿 단추까지를 적는다.
8. **`setLayout`의 작업 기록 이름을 바꾼다:** `배치를 격자로 바꿈` → `격자로 자리 다시 잡음`. 화면에서 `배치`라는 말이 `자리 다시 잡기`로 바뀐다(설계 9.6). 저장·기록 설계 2.1의 표가 한 줄 달라지므로 화면 세션에 알린다.
9. **사진을 다른 묶음으로 옮기면 고른 것이 그 사진을 따라간다.** 설계 9.8의 예(Alt+Shift+↓를 두 번)가 이것을 깔고 있으나 적혀 있지 않다. 옮긴 뒤 `{ blockId: 새 묶음, itemId }`를 고른다.
10. **포인터로 끌 때의 `maxY`는 명령의 높이 한계도 지킨다:** `min(시작할 때 묶음 높이, max(20000, 그 높이) − 사진 높이)`. 설계 9.2의 값만 쓰면 19,200px보다 긴 묶음에서 화면이 놓게 해 준 자리를 명령이 거절한다.
11. **Tab으로 간 `사진 n / m 고르기` 단추에서 Enter:** 이미 고른 사진이면 자르기로 들어간다(설계 9.8의 "사진을 고르고 Enter"가 키보드만으로 되게).
12. **`resizeStep`과 `snapResize`의 인자를 채운다.** 설계 7.4의 글은 "아래 끝의 한계는 `max(20000, 시작할 때 묶음 높이)`", "이끄는 쪽은 시작 크기와 견준다", 7.5는 "비율을 지킬 때는 이끄는 쪽만 붙는다"고 하나 함수의 인자에 그 값들이 없다. `resizeStep`의 `opts`에 `maxBottom`과 `start`를, `snapResize`에 `lead`를 더한다.
13. **돌린 사진은 180도도 감싸는 요소로 그린다.** 설계 8.3은 180도를 `img`의 `transform`에 적고 만드는 쪽에 맡겼다. 세 각도를 한 가지 모양(`span.turn`)으로 정해 시험이 하나의 DOM을 잰다.

## Pre-flight rulings (2026-12-12)

실행 전 점검(`.superpowers/sdd/2026-12-12-free-placement/preflight-scan.md` 3절의 P1–P30)에 따라 고친 곳. 고친 내용은 그 작업의 글 안에 있고, 아래는 어디를 고쳤는지만 적는다.

- P1 — Task 19 Step 1: Task 8의 툴바 테스트를 이름을 대며 새 단추 이름 `한 줄로 자리 다시 잡기`로 다시 쓴다(접지 않는다).
- P2 — Task 11 Step 3: `turnPhoto`의 새 `focus`를 `round4`로 반올림한다. 네 번 돌리면 처음 값과 똑같다.
- P3 — Task 13 Interfaces·Step 1·4·5: 휠·키·밀대의 확대 값은 `cleanZoom`을 지나 `holdPreview`에 얹고 보낸다. 기대하는 `focus`도 반올림한 확대 값으로 셈한다.
- P4 — Task 6 Step 1·2, Task 24 Step 3: 줄무늬 시험은 `zoom: 2`와 폭 1px 줄로 한다. Task 6은 옛 코드에서 실패하는 것을 먼저 본다.
- P5 — Task 14 Files·Step 5: `BlockHandles.tsx`의 `EDGE`·`SCROLL_STEP`을 내보낸다(하는 일은 그대로).
- P6 — Task 21 Files·Interfaces·Step 1·5: `flyPhoto`에 `duration`(기본 460)을 더하고, 사진 옮기기는 280을 준다.
- P7 — Task 17 Step 1·3: 손잡이는 `want`에서 자기가 맡은 가장자리만 가장자리 좌표로 읽는다(설계 7.4). `'s'`의 예는 `B(0,0,400,550)`.
- P8 — Task 17 Step 1: 글자 당기기 시험은 `.label`을 60×40으로 재게 하고(rotate 0) `x: 0.7`을 기대한다.
- P9 — Design amendments 7, Review Focus 1, Task 7·8: 11번 옮기기 시험은 Task 7이 앞부분만, Task 8이 템플릿 단추까지 전부 적는다.
- P10 — Task 12 Step 1·2: `leaving the editor sends the waiting value`는 고치기 전후 모두 통과하는 지킴 시험이다.
- P11 — Task 12 Step 1·3: `stubApi`에 `api.history`·`api.jump`를 더하고, `useStory`는 `before`를 ref로 읽는다.
- P12 — Task 13 Files·Interfaces: Consumes에 `resolvedLayout`, Files에 `Toolbar.tsx`의 `effectiveLayout` import 줄과 쓰는 줄(이름으로).
- P13 — Task 13 Interfaces: `ctxOf`는 `indexAssets`로 자료 표를 만든다.
- P14 — Task 13 Interfaces(`pull`), Task 14 Step 1·5: `pull`은 `pointerup` 뒤에 `click`도 내고, 고르기는 지금처럼 `onClick`에 둔다.
- P15 — 머리의 줄 번호, Task 13·14·17·18·19·21의 Files와 Step: 줄 번호는 짐작이고 이름으로 찾는다. `Toolbar.tsx` 347-376행, `app.css`는 efbdabc의 줄 번호와 선택자.
- P16 — Task 4 Interfaces: 도움 파일의 `storyOf`를 다른 이름으로 들인다.
- P17 — Task 5 Files·Step 1: `show()`에 사진 주소 인자를 더하고, "칸 전체"는 안쪽 점들로 잰다.
- P18 — Task 8 Step 1: `labels.test.ts`의 `setLayout` 여섯 줄을 모두 새 이름으로.
- P19 — Task 19 Files·Step 1: `toolbar.test.tsx` 343·345행의 두 검사를 새 이름으로.
- P20 — Task 20 Files·글: `Icon.tsx`에 `chevron-left`.
- P21 — Task 21 Step 1: `document.elementFromPoint`는 `Object.defineProperty`로 정의한다.
- P22 — Task 25 Interfaces·Step 1·3: 복사본에 `normalizeBundle`(설계 6.10), 섞인 묶음을 복제하는 시험.
- P23 — Task 25 Interfaces·Step 1: 복제 뒤 고르기는 `renderPane`과 `show()`로 잰다.
- P24 — Task 18 Step 1·3: 키의 `resizeStep` `opts`(`start`, `min`, `maxBottom`)를 다시 적고, Shift+[의 예에 "새 묶음에서".
- P25 — Task 23 Interfaces·Step 3: StoryPane의 새 props `replacing`, `onCancelReplace`. Esc의 차례는 StoryPane이 정한다.
- P26 — Task 24 Step 1: 2배는 밀대로(`setZoom` 하나), 명령 수는 `GET /api/activities/:a/history`로 세고, 0.25 배율의 옮기기는 Alt를 누른 채.
- P27 — Task 14 Step 7: 프레임 시간은 보고만 하고 통과·실패의 기준이 아니다.
- P28 — Task 0, Global Constraints: Task 0은 컨트롤러가 끝냈다(c37f844). 기준은 efbdabc의 45개 파일·759개 테스트.
- P29 — File Structure: 새 명령 9개.
- P30 — Task 13 Step 1: 키는 `ArrowRight ×2, ArrowUp; …`처럼 적고, 휠의 포인터 자리 `p`를 준다.
- R1 — Task 1(실행 중 판정): `renderStoryHtml`은 `story.css`를 통째로 품으므로, 그리기 기준 파일은 그 글을 `/* story.css */`로 바꾼 HTML을 잰다(`tests/helpers/sampleStories.ts`의 `withoutStoryCss`). `story.css`에 규칙을 더하는 작업(Task 5 등)도 기준 파일은 그대로 통과한다. HTML을 기준 파일과 견주는 시험은 이 도움 함수를 쓴다.

## Review Focus

설계가 깔고 있으나 그 시험 목록(11절)에는 없는 것. 사용자를 물 가능성이 큰 순서.

1. **10단계 기록과 손짓의 수.** 사진을 열한 번 옮기면 템플릿 상태가 되돌리기에서 사라진다. 키를 누르고 있거나 0.4초 안에 이어 누른 것이 한 칸이 아니면 화살표 몇 번에 기록이 다 찬다. → Task 8 `after 11 moves the template state is out of undo; the template button brings it back`(Task 7이 앞부분을 `after 11 moves the template state is out of undo`로 쓰고 Task 8이 이 이름으로 넓힌다), Task 13 `crop keys inside 0.4 s are one command`, Task 18 `a held arrow key is one command`.
2. **옮긴 뒤 고른 것.** 사진을 다른 묶음·새 묶음으로 옮긴 뒤 고른 것이 풀리면 도구 띠가 사라지고 Alt+Shift+↓를 이어 누를 수 없다. → Task 21 `released over the middle of another bundle: movePhoto to that block, and the photo is still selected there`, Task 22 `pressing twice moves twice`.
3. **끊긴 끌기.** Alt를 누른 채 끌다가 Alt+Tab, 창 밖에서 놓기, `pointercancel`·`lostpointercapture`, 끄는 도중 문서가 바뀜(다른 창, 되돌리기). 명령은 가지 않고 미리 보기와 안내선이 걷히고 도구 띠가 돌아와야 한다. → Task 14 `a cancelled or lost pointer ends the drag with no command`, Task 17 `a lost pointer on a handle sends nothing`.
4. **자르기에서 휠.** 사진 위에서 휠을 굴리면 확대만 되고 작업 면은 굴러가지 않아야 한다(React의 `onWheel`은 `preventDefault`가 듣지 않는다). 사진 밖의 휠은 평소대로 굴리고 Ctrl+휠은 종이 배율이다. → Task 13 `wheel over the cropped photo is prevented; outside it is not; Ctrl+wheel is left alone`, Task 24(작업 면의 `scrollTop`이 그대로).
5. **다른 기능의 파일을 지나는 왕복.** 얼린 폭 26px 칸(80보다 작다), 확대 1.01, 돌린 사진이 든 문서가 작업 파일로 나갔다 들어오고, 버전으로 남았다 되돌려진다. `storyFault`가 명령이 쓴 것을 하나라도 거절하면 사용자는 자기가 방금 내보낸 파일을 못 연다. → Task 2 `a version-2 story survives the history file, a version file and a work file`, Task 7 `storyFault accepts what setItemBox writes`, Task 11 `storyFault accepts every zoom setZoom writes`.

## File Structure

```
src/core/place.ts            새 파일. 자리의 모든 계산(작업마다 처음 쓰는 함수를 더한다)
src/core/types.ts            Box, Turn, PhotoItem의 세 값, docVersion
src/core/commands.ts         새 명령 9개, normalizeBundle, storyFault의 새 검사
src/core/labels.ts           새 명령의 작업 기록 이름
src/core/store.ts            KNOWN_VERSION 2, 통째로 바꾸는 길의 version
src/core/export.ts           사진마다의 그림 한도
src/render/StoryView.tsx     bundleGeometry로 그리기, zoom·turn
src/web/bundle.ts            새 파일. 묶음의 비율 목록·상태 글자
src/web/photoDrag.ts         새 파일. 끌기의 순수 규칙(문턱, 안·밖, 놓을 곳, 다음 놓을 곳)
src/web/CropLayer.tsx        새 파일(FocusDrag.tsx를 대신한다)
src/web/PhotoHandles.tsx     새 파일. 손잡이 여덟 개
src/web/StoryPane.tsx        사진 끌기, 자르기 상태, 키, 알림, 놓을 곳
src/web/Toolbar.tsx          사진 띠·묶음 띠·자르기 띠
src/web/useStory.ts, App.tsx 먼저 보내기, 바꾸기의 자료 칸 연결
tests/helpers/bundles.ts, sampleStories.ts, weblayout.ts   새 도움 파일
```

---

### Task 0: main을 합치고 확인한다 (컨트롤러가 한다) — 끝남

**상태: 컨트롤러가 끝냈다. 구현자는 이 작업을 하지 않는다.** 합치기 커밋은 c37f844이고, 그 뒤 d6c16cc와 efbdabc가 흔들리던 테스트를 고쳤다. 기준은 efbdabc에서 `npx vitest run`의 45개 파일·759개 테스트가 모두 통과한 것이다. Step 4의 이름은 모두 있다(실행 전 점검).

**Files:** 없음(합치기 커밋뿐)

- [x] **Step 1:** 두 기능이 main에 있는지 본다: `git merge-base --is-ancestor ef08d92 main && git merge-base --is-ancestor e29ee25 main && echo ok` → `ok`. 아니면 여기서 멈춘다.
- [x] **Step 2:** `git checkout feat/free-placement && git merge main`. 이 브랜치는 `docs/`만 바꿨으므로 충돌이 없어야 한다.
- [x] **Step 3:** `npm ci`(잠금 파일이 달라졌을 때), `npm run typecheck`, `npx vitest run` → 그 시점 main과 같은 수의 테스트가 모두 통과. 그 수를 적어 둔다(뒤 작업의 "모두 통과"의 기준). **적은 기준: efbdabc에서 45개 파일, 759개 테스트**(합친 뒤 d6c16cc·efbdabc가 더한 테스트를 포함한다).
- [x] **Step 4:** 이 계획이 기대는 이름이 있는지 본다. 하나라도 다르면 계획을 먼저 고친다.
  `grep -n "export function storyFault\|export const MAX_PER_BLOCK" src/core/commands.ts` · `grep -n "setItemBox\|setLayout:" src/core/labels.ts` · `grep -n "HISTORY_LIMIT = 10\|KNOWN_VERSION = 1\|private async move\|private async replace\|private async recover\|export function isNewerDocument" src/core/store.ts` · `grep -n "isNewerDocument(json.story)\|WORK_VERSION = 1" src/core/workfiles.ts` · `grep -n "jump\|adopt" src/web/useStory.ts`
- [x] **Step 5:** 올리지 않는다.

### Task 1: 기준 남기기

**Files:** Create `tests/helpers/sampleStories.ts`, `tests/render/baseline.test.ts`, `tests/core/baseline.test.ts`. 생기는 파일 `tests/render/baseline/*.html`, `tests/core/baseline/story-v1.json`. `src/`는 고치지 않는다.

**Interfaces:** Produces:
```ts
// tests/helpers/sampleStories.ts
export type Sample = { name: string; story: Story; ctx: RenderCtx };
/** assets: a.jpg 1600×1200(topLuma 0.2), b.jpg 900×1600(0.8), c.jpg 1600×1200(0.5), d.jpg 1200×1600(0.5). urlFor: ref => `/img/${ref.path}`, logoUrl '/logo.png' */
export const sampleCtx: RenderCtx;
export const SAMPLES: Sample[];
export const SCRIPT: Command[];
```
`SAMPLES`의 이름과 내용: `layout-auto|row|column|bigTop|grid|half`(a,b,c,d 네 장 한 묶음, 그 `layout`), `titles-labels`(묶음 제목 `color: 'auto'`, 사진 제목, 기울인 자유 글자 둘, `focus: {x:0.2,y:0.8}`), `missing-photo`(자료 목록에 없는 `없음.jpg`), `sequence`(컷 4개, 제목), `gif`(자료 목록에 있는 움짤 하나와 없는 움짤 하나), `text-logo`(문단 둘인 글 + 로고 블록). `SCRIPT`: 빈 문서에서 시작해 main의 명령 21종(`insertPhotos` … `setTitleText`)을 모두 한 번 이상 쓰는 명령 열.

- [ ] **Step 1:** 테스트를 쓴다.
```ts
// tests/render/baseline.test.ts
test.each(SAMPLES)('$name renders the same HTML as before free placement', async ({ name, story, ctx }) => {
  await expect(renderStoryHtml(story, ctx)).toMatchFileSnapshot(`./baseline/${name}.html`);
});
// tests/core/baseline.test.ts
test('the script uses every command main has', () => expect(new Set(SCRIPT.map((c) => c.type)).size).toBe(21));
test('a story made by the old commands is saved with the same bytes', async () => {
  let n = 0;
  const story = SCRIPT.reduce((s, c) => applyCommand(s, c, () => `id${++n}`), emptyStory('기준'));
  await expect(JSON.stringify(story, null, 2) + '\n').toMatchFileSnapshot('./baseline/story-v1.json');
});
```
- [ ] **Step 2:** `npx vitest run tests/render/baseline.test.ts tests/core/baseline.test.ts` → 첫 실행이 기준 파일 12개를 쓴다. 한 번 더 돌려 통과.
- [ ] **Step 3:** 기준이 실제로 재는지 본다: `tests/render/baseline/layout-grid.html`의 숫자 하나를 바꾸고 돌리면 실패 → 되돌린다.
- [ ] **Step 4:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 5:** 커밋 `test: baseline HTML and saved JSON of documents before free placement`

### Task 2: 문서와 버전

**Files:** Modify `src/core/types.ts`(7행 `PhotoItem`, 27행 `Story`, 35-41행 `PhotoItemSchema`, 73-80행 `StorySchema`), `src/core/layout.ts:3`, `src/core/commands.ts`(`applyCommand`의 끝), `src/core/store.ts`(`KNOWN_VERSION`, `move`, `replace`, `recover`). Test `tests/core/types.test.ts`, `tests/core/commands.test.ts`, `tests/core/history.test.ts`, `tests/core/workfiles.test.ts`, 그리고 "더 새 문서"를 `version: 2`로 적은 옛 테스트 셋.

**Interfaces:** Produces:
```ts
// src/core/types.ts
export type Box = { x: number; y: number; w: number; h: number };
export type Turn = 90 | 180 | 270;
export type PhotoItem = { …지금 그대로; box?: Box; zoom?: number; turn?: Turn };
export type Story = { version: 1 | 2; …지금 그대로 };
/** 어느 사진 묶음의 어느 사진에든 box, zoom, turn 가운데 하나라도 있으면 2, 아니면 1 */
export function docVersion(story: Story): 1 | 2;
// src/core/layout.ts
export type Rect = Box;
```

- [ ] **Step 1:** 실패하는 테스트를 쓴다.
```ts
// tests/core/types.test.ts
test('a photo may carry box, zoom and turn, and they survive parsing', () => {
  const item = { id: 'i', src: { root: 'activity', path: 'a.jpg' }, focus: { x: 0.5, y: 0.5 }, labels: [], box: { x: 0, y: 0, w: 400, h: 300 }, zoom: 1.5, turn: 90 };
  const story = { version: 2, rev: 0, title: 't', width: 1200, exports: [], blocks: [{ id: 'p', type: 'photos', layout: 'row', items: [item] }] };
  expect(StorySchema.parse(story)).toEqual(story);
  const bad = (patch: object) => StorySchema.safeParse({ ...story, blocks: [{ ...story.blocks[0], items: [{ ...item, ...patch }] }] }).success;
  expect(bad({ turn: 45 })).toBe(false);
  expect(bad({ box: { x: 'a', y: 0, w: 1, h: 1 } })).toBe(false);
  expect(StorySchema.safeParse({ ...story, version: 3 }).success).toBe(false);
});
test('docVersion is 2 when any photo has box, zoom or turn, else 1', …); // 세 값 각각 하나씩, 그리고 emptyStory → 1
// tests/core/commands.test.ts
test('applyCommand writes the version from the content', () => {
  // 옛 문서 + setTitleText → version 1, JSON.stringify 결과에 '"box"', '"zoom"', '"turn"'이 없다
  // { version: 1, 사진 하나에 zoom: 2 } + setTitleText → version 2
  // { version: 2, 새 값 없음 } + setTitleText → version 1
});
// tests/core/history.test.ts — story.json을 손으로 적는다: version 2, 한 묶음 두 사진 box (0,0,600,400), (600,0,600,400)
test('a version-2 story survives the history file, a version file and a work file', async () => {
  await store.apply({ type: 'setTitleText', title: '새 제목' });
  const back = await store.undo();
  const boxes = (s: Story) => (s.blocks[0] as PhotosBlock).items.map((i) => i.box);
  const want = [{ x: 0, y: 0, w: 600, h: 400 }, { x: 600, y: 0, w: 600, h: 400 }];
  expect(back!.version).toBe(2); expect(boxes(back!)).toEqual(want);
  await store.saveVersion('auto');
  const [v] = await store.versions();
  expect(boxes(await store.version(v!.id))).toEqual(want);
  const file = await writeWorkFile(roots, store, '왕복', false, now);
  const raw = JSON.parse(await fs.readFile(file, 'utf8'));
  expect(raw.version).toBe(1); expect(raw.story.version).toBe(2);      // 겉은 1, 안의 문서는 2
  expect(parseWorkFile(JSON.stringify(raw), roots).story.version).toBe(2);
});
test('restoring a version-1 snapshot over a version-2 story writes version 1, and undo brings version 2 back', …);
test('importing a story whose version does not match its content writes the computed version', async () => {
  // importStory({ ...emptyStory('t'), version: 1, blocks: [사진 하나에 zoom: 2] }) → 돌려준 문서와 story.json 모두 version 2
});
test('a story file with version 3 is refused and nothing is written', …); // StoryVersionError, 폴더의 파일 목록이 그대로
```
- [ ] **Step 2:** 옛 테스트 셋의 "더 새 문서"를 3으로 바꾼다(약속은 그대로다): `tests/core/store.test.ts`의 `['a later version', { version: 2, …`, `tests/server/app.test.ts`의 `JSON.stringify({ version: 2, rev: 9, …`, `tests/core/workfiles.test.ts`의 `story: { ...emptyStory('t'), version: 2 }`. 작업 파일 겉의 `version: 2`를 거절하는 테스트는 그대로 둔다.
- [ ] **Step 3:** `npx vitest run tests/core` → 새 테스트 실패(`box` 키가 지워진다, `docVersion`이 없다)
- [ ] **Step 4:** `types.ts`: 설계 5.1·5.2 그대로(`BoxSchema`, `PhotoItemSchema`의 `box`·`zoom`·`turn` 셋 다 `.optional()`, `StorySchema.version`은 `z.union([z.literal(1), z.literal(2)])`). `docVersion`을 구현한다. `layout.ts`의 `Rect`를 `Box`의 다른 이름으로 바꾼다.
- [ ] **Step 5:** `commands.ts`: `applyCommand`가 돌려주기 직전에 `s.version = docVersion(s)`.
- [ ] **Step 6:** `store.ts`: `KNOWN_VERSION = 2`. `move`, `replace`, `recover`가 쓰는 문서에 `version: docVersion(그 문서)`를 적는다(돌려주는 값과 파일이 같아야 한다). `workfiles.ts`와 `versions.ts`는 고치지 않는다(`WORK_VERSION`은 1 그대로).
- [ ] **Step 7:** `npm run typecheck && npx vitest run` → 통과(기준 테스트 포함)
- [ ] **Step 8:** 커밋 `feat: photo box, zoom and turn in the document; version 2 when any is present`

### Task 3: `place.ts` — 묶음의 칸 읽기

**Files:** Create `src/core/place.ts`, `tests/core/place.test.ts`, `tests/helpers/bundles.ts`

**Interfaces:** Consumes: `Box`, `Turn`, `PhotoItem`, `PhotosBlock`, `docVersion`(Task 2), `computeLayout`, `Layout`(`src/core/layout.ts`). Produces:
```ts
// src/core/place.ts
export const MISSING_ASPECT = 4 / 3;
export function turnedAspect(aspect: number, turn?: Turn): number;      // 90·270이면 1/aspect
export function isFree(block: PhotosBlock): boolean;                    // 사진이 있고 모든 사진에 box가 있다
export function hits(a: Box, b: Box): boolean;                          // 설계 7.2
export function pushDown(placed: Box[], box: Box): Box;                 // 설계 7.6
export function repairBoxes(boxes: Box[], width: number): Box[];        // 설계 7.6
/** aspects: items 순서의, 돌리기 전 비율. 템플릿·섞인 묶음은 computeLayout 그대로, 직접 놓은 묶음은 repairBoxes와 가장 아래 끝. */
export function bundleGeometry(block: PhotosBlock, aspects: number[], width: number): Layout;
export function coverSize(aspect: number, box: { w: number; h: number }, zoom: number): { w: number; h: number }; // 설계 7.10
export function zoomOf(item: PhotoItem): number;                        // 없으면 1, 1~4로 자른다
// tests/helpers/bundles.ts
export const B = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h });
export const ref = (p: string): AssetRef => ({ root: 'activity', path: p });
export function photoItem(id: string, over?: Partial<PhotoItem>): PhotoItem;                  // src ref(`${id}.jpg`), focus 0.5/0.5, labels []
export function bundle(id: string, items: PhotoItem[], layout?: LayoutKind): PhotosBlock;     // 기본 'auto'
export function freeBundle(id: string, boxes: Record<string, Box>, layout?: LayoutKind): PhotosBlock; // 사진 id = 키, 키 순서, 기본 'row'
export function storyOf(...blocks: Block[]): Story;                                           // rev 0, title 't', width 1200, version은 docVersion
export function boxesOf(story: Story, blockId: string): Record<string, Box | undefined>;      // 사진 id → box
export const ids = () => { let n = 0; return () => `n${++n}`; };
export function seeded(seed: number): () => number;                                          // mulberry32, 0~1
```

- [ ] **Step 1:** 실패하는 테스트를 쓴다(`tests/core/place.test.ts`).
```ts
test('hits: touching edges do not overlap', () => {
  expect(hits(B(0,0,400,800), B(400,0,400,800))).toBe(false);
  expect(hits(B(0,0,400,800), B(399,0,400,800))).toBe(true);
});
test('pushDown moves below the lowest box it overlaps (예 9)', () =>
  expect(pushDown([B(0,0,600,400)], B(300,200,600,400))).toEqual(B(300,400,600,400)));
test('repairBoxes leaves correct boxes alone', () => {
  const ok = [B(0,0,400,800), B(400,0,400,800), B(800,0,400,800)];
  expect(repairBoxes(ok, 1200)).toEqual(ok);
});
test('repairBoxes rounds, clamps into the width and pushes later boxes down', () => {
  expect(repairBoxes([B(-10.4,-5,1300.6,0)], 1200)).toEqual([B(0,0,1200,1)]);
  expect(repairBoxes([B(1000,0,400,300)], 1200)).toEqual([B(800,0,400,300)]);
  expect(repairBoxes([B(0,0,600,400), B(300,200,600,400)], 1200)).toEqual([B(0,0,600,400), B(300,400,600,400)]);
});
test('repairBoxes on 200 random sets: integers, inside the width, no overlap, and a second pass changes nothing', …); // seeded(1), 1~4칸, 값 -500~2500의 소수
test('bundleGeometry: template and mixed bundles are computeLayout; a turned photo flips its aspect', () => {
  const t = bundle('p', [photoItem('a'), photoItem('b'), photoItem('c')], 'row');
  expect(bundleGeometry(t, [0.5,0.5,0.5], 1200)).toEqual({ height: 800, rects: [B(0,0,400,800), B(400,0,400,800), B(800,0,400,800)] }); // 예 1
  t.items[0]!.box = B(5,5,10,10);                                   // 섞인 묶음
  expect(bundleGeometry(t, [0.5,0.5,0.5], 1200)).toEqual(computeLayout([0.5,0.5,0.5], 'row', 1200));
  const r = bundle('q', [photoItem('a', { turn: 90 }), photoItem('b')], 'row');
  expect(bundleGeometry(r, [1.5,1.5], 1200)).toEqual(computeLayout([1/1.5,1.5], 'row', 1200));
});
test('bundleGeometry: a free bundle is its repaired boxes and its height is the lowest bottom', () =>
  expect(bundleGeometry(freeBundle('p', { a: B(0,0,600,400), b: B(300,200,600,400) }), [1,1], 1200))
    .toEqual({ height: 800, rects: [B(0,0,600,400), B(300,400,600,400)] }));
test('coverSize (예 13)', () => expect(coverSize(1.5, { w: 600, h: 600 }, 2)).toEqual({ w: 1800, h: 1200 }));
test('zoomOf: none is 1, a hand-edited value is cut to 1..4', …);   // undefined→1, 9→4, 0.5→1, 2.5→2.5
test('isFree needs a photo and a box on every photo', …);
```
- [ ] **Step 2:** `npx vitest run tests/core/place.test.ts` → 실패(모듈 없음)
- [ ] **Step 3:** `tests/helpers/bundles.ts`와 `src/core/place.ts`의 위 함수들을 구현한다. `repairBoxes`의 차례는 설계 7.6 그대로다: `items` 순서로 반올림 → `w`를 `[1, width]`, `h`를 1 이상 → `x`를 `[0, width − w]`, `y`를 0 이상 → 앞에서 받아들인 칸과 겹치면 `pushDown`.
- [ ] **Step 4:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 5:** 커밋 `feat: place.ts reads a bundle's boxes (template, mixed, free)`

### Task 4: 그리기 — `StoryView`가 `box`를 그린다

**Files:** Modify `src/render/StoryView.tsx:2,20,46-49,128-148`. Test `tests/render/storyview.test.tsx`, `tests/render/baseline.test.ts`, `tests/render/browser.test.ts`

**Interfaces:** Consumes: `bundleGeometry`, `isFree`, `MISSING_ASPECT`(Task 3), `SAMPLES`, `sampleCtx`(Task 1), `B`, `freeBundle`, `storyOf`(Task 3. `tests/render/storyview.test.tsx`에는 이미 지역 함수 `storyOf(blocks, width)`가 있으므로 도움 파일의 것은 다른 이름으로 들인다: `import { storyOf as storyOfBlocks } from '../helpers/bundles'`. 지역 함수는 그대로 둔다). Produces:
```ts
// src/render/StoryView.tsx — 지금의 aspectOf(src, ctx)를 대신한다(내보낸다)
export function assetAspect(src: AssetRef, assets: Map<string, AssetInfo>): number;  // 자료 목록의 가로/세로, 없으면 MISSING_ASPECT
```

- [ ] **Step 1:** 실패하는 테스트를 쓴다.
```ts
// tests/render/storyview.test.tsx — 그린 HTML을 JSDOM으로 읽는 지금 방식 그대로
test('a free bundle draws each figure at its box and is as tall as the lowest bottom', () => {
  // freeBundle('p', { a: B(0,0,400,300), b: B(600,100,400,500) })
  // figure[data-item-id="b"].style: left 600px, top 100px, width 400px, height 500px ; .photos height 600px
});
test('hand-edited overlapping boxes are drawn repaired (예 9)', …);  // b의 top이 400px
test('a missing photo in a free bundle is a grey box at its box', …); // figure.missing, left/top/width/height = box
test('block title colour in a free bundle comes from the photo under the title line', () => {
  // title { color: 'auto' }, 사진 a.jpg(topLuma 0.2)
  // a: B(0,0,600,400) → 제목 color '#FFFFFF'   (0 ≤ 16 < 400)
  // a: B(0,100,600,400) → 제목 color '#111111' (제목 줄에 걸친 칸이 없다: 흰 종이)
});
// tests/render/baseline.test.ts
test('a mixed bundle renders exactly like the same bundle without boxes', () => {
  const s = SAMPLES.find((x) => x.name === 'layout-grid')!;
  const mixed = structuredClone(s.story); (mixed.blocks[0] as PhotosBlock).items[1]!.box = B(10,10,50,50);
  expect(renderStoryHtml(mixed, s.ctx)).toBe(renderStoryHtml(s.story, s.ctx));
});
// tests/render/browser.test.ts
test('the empty place in a free bundle is white paper', async () => {
  // show([freeBundle('p', { a: B(0,0,400,300), b: B(800,0,400,300) })]) → 화면 (600, 12+150)의 픽셀이 (255,255,255), (200, 12+150)은 사진 색 #406080
});
```
- [ ] **Step 2:** `npx vitest run tests/render` → 새 테스트 실패
- [ ] **Step 3:** `StoryView.tsx`: `PhotosView`가 `computeLayout(...)` 대신 `bundleGeometry(block, block.items.map((i) => assetAspect(i.src, ctx.assets)), width)`를 쓴다. `MISSING_ASPECT`는 `place.ts`의 것을 쓴다. `SequenceView`(156행)는 그대로 `computeLayout`이고 `assetAspect`만 바꿔 부른다.
- [ ] **Step 4:** 블록 제목의 자동 색: `isFree(block)`이면 `rect.y <= 16 && 16 < rect.y + rect.h`인 칸의 `topLuma`를, 아니면 지금처럼 `rect.y === 0`인 칸의 것을 모은다.
- [ ] **Step 5:** `npm run typecheck && npx vitest run` → 통과(기준 11개 포함)
- [ ] **Step 6:** 커밋 `feat: the renderer draws photo boxes through bundleGeometry`

### Task 5: 그리기 — 확대와 돌리기

**Files:** Modify `src/render/StoryView.tsx:92-126`(`FigureView`), `src/render/story.css`(한 줄 더하기). Test `tests/render/storyview.test.tsx`, `tests/render/browser.test.ts`(도움 함수 `show(blocks)`는 늘 전역 `photoUrl`(#406080)을 쓰므로 사진 주소 인자를 더한다: `show(blocks, url = photoUrl)`. 지금의 호출은 그대로다)

**Interfaces:** Consumes: `zoomOf`, `turnedAspect`, `bundleGeometry`(Task 3). Produces: 그려지는 DOM의 약속(Task 13·24가 기댄다):
- `zoom`도 `turn`도 없는 사진: 지금과 같은 `<img style="object-position:X% Y%">` 하나.
- 확대만: 같은 `img`에 `transform: scale(z)`와 `transform-origin: X% Y%`를 더한다(`z = zoomOf(item)`, 1이면 더하지 않는다).
- 돌린 사진: `figure` 안에 `<span class="turn">`이 `img`를 감싼다. `span`의 인라인 값은 180도면 `left:0; top:0; width:w; height:h`, 90·270도면 `left:(w−h)/2; top:(h−w)/2; width:h; height:w`(칸 `w×h`, px)이고 `transform: rotate(<turn>deg)`. 안의 `img`는 돌리기 전 좌표 `(u, v)`(설계 8.3의 표)로 `object-position`과 `transform-origin`을 적는다.

- [ ] **Step 1:** 실패하는 테스트를 쓴다.
```ts
// tests/render/storyview.test.tsx
test('zoom scales the image about the focus point', () => {
  // item { focus: { x: 0.2, y: 0.5 }, zoom: 2 } → img.style: objectPosition '20% 50%', transform 'scale(2)', transformOrigin '20% 50%'
});
test('a hand-edited zoom is drawn inside 1..4', …);                  // zoom 9 → 'scale(4)'; zoom 0.5 → transform ''
test('turn 90 wraps the image in a turned box with swapped sides', () => {
  // free box B(0,0,300,500), focus { x: 0.2, y: 0.5 }, turn 90
  // span.turn.style: left '-100px', top '100px', width '500px', height '300px', transform 'rotate(90deg)'
  // img.style.objectPosition '50% 80%'   ((u, v) = (focus.y, 1 − focus.x))
});
test('turn 180 keeps the box and mirrors the focus', …);             // span: left 0, top 0, width 300, height 500, rotate(180deg); img objectPosition '80% 50%'
test('a template bundle lays a turned photo out with its turned aspect', …); // row, 비율 [1.5, 1.5], 둘째 turn 90 → figure 폭이 computeLayout([1.5, 1/1.5], 'row', 1200)의 것
// tests/render/browser.test.ts — 네 칸의 색이 다른 사진을 sharp로 만든다: 600×400, 왼쪽 위 빨강 #D00000, 오른쪽 위 초록 #00A000, 왼쪽 아래 파랑 #0000D0, 오른쪽 아래 노랑 #D0D000
// 이 사진은 PNG data URL로 만들어 show(blocks, 그 주소)에 넘긴다
// "칸 전체가 X"는 모든 픽셀이 아니라 칸의 각 변에서 안쪽으로 4px인 점들(네 귀퉁이와 네 변의 가운데, 각각 안쪽 4px)과 칸의 가운데가 X라는 뜻이다:
// 색의 경계가 칸의 가장자리에 걸리면(3배로 그려 원본 200행이 화면 y 600에 온다) 가장자리 줄은 섞인다
test('turn 90 shows the bottom-left of the photo at the top-left', async () => {
  // free box B(0,0,400,600), turn 90 → 칸의 네 귀퉁이 안쪽 20px의 색: 왼쪽 위 파랑, 오른쪽 위 빨강, 오른쪽 아래 초록, 왼쪽 아래 노랑
});
test('zoom 2 at the centre shows the middle of the photo (예 13)', async () => {
  // free box B(0,0,600,600), zoom 2, focus 0.5/0.5 → 그림 1800×1200이 (−600, −300)에: 귀퉁이 안쪽 20px이 빨강, 초록, 노랑(오른쪽 아래), 파랑(왼쪽 아래)
  // focus 0/0 → 칸 전체가 빨강(안쪽 4px의 점들과 가운데)
});
test('turn 90, zoom 2, focus 0/0 fills the box with what is top-left after turning', …); // 칸 600×600 전체가 파랑(안쪽 4px의 점들과 가운데)
test.each([90, 180, 270])('a photo turned %i leaves no grey at the inside edges of an odd-sized box', async (turn) => {
  // free box B(0,0,301,500), 단색 사진 → 네 변 가운데의 안쪽 첫 픽셀이 #E6E6E6이 아니다
});
```
- [ ] **Step 2:** `npx vitest run tests/render` → 새 테스트 실패
- [ ] **Step 3:** `FigureView`를 위 약속대로 고친다. `story.css`에 `.story figure .turn { position: absolute; display: block; }`을 더한다. 반 px에 걸리는 칸에서 회색이 비치면 `span`을 바깥으로 1px 넉넉히 잡는다(약속의 `left/top/width/height`는 정수 칸에서의 값이다).
- [ ] **Step 4:** `npm run typecheck && npx vitest run` → 통과(기준 포함: `zoom`·`turn` 없는 사진의 HTML은 그대로)
- [ ] **Step 5:** 커밋 `feat: the renderer draws zoom and quarter turns`

### Task 6: 내보내기의 그림 한도

**Files:** Modify `src/core/export.ts`(`installRouter` 68-82행, `shootStory`의 `installRouter(...)` 호출 216행). Test `tests/core/export.test.ts`

**Interfaces:** Consumes: `bundleGeometry`, `coverSize`, `turnedAspect`, `zoomOf`(Task 3), `assetAspect`, `assetKey`(`StoryView.tsx`). Produces:
```ts
// src/core/export.ts
/** assetKey(item.src) → 그 사진을 줄여 줄 긴 변의 한도. box·zoom·turn이 없는 칸만 쓰는 사진은 넣지 않는다(기본 2 × story.width). */
export function imageLimits(story: Story, assets: Map<string, AssetInfo>): Map<string, number>;
```

- [ ] **Step 1:** 실패하는 테스트를 쓴다.
```ts
describe('imageLimits', () => {
  test('a story with no box, zoom or turn has no entry: every photo stays at 2400', …);     // SAMPLES의 layout-* → size 0
  test('a wide photo in a tall box needs the cover size (설계 8.6의 예)', () => {
    // free box B(0,0,300,1200), 비율 1.5 → 3600 ; zoom 2 → 7200
  });
  test('a zoomed photo in a template bundle', …);        // 한 장(비율 1.5, 'row' → 칸 1200×800), zoom 3 → 7200
  test('the same photo used twice takes the larger limit, and never less than 2400', …);
});
test('a wide photo in a 300×1200 box is exported with its stripes alive', async () => {
  // 임시 폴더에 3600×2400 사진(폭 1px 흑백 세로 줄무늬: 검정과 흰색이 1px씩 번갈아), free box B(0,0,300,1200), zoom 2(focus 0.5/0.5) → shootBlocks
  // 덮는 그림은 3600×2400(한도 7200). 찍힌 블록의 한 줄(y = 12 + 600)에서 x 0~299의 밝기: 최솟값 < 64, 최댓값 > 192
  // 확대가 없으면(덮는 그림 1800×1200, deviceScaleFactor 1) 옛 한도 2400으로도 선명해 이 시험은 아무것도 재지 못한다
  // 옛 코드(한도 2400)에서는 1px 줄이 섞여 최솟값·최댓값이 약 126/129, 고친 뒤 0/255
});
```
- [ ] **Step 2:** `npx vitest run tests/core/export.test.ts` → 실패. 줄무늬 시험도 여기서(구현하기 전의 옛 코드에서) 실패해야 한다: 그 실패(밝기 약 126/129)를 보고에 적는다. 이 시험이 옛 코드에서 통과하면 구현하지 말고 멈춰 알린다.
- [ ] **Step 3:** `imageLimits`를 구현한다: 사진 묶음마다 `bundleGeometry`의 칸으로, `box`·`zoom`·`turn` 가운데 하나라도 있는 사진에 `2 × Math.ceil(max(cover.w, cover.h))`(`cover = coverSize(turnedAspect(비율, turn), 칸, zoomOf(item))`). 한도는 `max(2 × story.width, 그 사진의 값들)`.
- [ ] **Step 4:** `installRouter`의 `maxSide: number`를 `limitFor: (key: string) => number`로 바꾸고 `shootStory`가 `(key) => limits.get(key) ?? 2 * story.width`를 넘긴다. `withoutEnlargement`는 그대로다.
- [ ] **Step 5:** `npm run typecheck && npx vitest run` → 통과(`without gif blocks the export is byte-identical to before` 포함)
- [ ] **Step 6:** 커밋 `feat: export serves larger images for placed, zoomed and turned photos`

### Task 7: `setItemBox` — 사진 하나의 자리와 크기

**Files:** Modify `src/core/place.ts`, `src/core/commands.ts`(`Command`, `CommandSchema`, `applyCommand`, `storyFault`). Test `tests/core/place.test.ts`, 새 파일 `tests/core/placement.test.ts`, `tests/core/history.test.ts`, `tests/core/workfiles.test.ts`

**Interfaces:** Consumes: Task 3의 함수들, `computeLayout`. Produces:
```ts
// src/core/place.ts
export const MIN_SIDE = 80; export const MAX_BUNDLE_HEIGHT = 20000; export const MIN_ASPECT = 0.05; export const MAX_ASPECT = 20;
export function safeAspect(a?: number): number;                    // 유한하고 0보다 크면 [0.05, 20]으로 자른 값, 아니면 4/3
export function freezeRects(layout: Layout, width: number): Box[]; // w = max(1, min(w, width − x)), h = max(1, h), 끝에 repairBoxes
// src/core/commands.ts
export type Aspects = Record<string, number>;                      // 사진 id → 돌리기 전 가로/세로
| { type: 'setItemBox'; blockId: string; itemId: string; box: Box; aspects?: Aspects; labels?: { id: string; x: number; y: number }[] }
// 내보내지 않는 도움 함수(뒤 작업이 같은 이름으로 쓴다)
const BUNDLE_CHANGED = '묶음의 사진이 바뀌었습니다. 다시 해 보세요';
/** 지금 칸들. 직접 놓은 묶음: repairBoxes(문서의 칸). 그 밖: aspects가 모든 사진 id에 있어야 하고(아니면 CommandError(BUNDLE_CHANGED)),
 *  freezeRects(computeLayout(turnedAspect(safeAspect(값), turn)들, block.layout, width), width). */
function frozenBoxes(block: PhotosBlock, aspects: Aspects | undefined, width: number): Box[];
/** 섞인 묶음이면 모든 box를 지우고, 직접 놓은 묶음이면 repairBoxes의 결과를 적는다. */
function normalizeBundle(block: PhotosBlock, width: number): void;
```

- [ ] **Step 1:** 실패하는 테스트를 쓴다.
```ts
// tests/core/place.test.ts
test('safeAspect', () => expect([0, -1, NaN, Infinity, undefined, 1e9, 0.0001, 1.5].map(safeAspect)).toEqual([4/3, 4/3, 4/3, 4/3, 4/3, 20, 0.05, 1.5]));
test('freezeRects keeps a 26px box and cuts what passes the width', () => {
  const l = computeLayout([0.1,1.5,1.5,1.5], 'row', 1200);
  expect(freezeRects(l, 1200)).toEqual([B(0,0,26,260), B(26,0,390,260), B(416,0,390,260), B(806,0,394,260)]);
  expect(freezeRects({ height: 300, rects: [B(900,0,400,300)] }, 1200)).toEqual([B(900,0,300,300)]);
});
// tests/core/placement.test.ts
const tpl = storyOf(bundle('p', [photoItem('a'), photoItem('b'), photoItem('c')], 'row'));
const A = { a: 0.5, b: 0.5, c: 0.5 };
const move = (s: Story, itemId: string, box: Box, aspects?: Aspects) => applyCommand(s, { type: 'setItemBox', blockId: 'p', itemId, box, aspects }, ids());
test('the first touch freezes every photo where the template drew it', () => {
  const s = move(tpl, 'b', B(400,300,400,800), A);
  expect(boxesOf(s, 'p')).toEqual({ a: B(0,0,400,800), b: B(400,300,400,800), c: B(800,0,400,800) });
  expect(s.version).toBe(2);
});
test('refusals, each with its sentence', () => {
  expect(() => move(tpl, 'b', B(400,300,400,800))).toThrow('묶음의 사진이 바뀌었습니다. 다시 해 보세요');
  expect(() => move(tpl, 'b', B(400,300,400,800), { a: 0.5, b: 0.5 })).toThrow('묶음의 사진이 바뀌었습니다. 다시 해 보세요');
  expect(() => move(tpl, 'b', B(400,0,400,800), A)).toThrow('사진의 자리가 그대로입니다');
  expect(() => move(tpl, 'b', B(300,0,400,800), A)).toThrow('다른 사진과 겹쳐서 그 자리에 놓을 수 없습니다');
  expect(() => move(tpl, 'b', B(400,19300,400,800), A)).toThrow('묶음이 너무 길어집니다. 사진을 다른 묶음으로 나누세요');
});
test('what a hand would not send is fixed, not refused', () => {
  const one = storyOf(freeBundle('p', { a: B(0,0,400,300) }));
  expect(boxesOf(move(one, 'a', B(900.4,-3,400,300)), 'p').a).toEqual(B(800,0,400,300));
  expect(boxesOf(move(one, 'a', B(0,0,30,20)), 'p').a).toEqual(B(0,0,80,80));
  expect(boxesOf(move(one, 'a', B(0,0,5000,300)), 'p').a).toEqual(B(0,0,1200,300));
});
test('a side already under 80 stays but cannot shrink', () => {
  const s = storyOf(bundle('p', ['a','b','c','d'].map((i) => photoItem(i)), 'row'));
  const N = { a: 0.1, b: 1.5, c: 1.5, d: 1.5 };
  expect(boxesOf(move(s, 'a', B(0,300,26,260), N), 'p').a).toEqual(B(0,300,26,260));
  expect(boxesOf(move(s, 'a', B(0,300,10,260), N), 'p').a).toEqual(B(0,300,26,260));
});
test('a free bundle does not look at aspects', …);                 // aspects 없이, 그리고 터무니없는 aspects로 같은 결과
test('labels ride along clamped to 0..1; unknown ids are skipped', …);
test.each([0, -1, 1e9, 0.0001, Infinity, NaN])('aspect %s: the schema refuses it or every written box is a fixed point of repairBoxes', (v) => {
  // CommandSchema.safeParse가 거절하면 끝. 아니면 applyCommand(거절은 CommandError만) 뒤 repairBoxes(칸들, 1200)이 칸들과 같다
});
test('setItemBox on text, sequence and gif blocks says 사진 블록이 아닙니다; it never mutates its input; the result passes StorySchema', …);
test('storyFault accepts what setItemBox writes and refuses what it cannot write', () => {
  const frozen = move(tpl, 'b', B(400,300,400,800), A);
  expect(storyFault(frozen)).toBeNull();
  expect(storyFault(/* 위의 폭 26 칸 문서 */)).toBeNull();
  const edit = (fn: (items: PhotoItem[]) => void) => { const s = structuredClone(frozen); fn((s.blocks[0] as PhotosBlock).items); return storyFault(s); };
  expect(edit((it) => { delete it[0]!.box; })).toBe('사진 자리');             // 섞인 묶음
  expect(edit((it) => { it[1]!.box = { ...it[0]!.box! }; })).toBe('사진 자리'); // 겹침
  expect(edit((it) => { it[2]!.box = B(1000,0,400,800); })).toBe('사진 자리');  // 폭 밖
  expect(edit((it) => { it[2]!.box = B(800.5,0,399,800); })).toBe('사진 자리'); // 소수
});
// tests/core/history.test.ts
test('undo of the first touch gives back a version-1 story with no box; redo brings the boxes back; the history file keeps them', …);
test('after 11 moves the template state is out of undo', async () => {
  // insertPhotos 3장(비율 0.5) → b를 setItemBox로 11번(y = 10, 20, …, 110; 첫 번만 aspects가 쓰인다)
  // (await store.history()).undo 길이 10 ; undo를 10번 → b.box.y === 10, 모든 사진에 box, version 2 ; 한 번 더 undo → null
  // 템플릿 단추(setLayout)로 돌아가는 것은 이 작업에서 재지 않는다(Task 8 전에는 box가 남는다). Task 8이 이 테스트를 넓힌다
});
// tests/core/workfiles.test.ts
test('a work file written from a free bundle with a 26px box loads again', …); // writeWorkFile → parseWorkFile → importStory, 칸이 그대로
```
- [ ] **Step 2:** `npx vitest run tests/core` → 새 테스트 실패
- [ ] **Step 3:** `place.ts`에 상수 넷, `safeAspect`, `freezeRects`를 더한다.
- [ ] **Step 4:** `commands.ts`: `Command`와 `CommandSchema`에 `setItemBox`를 더한다(`box`는 `z.number()` 넷, `aspects`는 `z.record(z.string(), z.number()).optional()`, `labels`는 `{ id, x, y }` 배열 optional). `frozenBoxes`, `normalizeBundle`을 만든다.
- [ ] **Step 5:** `applyCommand`의 `setItemBox`: 설계 6.2의 다섯 걸음 그대로(찾기 → `frozenBoxes` → 받은 칸 고치기 → 검사 세 가지 → 모든 사진에 칸 적기와 `labels`). 끝에 `normalizeBundle`. 거절 문장은 Step 1의 넷이다.
- [ ] **Step 6:** `storyFault`의 `photos` 갈래에 더한다: `box`가 일부 사진에만 있거나, 모든 사진에 있는데 `repairBoxes(칸들, story.width)`의 결과가 칸들과 다르면 `'사진 자리'`.
- [ ] **Step 7:** `labels.ts`의 `setItemBox: '사진 자리·크기 바꿈'`은 main에 이미 있다. `tests/core/labels.test.ts`의 표에 `[{ type: 'setItemBox', blockId: 'p', itemId: 'i', box: { x: 0, y: 0, w: 100, h: 100 } }, '사진 자리·크기 바꿈']`이 없으면 더한다.
- [ ] **Step 8:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 9:** 커밋 `feat: setItemBox places one photo and freezes its bundle on first touch`

### Task 8: 지금 있는 명령의 직접 놓은 묶음 갈래

**Files:** Modify `src/core/place.ts`, `src/core/commands.ts`(`setLayout`, `addPhotosToBlock`, `removePhoto`, 그리고 설계 6.10의 다듬는 명령들), `src/core/labels.ts`(`setLayout`), `src/web/Toolbar.tsx:363`. Test `tests/core/place.test.ts`, `tests/core/placement.test.ts`, `tests/core/history.test.ts`, `tests/core/labels.test.ts`, `tests/web/toolbar.test.tsx`

**Interfaces:** Consumes: `frozenBoxes`, `normalizeBundle`(Task 7, `commands.ts` 안), `freezeRects`, `safeAspect`, `turnedAspect`, `isFree`, `repairBoxes`. Produces:
```ts
// src/core/place.ts
/** 새 사진끼리 computeLayout(aspects, 'auto', width)로 놓고(freezeRects) existing의 가장 아래 끝만큼 내린 뒤, repairBoxes([...existing, ...새 칸])의 새 칸들만. aspects는 safeAspect·turnedAspect를 지난 값. */
export function placeBelow(existing: Box[], aspects: number[], width: number): Box[];
export function readingOrder(boxes: Box[]): number[];                                  // 설계 7.8
export function resolvedLayout(block: PhotosBlock, aspects: number[]): Exclude<LayoutKind, 'auto'>; // 'auto'면 pickLayout(돌린 비율들), 아니면 block.layout
```

- [ ] **Step 1:** 실패하는 테스트를 쓴다.
```ts
// tests/core/place.test.ts
test('placeBelow (예 10)', () => {
  expect(placeBelow([B(0,0,400,600)], [1.5], 1200)).toEqual([B(0,600,1200,800)]);
  expect(placeBelow([B(0,0,400,600)], [0.75], 1200)).toEqual([B(0,600,600,800)]);
});
test('readingOrder (예 12, 12-2)', () => {
  expect(readingOrder([B(0,5,400,300), B(600,0,400,300), B(0,400,400,300)])).toEqual([0,1,2]);
  expect(readingOrder(computeLayout([0.75,1.5,0.75], 'bigTop', 1200).rects)).toEqual([1,0,2]);
});
test('resolvedLayout uses the turned aspects', …);   // auto, 비율 [1.5] → 'row'; 그 사진 turn 90 → 'half'
// tests/core/placement.test.ts
test('setLayout on a free bundle drops every box and keeps the visible order', () => {
  const s = storyOf(freeBundle('p', { a: B(600,0,600,400), b: B(0,0,600,400), c: B(0,400,600,400) }));
  (s.blocks[0] as PhotosBlock).items[0]!.zoom = 2;
  const out = applyCommand(s, { type: 'setLayout', blockId: 'p', layout: 'grid' }, ids());
  const p = out.blocks[0] as PhotosBlock;
  expect(p.items.map((i) => i.id)).toEqual(['b', 'a', 'c']);
  expect(p.items.some((i) => i.box)).toBe(false);
  expect(p.layout).toBe('grid'); expect(p.items[1]!.zoom).toBe(2); expect(out.version).toBe(2);
});
test('addPhotosToBlock on a free bundle places the new photos below and moves nothing', () => {
  // freeBundle a: B(0,0,400,600) + 사진 한 장(aspect 1.5) → 새 사진 box B(0,600,1200,800), a 그대로
  // 사진 3장이 든 직접 놓은 묶음 + 4장 → 한 장만 묶음에(box 있음), 세 장은 바로 뒤의 새 템플릿 묶음(box 없음)
});
test('removePhoto on a free bundle leaves the other boxes; the last photo removes the block', …);
test('a command on a bundle tidies a hand-edited bundle; a command elsewhere does not', () => {
  // 섞인 묶음 + setFocus(그 묶음의 사진) → 모든 box가 사라진다
  // 겹친 직접 놓은 묶음(예 9) + setTitle(그 묶음의 사진) → b가 B(300,400,600,400)
  // 섞인 묶음 + moveBlock(그 묶음), + updateText(다른 블록) → box가 그대로 남는다
});
// tests/core/history.test.ts — Task 7이 쓴 `after 11 moves the template state is out of undo`를 이 이름으로 바꾸고 끝에 템플릿 단추 줄을 더한다.
// 약속 전체(앞의 두 줄은 Task 7이 쓴 그대로다):
test('after 11 moves the template state is out of undo; the template button brings it back', async () => {
  // insertPhotos 3장(비율 0.5) → b를 setItemBox로 11번(y = 10, 20, …, 110; 첫 번만 aspects가 쓰인다)
  // (await store.history()).undo 길이 10 ; undo를 10번 → b.box.y === 10, 모든 사진에 box, version 2 ; 한 번 더 undo → null
  // 그 문서에 apply({ type: 'setLayout', blockId, layout: 'row' }) → 어느 사진에도 box가 없다, 문서는 version 1
});
test('setLayout on a free bundle, then undo: every box and the order of items are exactly as before', …);
// tests/core/labels.test.ts — setLayout 여섯 줄(39-44행)을 모두 새 이름으로 바꾼다(지우지 않는다. 조사는 지금의 ro()가 붙인다)
[{ type: 'setLayout', blockId: 'p', layout: 'row' }, '한 줄로 자리 다시 잡음'],
[{ type: 'setLayout', blockId: 'p', layout: 'column' }, '쌓기로 자리 다시 잡음'],
[{ type: 'setLayout', blockId: 'p', layout: 'bigTop' }, '큰 사진+아래로 자리 다시 잡음'],
[{ type: 'setLayout', blockId: 'p', layout: 'grid' }, '격자로 자리 다시 잡음'],
[{ type: 'setLayout', blockId: 'p', layout: 'half' }, '절반으로 자리 다시 잡음'],
[{ type: 'setLayout', blockId: 'p', layout: 'auto' }, '자동으로 자리 다시 잡음'],
// tests/web/history.test.tsx는 고치지 않는다: 그 안의 '배치를 격자로 바꿈'은 api를 흉내 낸 제 견본 글이다
// tests/web/toolbar.test.tsx
test('on a free bundle the template button it last used still sends setLayout', async () => {
  // layout 'row'인 직접 놓은 묶음을 고르고 '한 줄' 단추 → run({ type: 'setLayout', blockId: 'p1', layout: 'row' })
});
```
- [ ] **Step 2:** `npx vitest run tests/core tests/web/toolbar.test.tsx` → 새 테스트 실패. `tests/core/commands.test.ts`의 옛 테스트(84행 `setLayout`, 43·52행 `addPhotosToBlock`, 57·63행 `removePhoto`)는 고치지 않는다.
- [ ] **Step 3:** `place.ts`에 `placeBelow`, `readingOrder`, `resolvedLayout`을 더한다.
- [ ] **Step 4:** `commands.ts`의 `setLayout`: 직접 놓은 묶음이면 `items`를 `readingOrder(repairBoxes(칸들, 폭))` 순서로 늘어놓은 뒤, 어느 묶음이든 모든 `box`를 지우고 `layout`을 적는다.
- [ ] **Step 5:** `addPhotosToBlock`: 직접 놓은 묶음이면 채우는 사진들에 `placeBelow(지금 칸들, safeAspect(p.aspect)들, 폭)`의 칸을 적는다. 넘치는 사진은 지금처럼 새 템플릿 묶음이다. `removePhoto`는 그 사진만 뺀다(지금 코드 그대로).
- [ ] **Step 6:** 묶음 다듬기: `applyCommand`의 `switch` 뒤에서, 그 명령이 건드린 사진 묶음마다 `normalizeBundle`을 부른다. 건드린 묶음은 설계 6.10의 목록대로다: `setItemBox`, `setLayout`, `addPhotosToBlock`, `removePhoto`, `setFocus`, `setTitle`(사진 묶음일 때), `addLabel`, `updateLabel`, `removeLabel`의 `blockId`, `textToTitle`의 앞 블록, `titleToText`의 `blockId`. `moveBlock`·`removeBlock`과 다른 종류의 블록은 다듬지 않는다.
- [ ] **Step 7:** `labels.ts`의 `setLayout`: `` `${name}${ro(name)} 자리 다시 잡음` ``(이름을 모르면 지금처럼 `'고침'`).
- [ ] **Step 8:** `Toolbar.tsx:363`의 `photos.layout !== l.id && run(...)`을 `(isFree(photos) || photos.layout !== l.id) && run(...)`으로 바꾼다.
- [ ] **Step 9:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 10:** 커밋 `feat: template button resets a free bundle; add and remove keep the other photos in place`

### Task 9: `tidyBlock`, `reorderPhoto`

**Files:** Modify `src/core/place.ts`, `src/core/commands.ts`, `src/core/labels.ts`. Test `tests/core/place.test.ts`, `tests/core/placement.test.ts`, `tests/core/labels.test.ts`

**Interfaces:** Consumes: `frozenBoxes`, `normalizeBundle`, `BUNDLE_CHANGED`(Task 7), `bundleGeometry`, `readingOrder`, `isFree`, `hits`. Produces:
```ts
// src/core/place.ts
export function tidyBoxes(boxes: Box[], width: number): Box[];     // 설계 7.7. 크기와 배열 순서는 그대로
/** reorderPhoto가 적을 items의 id 순서. 보이는 순서가 달라지지 않으면 null. to는 [0, 사진 수 − 1]로 자른다. aspects: items 순서의 돌리기 전 비율. */
export function orderAfter(block: PhotosBlock, aspects: number[], width: number, itemId: string, to: number): string[] | null;
// src/core/commands.ts
| { type: 'tidyBlock'; blockId: string }
| { type: 'reorderPhoto'; blockId: string; itemId: string; to: number; aspects?: Aspects }
```

- [ ] **Step 1:** 실패하는 테스트를 쓴다.
```ts
// tests/core/place.test.ts
test('tidyBoxes pulls up, then left (예 11)', () =>
  expect(tidyBoxes([B(0,0,400,300), B(600,100,400,300), B(0,500,400,300)], 1200)).toEqual([B(0,0,400,300), B(400,0,400,300), B(0,300,400,300)]));
test('tidyBoxes on 200 random repaired sets: no overlap, same sizes, nothing moves down or right, a second pass changes nothing', …); // seeded(2)
test('orderAfter in 큰 사진+아래 (설계 6.5의 세 예)', () => {
  const b = bundle('p', [photoItem('P1'), photoItem('L2'), photoItem('P3')], 'bigTop');
  const asp = [0.75, 1.5, 0.75];
  expect(orderAfter(b, asp, 1200, 'P1', 0)).toBeNull();
  expect(orderAfter(b, asp, 1200, 'L2', 1)).toBeNull();
  expect(orderAfter(b, asp, 1200, 'P3', 1)).toEqual(['L2', 'P3', 'P1']);
});
// tests/core/placement.test.ts
test('reorderPhoto in a template bundle rewrites items; without aspects it is refused', …); // '묶음의 사진이 바뀌었습니다. 다시 해 보세요'
test('reorderPhoto in a free bundle keeps the boxes and reseats the photos', () => {
  const s = storyOf(freeBundle('p', { a: B(0,0,400,300), b: B(400,0,400,300), c: B(0,300,400,300) }));
  const out = applyCommand(s, { type: 'reorderPhoto', blockId: 'p', itemId: 'c', to: 0 }, ids());
  expect((out.blocks[0] as PhotosBlock).items.map((i) => i.id)).toEqual(['c', 'a', 'b']);
  expect(boxesOf(out, 'p')).toEqual({ c: B(0,0,400,300), a: B(400,0,400,300), b: B(0,300,400,300) });
});
test('reorderPhoto refusals', …);  // 사진 하나: '순서를 바꿀 사진이 하나뿐입니다' ; 같은 자리·bigTop의 두 예: '사진의 순서가 그대로입니다' ; to 99는 맨 끝으로
test('tidyBlock writes tidyBoxes; a template bundle or nothing to tidy is refused', …); // '정리할 빈틈이 없습니다'
// tests/core/labels.test.ts
[{ type: 'tidyBlock', blockId: 'p' }, '빈틈 정리함'], [{ type: 'reorderPhoto', blockId: 'p', itemId: 'i', to: 1 }, '사진 순서 바꿈'],
```
- [ ] **Step 2:** `npx vitest run tests/core` → 새 테스트 실패
- [ ] **Step 3:** `tidyBoxes`(설계 7.7의 세 걸음), `orderAfter`(설계 6.5의 2~4: `V` = `readingOrder(bundleGeometry(...).rects)`로 늘어놓은 id, `V'` = 옮긴 것, 템플릿 묶음이면 `items`를 `V'`로 둔 묶음의 보이는 순서가 `V`와 같을 때 `null`, 직접 놓은 묶음이면 `V'`가 `V`와 같을 때 `null`)를 구현한다.
- [ ] **Step 4:** 명령 둘을 `Command`·`CommandSchema`·`applyCommand`에 더한다. `reorderPhoto`: 템플릿 묶음이면 `frozenBoxes`로 `aspects`를 검사하고 `items`를 `orderAfter`의 순서로 적는다. 직접 놓은 묶음이면 보이는 순서로 늘어놓은 칸의 k번째를 `V'[k]`에게 주고 `items`도 `V'` 순서로 적는다. 둘 다 끝에 `normalizeBundle`.
- [ ] **Step 5:** `labels.ts`에 두 줄.
- [ ] **Step 6:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 7:** 커밋 `feat: tidyBlock and reorderPhoto`

### Task 10: `movePhoto` — 다른 묶음으로, 새 묶음으로

**Files:** Modify `src/core/commands.ts`, `src/core/labels.ts`. Test `tests/core/placement.test.ts`, `tests/core/labels.test.ts`

**Interfaces:** Consumes: `placeBelow`, `safeAspect`, `turnedAspect`, `isFree`, `repairBoxes`, `normalizeBundle`, `insertLimit`·`MAX_PER_BLOCK`(`commands.ts`). Produces:
```ts
| { type: 'movePhoto'; blockId: string; itemId: string; to: { blockId: string } | { at: number }; aspect: number }
// at: 명령을 하기 전 블록 목록의 경계 번호(경계 i는 blocks[i]의 바로 앞, n은 맨 끝). aspect: 그 사진의 돌리기 전 비율
```

- [ ] **Step 1:** 실패하는 테스트를 쓴다.
```ts
const txt = (id: string): TextBlock => ({ id, type: 'text', paragraphs: ['글'] });
const four = (n: 1 | 2) => storyOf(txt('t0'), bundle('p1', n === 1 ? [photoItem('x')] : [photoItem('x'), photoItem('y')]), txt('t2'), bundle('p3', [photoItem('z')]));
const order = (s: Story) => s.blocks.map((b) => (['t0','p1','t2','p3'].includes(b.id) ? b.id : 'new'));
test.each([
  [2, 0, ['new','t0','p1','t2','p3']], [2, 1, ['t0','new','p1','t2','p3']], [2, 3, ['t0','p1','t2','new','p3']],
  [1, 0, ['new','t0','t2','p3']],      [1, 3, ['t0','t2','new','p3']],
] as const)('a bundle of %i, boundary %i (설계 6.6의 표)', (n, at, want) =>
  expect(order(applyCommand(four(n), { type: 'movePhoto', blockId: 'p1', itemId: 'x', to: { at }, aspect: 1.5 }, ids()))).toEqual(want));
test.each([1, 2])('the only photo of a bundle to boundary %i is refused', (at) =>
  expect(() => applyCommand(four(1), { type: 'movePhoto', blockId: 'p1', itemId: 'x', to: { at }, aspect: 1.5 }, ids())).toThrow('사진이 이미 그 자리에 있습니다'));
test('the new bundle is one photo, layout auto, no box, and lands before the logo', …);  // at 99, 로고가 있는 문서
test('into a template bundle: appended, no box; id, focus, zoom, turn, title and labels come along', …);
test('into a free bundle: placed below with its turned aspect; nothing else moves', () => {
  // 가는 묶음 freeBundle a: B(0,0,400,600). 옮기는 사진 turn 90, aspect 1.5 → 돌린 비율 1/1.5 → 자동이 절반 → box B(0,600,600,900)
});
test('leaving a free bundle keeps the other boxes; leaving it empty removes the block', …);
test('refusals', …);  // 같은 묶음 '같은 묶음입니다' ; 4장인 묶음 '한 묶음에는 사진을 4장까지 넣을 수 있습니다' ; 글 블록으로 '사진 블록이 아닙니다'
// tests/core/labels.test.ts
[{ type: 'movePhoto', blockId: 'p', itemId: 'i', to: { blockId: 'q' }, aspect: 1 }, '사진을 다른 묶음으로 옮김'],
[{ type: 'movePhoto', blockId: 'p', itemId: 'i', to: { at: 0 }, aspect: 1 }, '사진을 새 묶음으로 옮김'],
```
- [ ] **Step 2:** `npx vitest run tests/core` → 새 테스트 실패
- [ ] **Step 3:** `movePhoto`를 더한다. 스키마의 `to`는 `z.union([z.object({ blockId: id }).strict(), z.object({ at: z.number() }).strict()])`. `{ at }`은 설계 6.6의 세 걸음 그대로(자르기 → 빼기, 떠나는 블록이 지워지고 `at`보다 앞이었으면 `at − 1` → 넣기)이고, 한 장뿐인 묶음의 `at`이 그 블록의 색인이나 색인 + 1이면 거절한다. 옮기는 사진에서 `box`만 뗀다. 떠나는 묶음과 가는 묶음에 `normalizeBundle`.
- [ ] **Step 4:** `labels.ts`: `movePhoto`는 `to`에 `blockId`가 있으면 `'사진을 다른 묶음으로 옮김'`, 아니면 `'사진을 새 묶음으로 옮김'`.
- [ ] **Step 5:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 6:** 커밋 `feat: movePhoto to another bundle or to a new bundle at a boundary`

### Task 11: `replacePhoto`, `setZoom`, `turnPhoto`

**Files:** Modify `src/core/place.ts`, `src/core/commands.ts`(명령 셋, `storyFault`), `src/core/labels.ts`. Test `tests/core/place.test.ts`, `tests/core/placement.test.ts`, `tests/core/labels.test.ts`

**Interfaces:** Consumes: `hits`, `repairBoxes`, `MAX_BUNDLE_HEIGHT`, `normalizeBundle`. Produces:
```ts
// src/core/place.ts
export function cleanZoom(zoom: number): number | undefined;   // 1~4로 자르고 소수 둘째 자리로. 1이면 undefined
export function turnedBox(box: Box): Box;                      // { x: round(x + w/2 − h/2), y: round(y + h/2 − w/2), w: h, h: w }
// src/core/commands.ts
| { type: 'replacePhoto'; blockId: string; itemId: string; src: AssetRef }
| { type: 'setZoom'; blockId: string; itemId: string; zoom: number; focus?: { x: number; y: number } }
| { type: 'turnPhoto'; blockId: string; itemId: string }
```

- [ ] **Step 1:** 실패하는 테스트를 쓴다.
```ts
test('cleanZoom', () => expect([1, 0.2, 9, 2.348, 1.004, 1.006].map(cleanZoom)).toEqual([undefined, undefined, 4, 2.35, undefined, 1.01]));
test('turnedBox (설계 6.9)', () => expect(turnedBox(B(400,100,300,500))).toEqual(B(300,200,500,300)));
test('replacePhoto keeps the place and the words, and resets the view', () => {
  // 사진 { box, title, labels 하나, focus 0.2/0.8, zoom 2, turn 90 } → src만 새것, id·box·title·labels 그대로, focus 0.5/0.5, zoom·turn 키 없음
  // 같은 src → '같은 사진입니다' ; zoom만 있던 문서는 바꾼 뒤 version 1
});
test('setZoom rounds, clamps, drops 1, and takes a focus with it', …); // 2.348 → 2.35 ; 9 → 4 ; 1 → 키 없음 ; focus {x:1.5,y:-1} → {x:1,y:0}
test('turnPhoto turns the focus with the picture (예 14) and four turns are none', () => {
  // focus 0.2/0.5 → turn 90, focus 0.5/0.2 ; 네 번 → turn 키 없음, focus 0.2/0.5
});
test('turnPhoto in a free bundle swaps the sides about the centre when it fits, else keeps the box', () => {
  // freeBundle a: B(400,100,300,500) → a.box B(300,200,500,300)
  // freeBundle a: B(0,0,400,800), b: B(400,0,400,800), a를 돌린다 → a.box 그대로, a.turn 90
});
test('storyFault accepts every zoom setZoom writes and refuses the others', () => {
  // setZoom 1.01, 2.35, 4 를 적용한 문서 → null ; 손으로 zoom 1, 2.345, 4.5 → '사진 확대'
});
// tests/core/labels.test.ts
[replacePhoto → '사진 바꿈'], [setZoom → '사진 확대 바꿈'], [turnPhoto → '사진 돌림'],
```
- [ ] **Step 2:** `npx vitest run tests/core` → 새 테스트 실패
- [ ] **Step 3:** `cleanZoom`, `turnedBox`와 명령 셋을 구현한다. `turnPhoto`의 직접 놓은 묶음: `turnedBox`가 `0 ≤ x`, `x + w ≤ 폭`, `y ≥ 0`이고 다른 칸과 겹치지 않고 아래 끝이 `max(20000, 지금 묶음 높이)` 이하일 때만 그 칸을 적는다. `focus`는 `(x, y) → (1 − y, x)`이고 새 두 값을 소수 넷째 자리로 반올림한다(`round4 = (v: number) => Math.round(v * 10000) / 10000`, `LabelLayer.tsx`의 `round4`와 같은 식). 반올림이 없으면 네 번 돌린 x가 `0.19999999999999996`이 된다. 반올림하면 네 번 돌린 `focus`가 처음 값과 똑같으므로 Step 1의 `toEqual`(focus 0.2/0.5)은 그대로 둔다. 셋 다 끝에 `normalizeBundle`.
- [ ] **Step 4:** `storyFault`: `it.zoom !== undefined && cleanZoom(it.zoom) !== it.zoom`이면 `'사진 확대'`.
- [ ] **Step 5:** `labels.ts`에 세 줄.
- [ ] **Step 6:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 7:** 커밋 `feat: replacePhoto, setZoom and turnPhoto`

### Task 12: 기다리는 값을 먼저 보내기

**Files:** Modify `src/web/useStory.ts`, `src/web/App.tsx`(`useStory(...)`를 부르는 곳과 `<StoryPane`), `src/web/StoryPane.tsx:487-501,560-577`(그리고 `<Toolbar`에 넘기는 `run`). Test `tests/web/storypane.test.tsx`(`Editor with useStory`), `tests/web/overlays.test.tsx`

**Interfaces:** Produces:
```ts
// src/web/useStory.ts — 둘째 인자가 생긴다. undo, redo, jump는 서버에 보내기 전에 before()를 기다린다
export function useStory(activity: string, opts?: { before?(): Promise<void> | void }): { …지금 그대로 };
// src/web/StoryPane.tsx — 새 prop. StoryPane이 살아 있는 동안 current에 flushPending을 넣고 떠날 때 null로 둔다
flush?: { current: (() => Promise<void>) | null };
// StoryPane 안(뒤 작업이 같은 이름으로 쓴다)
/** 미리 보기로 얹고 NUDGE_SETTLE_MS 뒤에 보낸다. 다시 부르면 값을 바꾸고 시간을 다시 잰다. */
function holdPreview(cmd: Command): void;
/** 기다리는 값이 있으면 바로 보내고 그 답을 기다린다. 없으면 바로 끝난다. */
function flushPending(): Promise<void>;
/** flushPending 뒤에 run(cmd). 도구 띠와 StoryPane의 모든 명령이 이것으로 나간다. */
function send(cmd: Command): Promise<unknown>;
```

- [ ] **Step 1:** 실패하는 테스트를 쓴다(`Editor with useStory`의 `api` 흉내와 가짜 시계 방식 그대로). 그 `stubApi`(storypane.test.tsx:229-241)는 `api.history`와 `api.jump`를 흉내 내지 않으므로 둘을 더한다: `api.history`는 작업 내역 메뉴에 줄이 서도록 `{ undo: [{ label, at }, …], redo: [] }`를, `api.jump`는 문서를 돌려준다.
```ts
test('a label nudged by arrows then Ctrl+Z at once: the move is sent first, then undo, and nothing is sent later', async () => {
  // 글자 L1을 고르고 → 를 세 번, 100ms 뒤 Ctrl+Z
  // api.command가 한 번(updateLabel, x가 세 걸음 간 값) 불리고 그 뒤에 api.undo가 불린다(mock.invocationCallOrder)
  // 1000ms를 더 보내도 api.command는 한 번 그대로다
});
test('redo and a jump from the history menu also send the waiting value first', …);
test('a toolbar command sends the waiting value first', async () => {
  // → 한 번 뒤 바로 도구 띠의 '글자 지우기' → run 호출 차례: updateLabel, removeLabel
});
test('leaving the editor sends the waiting value', …);          // → 한 번 뒤 unmount → run이 updateLabel로 한 번
// ↑ 지킴 시험: 지금도 통과한다(StoryPane.tsx:501의 `useEffect(() => flushNudge, …)`가 unmount에서 보낸다). 고친 뒤에도 통과해야 하며 RED 증거가 아니다
```
- [ ] **Step 2:** `npx vitest run tests/web/storypane.test.tsx tests/web/overlays.test.tsx` → 새 테스트 실패(되돌리기가 먼저 간다). `leaving the editor sends the waiting value`만은 이때도 통과한다(지킴 시험).
- [ ] **Step 3:** `useStory`에 `opts.before`를 더한다: `undo`, `redo`, `jump`가 `await opts?.before?.()` 뒤에 서버를 부른다. `opts`는 그릴 때마다 새 객체이므로 `before`는 ref로 읽는다(`const before = useRef(opts?.before); before.current = opts?.before;`, 부를 때 `await before.current?.()`). `useCallback`의 의존에 `opts`를 넣지 않아 `undo`·`redo`·`jump`의 정체가 그리기마다 바뀌지 않는다.
- [ ] **Step 4:** `StoryPane`: 지금의 `flushNudge`·`nudgeLabel`의 기다리는 값을 `holdPreview`/`flushPending` 하나로 모은다(글자의 화살표가 첫 손님이다). `send`를 만들어 `Toolbar`의 `run`과 StoryPane이 보내는 명령에 쓴다. 고른 것이 바뀔 때와 떠날 때 `flushPending`. `props.flush`에 건다.
- [ ] **Step 5:** `App.tsx`: `const flush = useRef<(() => Promise<void>) | null>(null)`을 만들어 `useStory(activity, { before: () => flush.current?.() })`와 `<StoryPane flush={flush}`에 넘긴다.
- [ ] **Step 6:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 7:** 커밋 `fix(web): a value waiting to be sent goes out before undo, redo, jump or another command`

### Task 13: 자르기와 돌리기 화면 (UI)

**Files:** Create `src/web/CropLayer.tsx`, `src/web/bundle.ts`, `tests/helpers/weblayout.ts`, `tests/web/crop.test.tsx`. Delete `src/web/FocusDrag.tsx`. Modify `src/core/place.ts`, `src/web/StoryPane.tsx`(키 듣기 `onKey` 581-620, `onPaperDoubleClick` 738-742, `showFocus` 826, `<FocusDrag` 889-907 — Task 12 뒤라 밀려 있다), `src/web/Toolbar.tsx`(사진 띠 220-244, 그리고 이름으로: `FocusDrag`에서 `effectiveLayout`을 들이는 import 줄, 사진 묶음 띠에서 `resolved`를 `effectiveLayout(photos, props.assets)`로 정하는 줄), `src/web/Icon.tsx`(`crop`), `src/web/app.css`(`.focus-drag`, efbdabc의 1536행 근처). Test `tests/core/place.test.ts`, `tests/web/overlays.test.tsx:9,199`

**Interfaces:** Consumes: `holdPreview`, `flushPending`, `send`(Task 12), `coverSize`, `zoomOf`, `turnedAspect`, `cleanZoom`(Task 11), `resolvedLayout`(Task 8), `assetAspect`. Produces:
```ts
// src/core/place.ts — FocusDrag.tsx의 것을 옮긴다. 인자 차례는 지금 그대로이고 끝에 zoom이 붙는다
export function focusAfterDrag(start: { x: number; y: number }, dx: number, dy: number, w: number, h: number, aspect: number, zoom?: number): { x: number; y: number };
/** 칸 안의 점 p(칸의 왼쪽 위에서 잰 px)를 붙잡고 zoom을 next로 바꿀 때의 새 focus (설계 7.10). 값은 소수 넷째 자리로 */
export function focusAfterZoom(focus: { x: number; y: number }, zoom: number, next: number, p: { x: number; y: number }, w: number, h: number, aspect: number): { x: number; y: number };
// src/web/bundle.ts
export function aspectList(block: PhotosBlock, assets: Map<string, AssetInfo>): number[];   // items 순서, 돌리기 전, assetAspect
export function aspectsOf(block: PhotosBlock, assets: Map<string, AssetInfo>): Aspects;      // 사진 id → 같은 값
// src/web/StoryPane.tsx
const [cropping, setCropping] = useState<string | null>(null);                               // 자르는 사진의 itemId
// src/web/Toolbar.tsx — 새 props
crop?: { itemId: string; zoom: number } | null; onCrop?(itemId: string | null): void; onZoom?(zoom: number, commit: boolean): void; onResetCrop?(): void;
// tests/helpers/weblayout.ts
export function fakeLayout(): () => void;                     // overlays.test.tsx의 fakeLayout과 같은 일. 되돌리는 함수를 돌려준다
export function photoAsset(name: string, w: number, h: number): AssetInfo;
/** RenderCtx.assets는 indexAssets(assets)(src/core/assetIndex.ts)로 만든다: 편집 화면(App.tsx)이 StoryView에 주는 표처럼 별칭 경로(aliases)도 그 자료를 찾는다 */
export function ctxOf(assets: AssetInfo[]): RenderCtx;
export function renderPane(story: Story, selected: Selection, ctx: RenderCtx, over?: object): { run: Mock; onSelect: Mock; show(story: Story, selected?: Selection): void };
export const fig = (itemId: string) => document.querySelector(`figure[data-item-id="${itemId}"]`) as HTMLElement;
/** pointerdown → 점마다 pointermove → (up !== false면) pointerup, 그리고 브라우저처럼 같은 요소에 click. 좌표는 화면 px.
 *  사진 고르기는 지금처럼 click(StoryPane의 onPaperClick)이 한다 */
export function pull(el: Element, from: [number, number], via: [number, number][], opts?: { up?: boolean; altKey?: boolean; shiftKey?: boolean; pointerId?: number }): void;
```
화면의 글: 사진 띠에 `자르기`(아이콘 `crop`: `Icon.tsx`에 같은 굵기의 선으로 그려 더한다)와 `돌리기`(아이콘 `rotate`, 글자 없이 `aria-label`·`title`). 자르기 띠(`role="toolbar"`, 이름 `자르기 도구`): `축소`(−), 밀대(`aria-label="확대"`, min 1, max 4, step 0.01), `확대`(+), 배율 글자 `1.4배`(소수 첫째 자리, `num`), `처음으로`, `완료`. 고른 사진의 `title`: `두 번 누르면 자르기`.

- [ ] **Step 1:** 실패하는 테스트를 쓴다.
```ts
// tests/core/place.test.ts
test('focusAfterDrag with zoom: the overflow grows with the zoom', () => {
  expect(focusAfterDrag({ x: 0.5, y: 0.5 }, -61, 40, 600, 633, 4 / 3)).toEqual({ x: 0.75, y: 0.5 });       // 지금의 값 그대로(zoom 1)
  expect(focusAfterDrag({ x: 0.5, y: 0.5 }, -120, -60, 600, 600, 1.5, 2)).toEqual({ x: 0.6, y: 0.6 });    // 넘침 1200, 600
});
test('focusAfterZoom keeps the point under the pointer', () => {
  // 칸 600×600, 비율 1.5, focus 0.5/0.5, zoom 1 → 2, p (0, 300): 그림의 왼쪽 1/6 지점이 x = 0에 남는다
  expect(focusAfterZoom({ x: 0.5, y: 0.5 }, 1, 2, { x: 0, y: 300 }, 600, 600, 1.5)).toEqual({ x: 0.25, y: 0.5 });
  // 1배로 돌아가면 넘치지 않는 세로는 그대로 둔다
  expect(focusAfterZoom({ x: 0.25, y: 0.3 }, 2, 1, { x: 300, y: 300 }, 600, 600, 1.5).y).toBe(0.3);
});
// tests/web/crop.test.tsx  (// @vitest-environment jsdom, fakeLayout, 가짜 시계)
// 묶음 p1: 사진 i1 '가로.jpg' 1600×1200, i2 '세로.jpg' 900×1600
test('double-click, Enter on the selected photo, and 자르기 all enter crop; Esc leaves it and keeps the selection', …);
// 들어가면 '끌어서 보이는 부분 옮기기' 장치와 '자르기 도구' 띠가 있다. Esc 한 번 뒤 onSelect(null)이 불리지 않았다. Esc 한 번 더 → onSelect(null)
test('without crop mode there is no focus drag, in any layout', …);          // row, column, bigTop, grid, half, auto
test('dragging inside the box sends one setFocus on release', …);            // overlays.test.tsx:199의 숫자 그대로: 격자, (300,300) → (239,340), focus { x: 0.75, y: 0.5 }
test('wheel over the cropped photo is prevented; outside it is not; Ctrl+wheel is left alone', () => {
  // 자르기 층에 wheel(deltaY −100): defaultPrevented true, img.style.transform 'scale(1.1)'
  // 종이의 다른 곳에 wheel: defaultPrevented false ; 자르기 층에 ctrlKey wheel: defaultPrevented false, 확대 그대로
});
test('wheels inside 0.4 s are one setZoom with the focus', async () => {
  // 격자, i1(칸 600×633, 비율 4/3), 배율 1. 자르기 층의 getBoundingClientRect → left 0, top 0, 폭 600, 높이 633
  // wheel −100을 clientX 150, clientY 100에서 세 번(100ms 간격) → run 없음 ; 400ms 뒤 run 한 번:
  // { type: 'setZoom', blockId: 'p1', itemId: 'i1', zoom: 1.3, focus: f3 }
  // p = { x: 150, y: 100 }(칸의 왼쪽 위에서 잰 이야기 px), f0 = { x: 0.5, y: 0.5 }
  // f1 = focusAfterZoom(f0, 1, 1.1, p, 600, 633, 4 / 3), f2 = focusAfterZoom(f1, 1.1, 1.2, p, 600, 633, 4 / 3), f3 = focusAfterZoom(f2, 1.2, 1.3, p, 600, 633, 4 / 3)
  // 확대 값은 cleanZoom을 지난 1.1, 1.2, 1.3이다(반올림이 없으면 1 + 0.1 + 0.1 + 0.1 = 1.3000000000000003)
});
test('crop keys inside 0.4 s are one command', async () => {
  // 격자(가로로만 넘친다): ArrowRight ×2, ArrowUp; 400ms 뒤 setFocus 한 번, focus { x: 0.52, y: 0.5 } (1%씩; 넘치지 않는 쪽은 그대로) ; Shift+ArrowRight는 5%
  // `+` ×2; 400ms 뒤 setZoom 한 번, zoom 1.2(cleanZoom을 지난 값. 반올림이 없으면 1.2000000000000002) ; `0`; 400ms 뒤 setZoom { zoom: 1, focus: { x: 0.5, y: 0.5 } }
});
test('the slider sends one setZoom on release; 처음으로 resets; 완료 and a click outside leave crop', …);
test('돌리기 sends turnPhoto', …);                                           // { type: 'turnPhoto', blockId: 'p1', itemId: 'i1' }
test('leaving crop sends what was waiting', …);                              // 휠 한 번 뒤 바로 Esc → setZoom 한 번
```
- [ ] **Step 2:** `tests/web/overlays.test.tsx`: 9행의 import를 `../../src/core/place`로 바꾸고, 199행의 `focus drag is available only in grid layout`을 지운다(그 약속은 위의 둘째·셋째 테스트가 새 화면에서 지킨다). `npx vitest run tests/web tests/core/place.test.ts` → 새 테스트 실패
- [ ] **Step 3:** `place.ts`에 `focusAfterDrag`(옮기기 + `zoom`), `focusAfterZoom`을 둔다. `src/web/bundle.ts`를 만든다. `FocusDrag.tsx`의 `itemAspect`·`effectiveLayout`을 쓰는 곳(`Toolbar.tsx`, `StoryPane.tsx`)은 `assetAspect`·`resolvedLayout(block, aspectList(...))`으로 바꾸고 파일을 지운다.
- [ ] **Step 4:** `CropLayer.tsx`: 사진 칸을 덮는 층(`data-overlay-block`, 이름 `끌어서 보이는 부분 옮기기`), 삼등분 선, 끌기(문턱 3px, `onPreview`/`onCommit`은 `FocusDrag`와 같은 약속), 휠. 휠은 `addEventListener('wheel', fn, { passive: false })`로 달고 Ctrl이 없을 때만 `preventDefault`한다(한 칸에 0.1배, 1~4 안, `focusAfterZoom`). 새 확대 값은 `cleanZoom(z ± 0.1) ?? 1`이고, 포인터 자리 `p`는 층의 `getBoundingClientRect()`로 잰 칸 안 이야기 px `((clientX − left) / scale, (clientY − top) / scale)`다. 새 `focus`는 그 반올림한 확대 값으로 `focusAfterZoom`을 불러 얻는다.
- [ ] **Step 5:** `StoryPane`: `cropping` 상태. 들어가기는 사진 두 번 누르기(`onPaperDoubleClick`, 738-742행의 갈래에 더한다), 고른 사진에서 Enter(대상이 단추·입력 칸이 아닐 때), 띠의 `자르기`. 휠·키의 값은 `holdPreview`로 모은다(확대가 그대로면 `setFocus`, 바뀌었으면 `setZoom`에 `focus`를 함께). **휠·키·밀대가 만드는 확대 값은 모두 `cleanZoom`(Task 11)을 지난 값(`cleanZoom(z) ?? 1`)으로 `holdPreview`에 얹고 그 값을 보낸다**: 0.1씩 더한 합은 `1.2000000000000002`처럼 어긋나고, 테스트는 보낸 명령을 `applyCommand` 전의 모습으로 읽는다. `focusAfterZoom`도 반올림한 확대 값으로 부른다. 나가기(완료, Enter, Esc, 밖 누르기, 고른 것 바뀜)는 `flushPending` 뒤다. Esc는 자르기에서 나가는 것이 고른 것 풀기보다 먼저다(`onKey`의 `Escape` 갈래, 588-591행 앞).
- [ ] **Step 6:** `Toolbar`: 사진 띠에 `자르기`·`돌리기`, 자르기 띠. 밀대는 `tokens.css` 변수로 입힌다. 움직임은 설계 9.10의 자르기·돌리기 줄.
- [ ] **Step 7:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 8:** UI 작업 규칙의 화면 증명: 자르기 상태(삼등분 선, 띠), 확대 2배, 돌린 사진. 휠을 굴릴 때 작업 면의 `scrollTop`이 그대로인지 실제 브라우저에서 잰다.
- [ ] **Step 9:** 커밋 `feat(web): crop mode in every bundle, zoom by wheel and slider, quarter turn`

### Task 14: 묶음 안에서 옮기기 (UI)

**Files:** Create `src/web/photoDrag.ts`, `tests/web/photodrag.test.tsx`. Modify `src/core/place.ts`, `src/web/StoryPane.tsx`(363-417행의 자리 미끄러짐, 723-736행의 누르기 `onPaperClick`, 편집 장치 층 — 앞 작업들로 밀려 있다), `src/web/BlockHandles.tsx`(모듈 안의 `const EDGE = 48`, `const SCROLL_STEP = 14`를 `export`한다. 하는 일은 그대로다), `src/web/tokens.css`(35-56행 가운데), `src/web/app.css`. Test `tests/core/place.test.ts`

**Interfaces:** Consumes: `aspectsOf`, `aspectList`(Task 13), `bundleGeometry`, `hits`, `MAX_BUNDLE_HEIGHT`, `flushPending`, `send`, `withPreview`(StoryPane 36-43행), `renderPane`, `fig`, `pull`. Produces:
```ts
// src/core/place.ts
export function moveStep(others: Box[], current: Box, want: { x: number; y: number }, width: number, opts?: { maxY?: number }): Box;   // 설계 7.3
export type Guides = { x: number | null; y: number | null };
export function snapMove(others: Box[], box: Box, width: number, tol: number): { box: Box; guides: Guides };                          // 설계 7.5
// src/web/photoDrag.ts
export const DRAG_PX = 4; export const SNAP_PX = 6;
export function dragMaxY(startHeight: number, h: number): number;   // min(startHeight, max(MAX_BUNDLE_HEIGHT, startHeight) − h)
// StoryPane 안
type PhotoDrag = { blockId: string; itemId: string; pointerId: number; x0: number; y0: number; start: Box; current: Box; others: Box[]; startHeight: number; aspects: Aspects; moved: boolean; guides: Guides };
```
끄는 동안: 묶음 `section`에 `data-dragging`, 끄는 `figure`에 `is-live`, 안내선은 편집 장치 층의 `<i class="guide guide-x">`/`guide-y`(화면 1px, `var(--guide)`), 도구 띠는 그리지 않는다.

- [ ] **Step 1:** 실패하는 테스트를 쓴다.
```ts
// tests/core/place.test.ts
const A = B(0,0,400,800), C = B(800,0,400,800);
test('moveStep: blocked one way, sliding the other (예 2)', () => {
  expect(moveStep([A, C], B(400,0,400,800), { x: 430, y: 0 }, 1200)).toEqual(B(400,0,400,800));
  expect(moveStep([A, C], B(400,0,400,800), { x: 430, y: 300 }, 1200)).toEqual(B(400,300,400,800));
});
test('moveStep: a fast drag still ends flush (예 3); a free place beyond is taken (예 4)', () => {
  expect(moveStep([B(700,0,300,300)], B(100,0,200,200), { x: 600, y: 0 }, 1200)).toEqual(B(500,0,200,200));
  expect(moveStep([B(300,0,100,300)], B(50,0,200,200), { x: 450, y: 0 }, 1200)).toEqual(B(450,0,200,200));
});
test('moveStep: maxY stops the top edge', () => expect(moveStep([], B(0,0,400,300), { x: 0, y: 900 }, 1200, { maxY: 800 })).toEqual(B(0,800,400,300)));
test('moveStep on 300 random cases: inside the width, no overlap, and stepping again with the same want changes nothing', …); // seeded(3)
test('snapMove (예 8)', () => {
  const o = [B(0,0,300,300)];
  expect(snapMove(o, B(297,400,200,200), 1200, 6)).toEqual({ box: B(300,400,200,200), guides: { x: 300, y: null } });
  expect(snapMove(o, B(293,400,200,200), 1200, 6).guides.x).toBeNull();
});
test('snapMove: the nearest of left, right and centre wins; never out of the width; the centre only to the middle of the bundle', () => {
  expect(snapMove([], B(497,50,200,200), 1200, 6)).toEqual({ box: B(500,50,200,200), guides: { x: 600, y: null } });   // 가운데가 600에
  expect(snapMove([], B(597,50,200,200), 1200, 6).box.x).toBe(600);                                                    // 왼쪽 가장자리가 600에
  expect(snapMove([], B(1003,300,200,200), 1200, 6).box.x).toBe(1000);                                                 // 오른쪽 가장자리가 1200에
  expect(snapMove([B(900,0,200,100)], B(1097,300,200,200), 1200, 6).box.x).toBe(1097);                                 // 왼쪽이 1100에 붙으면 폭 밖: 붙지 않는다
  expect(snapMove([B(0,300,100,100)], B(500,297,100,100), 1200, 6)).toEqual({ box: B(500,300,100,100), guides: { x: null, y: 300 } });
});
// tests/web/photodrag.test.tsx — p: row 묶음 a,b,c (모두 '세로반.jpg' 800×1600 → 칸 (0,0,400,800), (400,0,400,800), (800,0,400,800)), 아래에 글 t1
test('under 4px is a click; over it the photo is dragged and selected, and nothing is sent until release', () => {
  // pull은 pointerup 뒤에 같은 요소에 click도 낸다(브라우저처럼). 고르기는 그 click에서 지금의 onPaperClick이 한다
  // pull(fig('b'), [500,100], [[502,102]]) → onSelect({ blockId: 'p', itemId: 'b' }), run 없음
  // pull(fig('b'), [500,100], [[500,400]], { up: false }) → run 없음, fig('b').style.top '300px', .photos 높이 '1100px'
});
test('release sends one setItemBox with the aspects of every photo', () => {
  // pull(fig('b'), [500,100], [[500,400]]) → run 한 번:
  // { type: 'setItemBox', blockId: 'p', itemId: 'b', box: { x: 400, y: 300, w: 400, h: 800 }, aspects: { a: 0.5, b: 0.5, c: 0.5 } }
});
test('a neighbour stops the photo and the free axis keeps going', …);       // [[530,400]] → box { x: 400, y: 300, w: 400, h: 800 }
test('back at the start, and Esc during the drag, send nothing; the selection stays', …);
test('at scale 0.25 a pointer move of 100 screen px is 400 story px, and the snap distance is 6 screen px', () => {
  // free 묶음 a: B(0,0,300,300), b: B(400,400,200,200), scale 0.25
  // b를 화면 dx −19(이야기 −76 → x 324: 300에서 24) → box.x 300, .guide-x가 있다 ; dx −18.75(이야기 −75 → 325) → box.x 325, 안내선 없다
});
test('Alt turns snapping off', …);                                           // 위의 첫 경우에 altKey → box.x 324, 안내선 없음
test('the aspects sent are the ones the renderer used', () => {
  // 자료 목록에 없는 사진 → 4/3 ; 별칭 경로로 적힌 사진 → 그 자료의 비율 ; turn 90인 사진 → 돌리기 전 값(1600/1200)
});
test('a cancelled or lost pointer ends the drag with no command', () => {
  // 끄는 중에 pointercancel → run 없음, fig('b').style.top '0px', .guide 없음, 도구 띠가 다시 있다
  // 같은 것을 lostpointercapture로, window의 blur로
});
test('when the story changes under the drag the preview is dropped', …);    // 끄는 중에 show(b가 없는 문서) → 예외 없음, 뒤의 pointerup에 run 없음
test('a refused command puts the photo back', …);                            // run이 false로 끝난다 → fig('b').style.top '0px'
test('a label handle on the selected photo wins over the photo drag; sequence and gif blocks do not drag', …);
```
- [ ] **Step 2:** `npx vitest run tests/core/place.test.ts tests/web/photodrag.test.tsx` → 실패
- [ ] **Step 3:** `place.ts`에 `moveStep`(설계 7.3의 세 걸음), `snapMove`(설계 7.5의 표와 "옮길 때" 줄)를 구현한다.
- [ ] **Step 4:** `tokens.css`에 `--guide: #d4537e;`(쓰는 곳은 `.guide` 하나). `photoDrag.ts`의 상수와 `dragMaxY`.
- [ ] **Step 5:** `StoryPane`: 종이의 `pointerdown`에서 사진 묶음의 `figure`(또는 그 위의 `data-overlay-block` 장치 가운데 글자 손잡이가 아닌 것)를 잡으면 `flushPending` 뒤 `PhotoDrag`를 시작한다. 걸음마다: 바라는 자리 = `start + (포인터가 간 거리 / scale)` → `snapMove(others, 칸, 폭, SNAP_PX / scale)`(Alt면 건너뛴다) → `moveStep(others, current, 자리, 폭, { maxY: dragMaxY(startHeight, h) })` → `setItemBox` 미리 보기(`withPreview`). 안내선은 걸음을 마친 칸이 그 선 위에 있을 때만. 놓으면 `current`가 `start`와 다를 때 `send(setItemBox)` 한 번. `pointercancel`·`lostpointercapture`·창의 `blur`·Esc·고른 사진이 문서에서 사라짐은 미리 보기만 걷는다. 끄는 동안 자리 미끄러짐(363-417행)을 걸지 않는다. 작업 면 끝에서 굴리기는 `BlockHandles.tsx`에서 내보낸 `EDGE`·`SCROLL_STEP`을 들여 쓴다(값을 새로 적지 않는다). 끄는 동안과 끝난 직후의 Alt `keydown`·`keyup`에 `preventDefault`. 고르기는 지금처럼 `onPaperClick`(click)에 둔다: 끌기는 `pointerdown`·`pointermove`·`pointerup`만 맡고 고르지 않는다(4px 안의 누르기도, 끈 뒤도 그 뒤의 click이 고른다).
- [ ] **Step 6:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 7:** UI 작업 규칙의 화면 증명: 끄는 중의 안내선, 놓은 뒤(다른 두 사진이 제자리). **블록 60개 이야기**(임시 동호회에 API로 사진 묶음 60개를 넣는다)에서 사진을 2초 동안 끌며 `requestAnimationFrame` 간격을 재어 **보고만 한다**: 목표는 중앙값 20ms 이하, 100ms 넘는 프레임 없음. 이 숫자는 PC와 같은 PC의 다른 세션 테스트에 따라 달라지므로 통과·실패의 기준이 아니다(이 숫자로 작업을 막거나 커밋을 미루지 않는다). 목표를 넘으면 숫자를 보고에 적고, 끄는 동안 다시 그리는 범위를 그 묶음으로 줄일 수 있는지 본다.
- [ ] **Step 8:** 커밋 `feat(web): drag a photo inside its bundle with stops, snapping and guides`

### Task 15: `swapPhotos` 명령

**Files:** Modify `src/core/commands.ts`, `src/core/labels.ts`. Test `tests/core/placement.test.ts`, `tests/core/labels.test.ts`

**Interfaces:** Consumes: `frozenBoxes`, `normalizeBundle`, `readingOrder`, `bundleGeometry`, `isFree`. Produces:
```ts
| { type: 'swapPhotos'; blockId: string; a: string; b: string; aspects?: Aspects }
```

- [ ] **Step 1:** 실패하는 테스트를 쓴다.
```ts
test('swapPhotos in a template bundle swaps the two places in items and writes no box', () => {
  // grid 묶음 a,b,c,d → swap a,d → items d,b,c,a ; box 없음 ; version 1 ; aspects 없이는 '묶음의 사진이 바뀌었습니다. 다시 해 보세요'
});
test('swapPhotos in a free bundle swaps the two boxes and leaves items alone', () => {
  // freeBundle a: B(0,0,400,300), b: B(400,0,800,600) → a.box B(400,0,800,600), b.box B(0,0,400,300), items 순서 a,b
});
test('swapPhotos refusals', () => {
  // a === b → '같은 사진입니다'
  // bigTop, 비율 [0.75, 1.5, 0.75]인 P1,L2,P3에서 P1과 L2 → '사진의 순서가 그대로입니다'
  // 없는 사진 id → setFocus가 없는 사진에 내는 것과 같은 문장
});
// tests/core/labels.test.ts
[{ type: 'swapPhotos', blockId: 'p', a: 'i', b: 'j' }, '사진 자리 맞바꿈'],
```
- [ ] **Step 2:** `npx vitest run tests/core` → 실패
- [ ] **Step 3:** 명령을 더한다. 템플릿 묶음: `frozenBoxes`로 `aspects`를 검사하고, 두 자리를 바꾼 `items`의 보이는 순서(`readingOrder(bundleGeometry(...).rects)`로 늘어놓은 id)가 전과 같으면 거절, 아니면 그대로 적는다. 직접 놓은 묶음: 두 `box`를 바꾼다. 끝에 `normalizeBundle`. `labels.ts`에 한 줄.
- [ ] **Step 4:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 5:** 커밋 `feat: swapPhotos`

### Task 16: 맞바꾸기 손짓 (UI)

**Files:** Modify `src/web/photoDrag.ts`, `src/web/StoryPane.tsx`(Task 14의 끌기), `src/web/app.css`. Test `tests/web/photodrag.test.tsx`

**Interfaces:** Consumes: `PhotoDrag`, `swapPhotos`(Task 15), `readingOrder`, `bundleGeometry`. Produces:
```ts
// src/web/photoDrag.ts
/** 포인터(묶음 안 이야기 px)가 든, 끄는 사진이 아닌 칸의 색인. 끄는 사진의 지금 칸(live) 안이면 null. rects는 끌기를 시작할 때의 칸들 */
export function swapMate(rects: Box[], dragging: number, live: Box, p: { x: number; y: number }): number | null;
```
짝이 있는 동안: 끄는 `figure`는 시작 자리로 돌아가 `is-leaving`(불투명도 40%), 짝의 칸에 편집 장치 층의 `.mark-drop`(파란 점선 틀, 지금의 놓을 곳 모양)과 글 `자리 바꾸기`.

- [ ] **Step 1:** 실패하는 테스트를 쓴다(Task 14의 row 묶음 a,b,c).
```ts
test('swapMate', () => {
  const r = [B(0,0,400,800), B(400,0,400,800), B(800,0,400,800)];
  expect(swapMate(r, 1, r[1]!, { x: 500, y: 100 })).toBeNull();      // 끄는 사진 안
  expect(swapMate(r, 1, r[1]!, { x: 850, y: 100 })).toBe(2);
  expect(swapMate(r, 1, r[1]!, { x: 850, y: 900 })).toBeNull();      // 빈 곳
});
test('blocked, then the pointer over the neighbour: a mate appears, and releasing there sends one swapPhotos and no setItemBox', () => {
  // pull(fig('b'), [500,100], [[850,100]], { up: false }) → '자리 바꾸기'가 보이고 fig('b').style.left '400px'
  // 놓으면 run 한 번: { type: 'swapPhotos', blockId: 'p', a: 'b', b: 'c', aspects: { a: 0.5, b: 0.5, c: 0.5 } }
});
test('leaving the mate continues the drag; releasing off it sends setItemBox', …);   // [[850,100],[500,400]] → setItemBox, box.y 300
test('a pair whose swap would look the same gets no frame', …);                        // bigTop P1,L2,P3: P1을 L2 위로 → '자리 바꾸기' 없음, 놓으면 run 없음
test('in a free bundle the mate is offered and swapPhotos is sent', …);
```
- [ ] **Step 2:** `npx vitest run tests/web/photodrag.test.tsx` → 실패
- [ ] **Step 3:** `swapMate`를 구현하고 끌기의 걸음에 넣는다: `moveStep` 뒤에 `swapMate(시작할 때의 칸들, 끄는 색인, current, 포인터)`. 짝이 있고 맞바꾼 보이는 순서가 달라질 때만(직접 놓은 묶음은 늘) 짝으로 삼는다. 놓으면 `send(swapPhotos)`. 두 사진은 지금의 자리 미끄러짐(280ms)으로 간다.
- [ ] **Step 4:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 5:** UI 작업 규칙의 화면 증명: 2×2 격자에서 짝이 뜬 모습, 놓은 뒤.
- [ ] **Step 6:** 커밋 `feat(web): drop a blocked photo on its neighbour to swap places`

### Task 17: 크기 손잡이 (UI)

**Files:** Create `src/web/PhotoHandles.tsx`, `tests/web/handles.test.tsx`. Modify `src/core/place.ts`, `src/web/StoryPane.tsx`(편집 장치 층, 908-926행의 글자 층 `<LabelLayer`, 966-980행의 ⊕ `add-below` — 앞 작업들로 밀려 있다), `src/web/app.css`(`.label-handle`, efbdabc의 1550행 근처의 모양을 쓴다). Test `tests/core/place.test.ts`

**Interfaces:** Consumes: `Guides`, Task 14의 끌기 뼈대, `clampLabelCenter`(`src/web/LabelLayer.tsx:51-63`), `aspectsOf`, `send`, `flushPending`. Produces:
```ts
// src/core/place.ts
export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
/** 설계 7.4. maxBottom = max(20000, 시작할 때 묶음 높이). start: 끌기를 시작할 때의 칸(keepRatio의 "이끄는 쪽"을 잰다. 없으면 current) */
export function resizeStep(others: Box[], current: Box, handle: Handle, want: Box, width: number,
  opts: { min: { w: number; h: number }; maxBottom: number; keepRatio?: number; start?: Box }): Box;
/** lead: 비율을 지킬 때 붙는 축. 없으면 손잡이가 맡은 가장자리 모두 */
export function snapResize(others: Box[], box: Box, handle: Handle, width: number, tol: number, min: { w: number; h: number }, lead?: 'x' | 'y'): { box: Box; guides: Guides };
// src/web/PhotoHandles.tsx
export const HANDLE_NAMES: Record<Handle, string>;
export function PhotoHandles(props: { rect: Box; scale: number; blockId: string; onStart(handle: Handle, e: React.PointerEvent): void }): React.JSX.Element;
```
이름: `nw` `왼쪽 위 모서리, 끌어서 크기 바꾸기`, `n` `위 변, 끌어서 크기 바꾸기`, `ne` `오른쪽 위 모서리, 끌어서 크기 바꾸기`, `e` `오른쪽 변, 끌어서 크기 바꾸기`, `se` `오른쪽 아래 모서리, 끌어서 크기 바꾸기`, `s` `아래 변, 끌어서 크기 바꾸기`, `sw` `왼쪽 아래 모서리, 끌어서 크기 바꾸기`, `w` `왼쪽 변, 끌어서 크기 바꾸기`. `title`: 모서리 `끌어서 크기 바꾸기. Shift를 누르면 비율을 지킵니다`, 변 `끌어서 크기 바꾸기`. `tabIndex={-1}`. 끄는 동안 칸 아래의 크기 글자 `400 × 600`(`num`).

- [ ] **Step 1:** 실패하는 테스트를 쓴다.
```ts
// tests/core/place.test.ts
const M = { min: { w: 80, h: 80 }, maxBottom: 20000 };
test('resizeStep: an edge handle stops flush at a neighbour (예 5)', () =>
  expect(resizeStep([B(600,0,600,800)], B(0,0,400,800), 'e', B(0,0,650,800), 1200, M)).toEqual(B(0,0,600,800)));
test('resizeStep: the smallest side (예 6)', () => expect(resizeStep([], B(0,0,400,300), 'e', B(0,0,30,300), 1200, M)).toEqual(B(0,0,80,300)));
test('resizeStep: Shift on a corner keeps the ratio with floor (예 7)', () =>
  expect(resizeStep([B(600,0,600,800)], B(0,0,400,300), 'se', B(0,0,800,300), 1200, { ...M, keepRatio: 4 / 3 })).toEqual(B(0,0,600,450)));
test('resizeStep: the opposite edge never moves; an edge handle ignores the other axis of want', () => {
  expect(resizeStep([], B(400,300,400,300), 'nw', B(350,250,450,350), 1200, M)).toEqual(B(350,250,450,350));
  expect(resizeStep([], B(0,0,400,300), 's', B(50,50,900,500), 1200, M)).toEqual(B(0,0,400,550));   // 's'는 want의 아래 가장자리 50 + 500만 읽는다
});
test('resizeStep: a side that starts under 80 may stay but not shrink', () =>
  expect(resizeStep([], B(0,0,26,260), 'e', B(0,0,10,260), 1200, { min: { w: 26, h: 80 }, maxBottom: 20000 })).toEqual(B(0,0,26,260)));
test('resizeStep on 300 random cases, with and without keepRatio: inside the limits, at least min, no overlap, idempotent', …); // seeded(4)
test('snapResize: only the moving edge snaps, the bundle centre counts (예 8-2), and never below min', () => {
  expect(snapResize([], B(0,0,596,300), 'e', 1200, 6, { w: 80, h: 80 })).toEqual({ box: B(0,0,600,300), guides: { x: 600, y: null } });
  expect(snapResize([B(0,400,82,100)], B(0,0,84,300), 'e', 1200, 6, { w: 84, h: 80 }).box.w).toBe(84);     // 82에 붙으면 min보다 짧다
  expect(snapResize([], B(0,0,596,297), 'se', 1200, 6, { w: 80, h: 80 }, 'y').box).toEqual(B(0,0,596,297)); // 이끄는 쪽이 세로면 가로는 붙지 않는다
});
// tests/web/handles.test.tsx — free 묶음 a: B(0,0,400,300)(글자 L1이 x 0.9, y 0.5, rotate 0), b: B(600,0,600,800), 고른 것은 a
test('a selected photo has eight named handles out of the tab order; a selected block has none', …);
test('an edge handle changes one side and sends one setItemBox', …);     // 'e'를 화면 +100 → box { x: 0, y: 0, w: 500, h: 300 }
test('Shift on a corner keeps the ratio', …);                             // 'se'를 (+400, 0), shiftKey → box { x: 0, y: 0, w: 600, h: 450 }
test('the size is written under the box while dragging', …);              // '500 × 300'
test('shrinking pulls a label inside and sends it in the same command', () => {
  // jsdom은 글자를 재지 못한다(잰 크기 0이면 clampLabelCenter는 0..1로만 자른다): 그려진 .label의 offsetWidth·offsetHeight를 60·40으로 둔다
  // (overlays.test.tsx:149-173의 방식: classList.contains('label')이면 60/40, 아니면 fakeLayout의 값. 끝에 되돌린다)
  // 'e'를 −300 → setItemBox 한 번: box.w 100, labels [{ id: 'L1', x: 0.7, y: 0.5 }]   (100px 칸에서 폭 60인 글자의 가운데는 0.3~0.7)
});
test('a lost pointer on a handle sends nothing', …);                      // pointercancel, lostpointercapture → run 없음, 칸이 제 크기
test('with a photo selected there is no ⊕; with the block selected there is', …);  // '아래에 글 넣기' 단추
test('a side shorter than 40 screen px hides its middle handle', …);      // scale 0.25, 칸 100×300 → 'n', 's' 없음
test('at scale 0.25 the bottom edge handle takes the pointer', …);        // 's'의 pointerdown 뒤 +25 화면 px → h가 100 늘었다
```
- [ ] **Step 2:** `npx vitest run tests/core/place.test.ts tests/web/handles.test.tsx` → 실패
- [ ] **Step 3:** `resizeStep`(설계 7.4: 따로 해 보기, `keepRatio`는 내림과 "가장 큰 W"), `snapResize`(설계 7.5의 "크기를 바꿀 때" 줄)를 구현한다. **`want`를 읽는 법(설계 7.4):** 손잡이는 `want`에서 자기가 맡은 가장자리만 가장자리 좌표로 읽는다 — 왼쪽 `want.x`, 오른쪽 `want.x + want.w`, 위 `want.y`, 아래 `want.y + want.h`. 맡지 않은 가장자리는 `want`에 무엇이 있든 `current`의 것이다. 그래서 `'s'`에 `B(50,50,900,500)`을 주면 아래 가장자리 550만 쓰여 `B(0,0,400,550)`이다(`want.h`를 위를 고정한 크기로 읽지 않는다). `keepRatio`의 이끄는 쪽을 잴 때의 폭·높이도 이렇게 읽은 가장자리와 맞은편 가장자리로 만든 칸의 것이다. Step 1의 다른 예(예 5·6·7, `'nw'`, 26px)는 이 읽기와 맞는다.
- [ ] **Step 4:** `PhotoHandles.tsx`와 StoryPane의 손잡이 끌기: Task 14의 끌기와 같은 뼈대(문턱 없음, `flushPending` 먼저, 미리 보기, 놓을 때 한 번, 끊기면 걷기). `want` = 시작 칸에서 그 손잡이의 가장자리만 `간 거리 / scale`만큼 옮긴 칸 → `snapResize`(Alt면 건너뛴다) → `resizeStep`. `min = { w: min(80, 시작 w), h: min(80, 시작 h) }`. 놓을 때 사진 밖으로 나간 글자를 `clampLabelCenter`로 당겨 `labels`에 싣는다.
- [ ] **Step 5:** ⊕(966-980행)는 `selected.itemId`가 없을 때만 그린다. 자르기 상태에서는 손잡이를 그리지 않는다.
- [ ] **Step 6:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 7:** UI 작업 규칙의 화면 증명: 손잡이 여덟 개(배율 1과 0.25), 끄는 중의 크기 글자, ⊕가 없는 모습.
- [ ] **Step 8:** 커밋 `feat(web): eight resize handles with ratio lock, size readout and label pull-in`

### Task 18: 키보드와 알림 (UI)

**Files:** Modify `src/web/StoryPane.tsx`(키 듣기 `onKey`, efbdabc의 581-620행 — 앞 작업들로 밀려 있다), 편집 장치 층. Create `tests/web/photokeys.test.tsx`

**Interfaces:** Consumes: `holdPreview`, `flushPending`(Task 12), `moveStep`, `resizeStep`, `readingOrder`, `bundleGeometry`, `aspectsOf`, `cropping`. Produces: 편집 장치 층의 사진 고르기 단추(`class="photo-pick"`, 이름 `사진 2 / 3 고르기`, 보이는 순서)와 알림 줄(`<p class="sr-only" aria-live="polite" data-announce>`).

알림의 글: 옮기거나 키운 뒤 `왼쪽에서 240, 위에서 0. 폭 400, 높이 600.` 막혔을 때 `옆 사진에 닿아 멈췄습니다.` / `묶음 가장자리입니다.` / `더 줄일 수 없습니다.`

- [ ] **Step 1:** 실패하는 테스트를 쓴다(가짜 시계. free 묶음 a: B(0,0,400,300), b: B(600,0,400,300), 고른 것은 a).
```ts
test('arrows move 1px, with Shift 10px, and a burst is one setItemBox after 0.4 s', async () => {
  // → → Shift+↓ : run 없음, fig('a').style.left '2px' ; 400ms 뒤 run 한 번: box { x: 2, y: 10, w: 400, h: 300 }
});
test('a held arrow key is one command', async () => {
  // keydown ArrowRight를 30번(30ms 간격) → 400ms 뒤 run 한 번, box.x 30
});
test('Ctrl+arrows change the right and bottom edges; [ and ] keep the ratio from the top-left', async () => {
  // Ctrl+→ ×2 → w 402 ; Ctrl+Shift+↓ → h 310 ; 새 묶음에서 ] → { w: 401, h: 300 } (floor(401 / (4/3))) ; 새 묶음에서 Shift+[ → { w: 390, h: 292 } (floor(390 / (4/3)))
});
test('a blocked nudge sends nothing and says why', async () => {
  // a를 B(200,0,400,300)으로 둔 묶음: → 400ms 뒤 run 없음, 알림 '옆 사진에 닿아 멈췄습니다.'
  // a가 B(0,0,400,300)일 때 ← → '묶음 가장자리입니다.' ; 80×80 칸에서 Ctrl+← → '더 줄일 수 없습니다.'
});
test('after a move the place and size are announced', …);       // '왼쪽에서 2, 위에서 10. 폭 400, 높이 300.'
test('the first arrow in a template bundle freezes it with aspects', …);   // row 묶음에서 ↓ → setItemBox, box.y 1, aspects 포함
test('Alt+ArrowDown still moves the block; a selected label still takes the arrows and [ ]', …);
test('each photo has a pick button in visible order; Enter on it selects, and on the already selected photo enters crop', () => {
  // bigTop P1,L2,P3 → 단추 이름 차례: '사진 1 / 3 고르기'(L2), '사진 2 / 3 고르기'(P1), '사진 3 / 3 고르기'(P3)
});
test('Ctrl+Z inside the 0.4 s sends the move first, then undo, and nothing is sent later', …);   // Editor로, Task 12의 테스트 꼴
test('keys do nothing while cropping or while a text field has focus', …);
```
- [ ] **Step 2:** `npx vitest run tests/web/photokeys.test.tsx` → 실패
- [ ] **Step 3:** 키 듣기에 사진 갈래를 더한다(글자를 고른 때의 갈래가 먼저다). 걸음은 `moveStep`(`maxY` 없이)·`resizeStep`으로 내고 `holdPreview(setItemBox)`에 모은다. 키의 `resizeStep` `opts`는 Task 17의 손잡이와 같은 규칙이다: `start` = 그 키 묶음을 시작할 때(기다리는 값이 없을 때 처음 누른 키) 문서에서 그 사진의 칸(`bundleGeometry`의 칸. 템플릿 묶음이면 템플릿이 잡은 칸), `min = { w: min(80, start.w), h: min(80, start.h) }`, `maxBottom = max(20000, 그때의 묶음 높이)`, `[` `]`는 `keepRatio = start.w / start.h`. 맞춤은 없다. 걸음이 칸을 바꾸지 못하면 모으지 않고 까닭을 알린다(이웃에 닿음 → 첫 글, 0이나 폭에 닿음 → 둘째, `min`에 닿음 → 셋째). 템플릿 묶음이면 `aspects`를 싣는다.
- [ ] **Step 4:** 사진 고르기 단추와 알림 줄을 편집 장치 층에 더한다. 단추는 사진 묶음이나 그 사진을 고른 때만 서고 마우스는 지나간다(`pointer-events: none`, 초점 테두리만 보인다).
- [ ] **Step 5:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 6:** UI 작업 규칙의 화면 증명: Tab으로 간 사진 고르기 단추의 초점 테두리, 화살표로 옮긴 뒤.
- [ ] **Step 7:** 커밋 `feat(web): move and resize a photo from the keyboard, with announcements`

### Task 19: 묶음 띠 (UI)

**Files:** Modify `src/web/bundle.ts`, `src/web/Toolbar.tsx`(efbdabc의 238-241행 사진 띠의 `묶음` 단추, 347-376행 사진 묶음 띠: `name = '사진 묶음 도구'`인 갈래의 `layout-picker` — 앞 작업들로 밀려 있다), `src/web/app.css`(`.bar-status`, efbdabc의 1731행 근처, `.layout-btn`의 눌린 표시와 점). Test `tests/web/toolbar.test.tsx`(89-121행의 두 테스트, Task 8이 더한 `on a free bundle the template button it last used still sends setLayout`, `Toolbar for a sequence block`의 343·345행)

**Interfaces:** Consumes: `isFree`, `resolvedLayout`, `tidyBoxes`, `repairBoxes`, `aspectList`, `LAYOUTS`(`src/web/fields.ts`), `tidyBlock`. Produces:
```ts
// src/web/bundle.ts
/** '직접 놓음' | '템플릿: 격자' | '템플릿: 자동 (큰 사진+아래)' */
export function bundleState(block: PhotosBlock, assets: Map<string, AssetInfo>): string;
export function canTidy(block: PhotosBlock, width: number): boolean;   // 직접 놓은 묶음이고 tidyBoxes가 칸을 바꾼다
```
글: 묶음 이름 `자리 다시 잡기`, 단추 이름 `자동으로 자리 다시 잡기`, `한 줄로 자리 다시 잡기`, `쌓기로 자리 다시 잡기`, `큰 사진+아래로 자리 다시 잡기`, `격자로 자리 다시 잡기`, `절반으로 자리 다시 잡기`. 상태 글자의 `title`: `템플릿은 지금 자리만 잡아 줍니다. 사진을 옮기거나 크기를 바꾸면 직접 놓은 자리가 됩니다.` `빈틈 정리`의 `title`: 켜졌을 때 `사진 사이의 빈 곳을 모두 없애고 위와 왼쪽으로 붙입니다. 일부러 띄운 곳도 닫힙니다.`, 꺼졌을 때 `정리할 빈틈이 없습니다`. 띠의 한 줄: `자리를 다시 잡았습니다. 되돌리려면 Ctrl+Z`(4초).

- [ ] **Step 1:** `tests/web/toolbar.test.tsx`의 89-112행과 113-121행의 두 테스트를 아래로 바꿔 쓴다(지우지 않고 다시 쓴다). 새 이름 때문에 깨지거나 늘 통과하게 되는 두 테스트도 아래 끝에 적은 대로 이름을 대며 고친다.
```ts
test('six template buttons in order send setLayout; none looks pressed', async () => {
  // within(getByRole('group', { name: '자리 다시 잡기' }))의 단추 이름 차례가 위의 여섯
  // 어느 단추에도 aria-pressed, data-resolved 속성이 없다
  // 템플릿 묶음(layout 'row')에서 '격자로 자리 다시 잡기' → setLayout grid ; '한 줄로 자리 다시 잡기' → run 없음
  // 직접 놓은 묶음(layout 'row')에서 '한 줄로 자리 다시 잡기' → setLayout row, 그리고 role="status"에 '자리를 다시 잡았습니다. 되돌리려면 Ctrl+Z'가 4초 동안
});
test('the state text', () => {
  // 가로 1 + 세로 2, auto → '템플릿: 자동 (큰 사진+아래)' ; layout 'grid' → '템플릿: 격자' ; 직접 놓은 묶음 → '직접 놓음' ; role="status"
  // 가로 한 장, auto → '템플릿: 자동 (한 줄)' ; 그 사진이 turn 90이면 '템플릿: 자동 (절반)'
});
test('the bundle button on the photo bar is named by the state and selects the bundle', …);   // 단추 글자 '템플릿: 격자' → onSelect({ blockId: 'p1' })
test('빈틈 정리 is off in a template bundle and when there is nothing to tidy; otherwise it sends tidyBlock', () => {
  // 꺼진 단추: aria-disabled="true", title '정리할 빈틈이 없습니다', 눌러도 run 없음
  // freeBundle a: B(0,0,400,300), b: B(600,100,400,300) → 누르면 { type: 'tidyBlock', blockId: 'p1' }
});
// Task 8이 더한 'on a free bundle the template button it last used still sends setLayout'를 이름을 대며 다시 쓴다(지우지도 접지도 않는다):
//   단추 이름 '한 줄' → '한 줄로 자리 다시 잡기'(묶음 '배치' 안에서 찾았으면 묶음 이름도 '자리 다시 잡기'로). 기대 { type: 'setLayout', blockId: 'p1', layout: 'row' }는 그대로다.
//   위 첫 테스트의 넷째 줄과 같은 약속이지만 따로 둔다.
// 'Toolbar for a sequence block'의 'offers 제목, 회원 and 연속 컷 지우기, and nothing meant for photo bundles'(343·345행)의 두 검사를 새 이름으로 바꾼다(둘 다 toBeNull 그대로):
//   queryByRole('group', { name: '배치' }) → queryByRole('group', { name: '자리 다시 잡기' })
//   queryByRole('button', { name: '묶음' }) → queryByRole('button', { name: /^(템플릿: |직접 놓음)/ })   (사진 띠의 상태 글자 단추)
```
- [ ] **Step 2:** `npx vitest run tests/web/toolbar.test.tsx` → 실패
- [ ] **Step 3:** `bundleState`, `canTidy`를 구현하고 띠를 고친다. 상태 글자의 색: `템플릿:`은 글자 `--pick`·바탕 `--pick-wash`, `직접 놓음`은 글자 `--go`·바탕 `--raise`. 글자는 120ms 동안 바뀐다.
- [ ] **Step 4:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 5:** UI 작업 규칙의 화면 증명: 템플릿 묶음의 띠, 직접 놓은 묶음의 띠, 템플릿을 누른 뒤의 한 줄, 사진들이 미끄러지는 중간(280ms).
- [ ] **Step 6:** 커밋 `feat(web): templates become "place again" actions, with a state text and tidy`

### Task 20: 순서 ◀ ▶ 와 Alt+←/→ (UI)

**Files:** Modify `src/web/Toolbar.tsx`(사진 띠), `src/web/StoryPane.tsx`(키), `src/web/Icon.tsx`(`'chevron-left': [p('M15 6l-6 6 6 6')]`를 더한다: 오른쪽만 그리는 `chevron`(`M9 6l6 6-6 6`)을 좌우로 뒤집은 것. `Icon`은 `name`과 `size`만 받으므로 CSS로 뒤집지 않는다). Test `tests/web/toolbar.test.tsx`, `tests/web/photokeys.test.tsx`

**Interfaces:** Consumes: `orderAfter`, `readingOrder`, `bundleGeometry`, `resolvedLayout`, `aspectList`, `aspectsOf`, `reorderPhoto`, `send`.

글: 단추 `순서 앞으로`(아이콘 `chevron-left`, ◀), `순서 뒤로`(아이콘 `chevron`, ▶). 꺼진 단추의 `title`: 풀린 템플릿이 `큰 사진+아래`이고 보이는 순서의 끝이 아닌데 `orderAfter`가 `null`이면 `이 배치에서는 가로 사진이 늘 위에 놓입니다`, 그 밖에는 단추 이름 그대로.

- [ ] **Step 1:** 실패하는 테스트를 쓴다.
```ts
test('◀ ▶ send reorderPhoto to the neighbour in visible order, with aspects in a template bundle', () => {
  // row a,b,c에서 b: '순서 뒤로' → { type: 'reorderPhoto', blockId: 'p1', itemId: 'b', to: 2, aspects: { a: …, b: …, c: … } } ; '순서 앞으로' → to 0
});
test('the buttons are off at the ends, with one photo, and where 큰 사진+아래 would look the same', () => {
  // bigTop P1,L2,P3: L2(보이는 첫째)의 '순서 뒤로'가 aria-disabled, title '이 배치에서는 가로 사진이 늘 위에 놓입니다'
  // P3의 '순서 앞으로'는 켜져 있다(to 1)
});
test('Alt+ArrowRight and Alt+ArrowLeft do the same and prevent the browser default; with no photo selected they are left alone', …);
```
- [ ] **Step 2:** `npx vitest run tests/web` → 실패
- [ ] **Step 3:** 단추와 키를 더한다. `to`는 보이는 순서에서의 새 자리다. 사진을 고른 때의 Alt+←/→는 `keydown`에서 `preventDefault`한다.
- [ ] **Step 4:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 5:** UI 작업 규칙의 화면 증명 + **실제 Chrome에서** 사진을 고르고 Alt+←를 눌러 주소가 바뀌지 않는지 본다. 뒤로 가면 키를 `,` `.`로 바꾸고(단추는 그대로) 보고에 적는다.
- [ ] **Step 6:** 커밋 `feat(web): reorder a photo in visible order by buttons and Alt+arrows`

### Task 21: 밖으로 끌기 (UI)

**Files:** Modify `src/web/photoDrag.ts`, `src/web/StoryPane.tsx`(Task 14의 끌기, 624-643행 `targetAt`, 419-470행 `settle`·`flyPhoto` — 앞 작업들로 밀려 있다), `src/web/motion.ts`(`flyPhoto`에 끝 인자 `duration`을 더한다. 기본 460), `src/web/app.css`(`.mark-line` 1209행, `.mark-drop` 1226행, `.mark-note` 1248행을 쓴다 — efbdabc의 줄 번호). Test `tests/web/photodrag.test.tsx`

**Interfaces:** Consumes: Task 14의 끌기, `movePhoto`, `MAX_PER_BLOCK`, `flyPhoto`(`src/web/motion.ts:14-44`. 지금은 `flyPhoto(from, to, src, delay)`이고 길이가 `const duration = 460`으로 박혀 있다), `assetAspect`, `send`. Produces:
```ts
// src/web/motion.ts — duration 없이 부르면 지금과 같다(사진 넣기의 날기는 그대로 460ms)
export function flyPhoto(from: Rect, to: Rect, src: string, delay: number, duration = 460): number;   // 돌려주는 값은 지금처럼 duration + delay
// src/web/photoDrag.ts
export const LEAVE_PX = 40;
export type Zone = 'in' | 'out';
/** top, bottom: 지금 그려진 .photos의 화면 위·아래 끝. in → out은 40px 넘게 벗어났을 때, out → in은 top ≤ y ≤ bottom일 때만 */
export function dragZone(prev: Zone, pointerY: number, top: number, bottom: number): Zone;
export type DropTarget = { kind: 'slot'; index: number } | { kind: 'block'; blockId: string };   // StoryPane의 것을 이리로 옮겨 함께 쓴다
/** 사진 옮기기의 놓을 곳. 4장 묶음의 가운데는 { kind: 'full' }. 옮겨도 같은 곳(제 묶음, 한 장뿐인 묶음의 바로 위·아래 경계)과 사진 묶음이 아닌 블록은 null */
export function dropFor(story: Story, from: { blockId: string; itemId: string }, target: DropTarget | null): DropTarget | { kind: 'full'; blockId: string } | null;
// StoryPane 안: targetAt(e: DragEvent)의 몸통을 targetAtPoint(el: Element | null, clientY: number, video: boolean): DropTarget 으로 빼고 둘이 함께 쓴다
```
글: `이 묶음으로 옮기기`, `여기에 새 묶음으로`, `사진 4장이 다 찼습니다`. "밖"인 동안: 끄는 `figure`는 시작 자리에서 `is-leaving`(40%), 폭 120px의 작은 사진(`.drag-ghost`)이 포인터를 따라다니고, 묶음의 높이는 나가는 순간 그대로다.

- [ ] **Step 1:** 실패하는 테스트를 쓴다.
```ts
test('dragZone (설계 9.2)', () => {
  expect(dragZone('in', 840, 0, 800)).toBe('in');     // 아래 끝에서 40
  expect(dragZone('in', 841, 0, 800)).toBe('out');
  expect(dragZone('in', -41, 0, 800)).toBe('out');
  expect(dragZone('out', 820, 0, 800)).toBe('out');   // 띠에 돌아온 것으로는 안이 되지 않는다
  expect(dragZone('out', 800, 0, 800)).toBe('in');
});
test('dropFor', () => {
  // [p1(x,y), t, p2(z), p4(4장)], from p1의 x: block p2 → 그대로 ; block p4 → { kind: 'full', blockId: 'p4' } ; block p1 → null ; slot 2 → 그대로
  // [p1(x 한 장), t], from p1의 x: slot 0, slot 1 → null ; slot 2 → 그대로
});
test('flyPhoto takes a duration, and without one it still runs 460 ms', () => {
  // jsdom에는 animate가 없다: HTMLElement.prototype.animate를 vi.fn(() => ({}))로 두고 끝에 지운다(storypane.test.tsx:191의 방식. flyPhoto가 돌려받은 값에 onfinish를 적으므로 객체를 돌려준다)
  // flyPhoto(크기 있는 rect, 크기 있는 rect, 'x.jpg', 0) → 460을 돌려주고 animate의 둘째 인자 duration 460 ; 끝 인자 280을 주면 280
});
// 아래는 StoryPane. .photos와 섹션의 getBoundingClientRect는 storypane.test.tsx:181, 451의 방식으로 흉내 낸다.
// jsdom에는 document.elementFromPoint가 없으므로(typeof undefined: vi.spyOn을 쓸 수 없다)
// Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: … })로 정의하고 끝에 지운다
// 문서: p1(row a,b,c, 높이 800), t1, p2(z 한 장), p4(4장). 화면에서 p1의 .photos는 y 0~800
test('widening a gap downwards stays "in"; 40 screen px past the stopped photo is "out"', () => {
  // b를 사진의 맨 아래(y 790)에서 잡고 아래로: 사진은 maxY 800에서 멈춘다(묶음 높이 1600). 포인터가 아래 끝 +39 → fig('b')가 is-leaving이 아니다 ; +41 → is-leaving, .drag-ghost가 있다
  // 같은 것을 scale 0.25로(화면 39 / 41)
});
test('while "out" the blocks below do not move, and coming back continues from where it left', …);   // t1 섹션의 top이 나가기 전과 같다
test('out and back in, then release: one setItemBox', …);
test('released over the middle of another bundle: movePhoto to that block, and the photo is still selected there', async () => {
  // run 한 번: { type: 'movePhoto', blockId: 'p1', itemId: 'b', to: { blockId: 'p2' }, aspect: 0.5 }
  // 답으로 온 문서를 show하면 onSelect({ blockId: 'p2', itemId: 'b' })
});
test('released on a boundary: movePhoto to { at }, and the selection follows into the new bundle', …);   // to: { at: 2 } ; 새 문서에서 b가 든 블록을 고른다
test('over a full bundle: the note 사진 4장이 다 찼습니다, no frame, and releasing sends nothing', …);
test('released nowhere, or Esc while out: nothing is sent and the photo is back', …);
```
- [ ] **Step 2:** `npx vitest run tests/web/photodrag.test.tsx` → 실패
- [ ] **Step 3:** `dragZone`, `dropFor`를 구현한다. `targetAt`을 `targetAtPoint`로 빼고 포인터 좌표(`document.elementFromPoint`)로도 부른다.
- [ ] **Step 4:** 끌기에 두 상태를 넣는다(설계 9.2의 표와 오가는 규칙). "밖"에서 놓으면 `dropFor`의 결과로 `send(movePhoto)`: `block` → `to: { blockId }`, `slot` → `to: { at: index }`, `aspect`는 `assetAspect`(돌리기 전). 맞바꿀 짝(Task 16)은 "안"에서만 본다.
- [ ] **Step 5:** 옮긴 뒤: 그 사진의 `itemId`를 기억해 두었다가 새 문서에서 그 사진이 든 묶음을 찾아 `onSelect({ blockId, itemId })`. 움직임은 설계 9.10의 "다른 묶음으로 옮기기" 줄(옛 화면 자리에서 새 자리로 `flyPhoto(옛 자리, 새 자리, src, 0, 280)` — 280ms = `--t-slow`, 닿을 때까지 제자리 비우기, 새 묶음이면 `settle` 기록), 작은 사진은 160ms. 사진 넣기의 날기(`settle`의 `flyPhoto(…, flights * 55)`)는 `duration` 없이 그대로 부른다. `prefers-reduced-motion`이면 없다.
- [ ] **Step 6:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 7:** UI 작업 규칙의 화면 증명: 밖으로 끈 모습(흐린 제자리, 작은 사진, 가로선과 `여기에 새 묶음으로`), 묶음 위(`이 묶음으로 옮기기`), 꽉 찬 묶음 위, 놓은 뒤.
- [ ] **Step 8:** 커밋 `feat(web): drag a photo out to another bundle or to a new one`

### Task 22: Alt+Shift+↑/↓ (UI)

**Files:** Modify `src/web/photoDrag.ts`, `src/web/StoryPane.tsx`(키). Test `tests/web/photodrag.test.tsx`, `tests/web/photokeys.test.tsx`

**Interfaces:** Consumes: `DropTarget`, `movePhoto`, Task 21의 "옮긴 뒤 고르기", 알림 줄(Task 18), `assetAspect`, `send`. Produces:
```ts
/** 그 방향의 첫 놓을 곳. 경계는 로고 블록의 앞까지만. passedFull: 거기까지 가며 4장 묶음을 지났다. 없으면 null */
export function nextPlace(story: Story, blockId: string, dir: -1 | 1): { target: DropTarget; passedFull: boolean } | null;
```
알림: `사진 4장이 다 찬 묶음을 지나 새 묶음으로 옮겼습니다.`

- [ ] **Step 1:** 실패하는 테스트를 쓴다.
```ts
test('nextPlace (설계 9.8의 예)', () => {
  // [A(3장), B(4장), 글]: nextPlace(A, 1) → { target: { kind: 'slot', index: 1 }, passedFull: false }
  // [A(2장), N(1장), B(4장), 글]: nextPlace(N, 1) → { target: { kind: 'slot', index: 3 }, passedFull: true }   (바로 옆 경계는 건너뛴다)
  // [A(2장), N(1장)]: nextPlace(N, -1) → { target: { kind: 'block', blockId: 'A' }, passedFull: false }
  // [N(1장), 글]: nextPlace(N, -1) → null ; [글, N(1장), 로고]: nextPlace(N, 1) → null
});
test('Alt+Shift+ArrowDown sends movePhoto to the next place and Alt+ArrowDown still moves the block', …);
test('pressing twice moves twice', async () => {
  // [A(a,b,c), B(4장), 글], a를 고르고 Alt+Shift+↓ → movePhoto { blockId: 'A', itemId: 'a', to: { at: 1 }, aspect }
  // 답의 문서(a가 새 묶음 N에)를 show → onSelect({ blockId: N, itemId: 'a' })
  // 다시 Alt+Shift+↓ → movePhoto { blockId: N, to: { at: 3 } }, 알림 '사진 4장이 다 찬 묶음을 지나 새 묶음으로 옮겼습니다.'
});
test('at the top or bottom nothing is sent', …);
```
- [ ] **Step 2:** `npx vitest run tests/web` → 실패
- [ ] **Step 3:** `nextPlace`(설계 9.8: 바로 옆 경계 → 그다음 블록이 3장 이하의 사진 묶음이면 그 묶음 → 그 너머의 경계 → …, 옮겨도 같은 곳은 건너뛴다)와 키를 더한다.
- [ ] **Step 4:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 5:** UI 작업 규칙의 화면 증명: 키로 두 번 옮긴 앞뒤.
- [ ] **Step 6:** 커밋 `feat(web): move a photo to the next bundle or boundary with Alt+Shift+arrows`

### Task 23: 바꾸기 (UI)

**Files:** Modify `src/web/AssetPane.tsx`, `src/web/App.tsx`, `src/web/Toolbar.tsx`(사진 띠), `src/web/StoryPane.tsx`(Esc의 차례). Create `tests/web/replace.test.tsx`

**Interfaces:** Consumes: `replacePhoto`, `send`. Produces:
```ts
// src/web/AssetPane.tsx — 새 prop. 있으면 사진 한 장을 누르는 것이 고르기 대신 이것을 부른다(영상 칸은 듣지 않는다)
onPickOne?: ((ref: AssetRef) => void) | null;
// src/web/App.tsx (Editor)
const [replacing, setReplacing] = useState<{ blockId: string; itemId: string } | null>(null);
// src/web/Toolbar.tsx — 새 props
replacing?: boolean; onReplace?(): void;
// src/web/StoryPane.tsx — 새 props. App이 replacing 상태를 내려 주고, Esc의 차례는 StoryPane의 키 듣기(onKey)가 정한다
// (지금의 테스트가 StoryPane을 이 둘 없이 그리므로 둘 다 optional이다. 없으면 고르는 중이 아니다)
replacing?: boolean; onCancelReplace?(): void;
```
글: 단추 `바꾸기`(아이콘 `image`), 고르는 중의 띠 한 줄 `왼쪽에서 바꿀 사진을 누르세요`.

- [ ] **Step 1:** 실패하는 테스트를 쓴다(`Editor`와 `api` 흉내).
```ts
test('with exactly one photo picked on the left, 바꾸기 replaces at once and clears the pick', …);   // api.command(activity, { type: 'replacePhoto', blockId, itemId, src: 그 사진의 ref })
test('with none or several picked it waits: the bar says 왼쪽에서 바꿀 사진을 누르세요, and the next photo clicked on the left replaces', …);
test('a closed asset panel is opened; a video cannot be picked; a photo already used can', …);
test('Esc or a click elsewhere stops waiting without a command, and Esc again clears the selection', …);
test('the same photo shows the refusal 같은 사진입니다 in the header', …);
```
- [ ] **Step 2:** `npx vitest run tests/web/replace.test.tsx` → 실패
- [ ] **Step 3:** 구현한다. Esc의 차례는 설계 9.8 그대로이고 StoryPane의 키 듣기(`onKey`의 `Escape` 갈래)가 정한다: 열린 작은 판 → 끌기 → 바꿀 사진 고르는 중(`props.replacing`이면 `props.onCancelReplace()`만 하고 끝) → 자르기 → 고른 것 풀기. App은 `<StoryPane replacing={replacing !== null} onCancelReplace={() => setReplacing(null)}`로 넘긴다.
- [ ] **Step 4:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 5:** UI 작업 규칙의 화면 증명: 고르는 중의 띠와 자료 칸, 바꾼 뒤(자리·제목·글자는 그대로).
- [ ] **Step 6:** 커밋 `feat(web): replace a photo in place from the asset panel`

### Task 24: 끝에서 끝까지 — "내가 놓은 대로 저장된다"

**Files:** Modify `tests/e2e/smoke.test.ts`(흐름 하나를 더한다. 지금의 흐름과 도움 함수는 그대로). 화면을 보고 고칠 것이 나오면 그 파일.

**Interfaces:** Consumes: 앞의 모든 작업. `makeClub`, `buildApp`, `launchBrowser`(지금 흐름이 쓰는 것).

- [ ] **Step 1:** 흐름 `what I placed is what is saved`를 쓴다. 사진은 임시 폴더에 sharp로 만든다: 단색 `빨강.jpg` `초록.jpg` `파랑.jpg`(1200×1600) 그리고 네 칸의 색이 다른 `네칸.jpg`(1600×1200, Task 5의 색).
```ts
// 1. 세 단색 사진을 한 묶음으로 넣는다(자동 → 한 줄). 원본 폴더의 파일 목록과 크기·고친 시각을 적어 둔다.
// 2. 가운데 사진을 마우스로 아래로 200 화면 px 끌어 놓는다 → 상태 글자 '직접 놓음', 다른 두 사진의 화면 자리가 끌기 전과 1px 안.
// 3. 오른쪽 아래 손잡이로 그 사진을 (+60, +60) 키운다. '네칸.jpg'를 새 묶음으로 넣어 돌리기 한 번, 자르기에서 밀대(`확대`)로 2배(놓을 때 setZoom 하나).
//    휠로 2배를 만들지 않는다: 실제 시간에서는 휠 열 칸이 0.4초 간격을 넘어 명령 여럿으로 나뉠 수 있다.
//    이어서 그 사진 위에서 휠을 한 칸만 굴린다: 휠 앞뒤로 작업 면의 scrollTop이 같다(이 한 칸도 0.4초 뒤 setZoom 하나다).
//    배율을 0.25로 바꿔 첫 묶음의 왼쪽 사진을 Alt를 누른 채(맞춤 없이) 화면 50px 내린다 → 그 box.y가 정확히 200 늘었다.
// 4. 화면에서 사진마다 가운데 자리(이야기 px)와 블록 높이를 잰다.
// 5. 저장(PNG). 높이 = 블록 높이의 합. 단색 사진마다 가운데 픽셀이 그 색, 비워 둔 자리(가운데 사진이 있던 곳)의 픽셀이 (255,255,255).
//    돌리고 확대한 '네칸.jpg': 화면에서 칸의 네 귀퉁이 안쪽 20px의 색과 저장한 PNG의 같은 점의 색이 같다.
// 6. GET /api/story: 첫 묶음의 모든 사진에 box가 있고 서로 hits가 아니다. version 2.
// 7. 이 흐름이 처음 손댄 뒤 보낸 명령 수 n을 손짓이 아니라 GET /api/activities/:a/history의 undo로 센다:
//    2의 끌기 직전의 undo 길이 n0, 지금의 길이 n1, n = n1 − n0. 기록이 다 차면 이 셈이 틀리므로 n1 < 10(HISTORY_LIMIT)이고 n ≤ 10이어야 한다(expect로 잰다).
//    되돌리기 단추를 n번 누른다 → 어느 사진에도 box·zoom·turn이 없다, version 1.
// 8. 원본 폴더가 1에서 적은 것과 같다.
// 9. 사진을 고르고 Alt+ArrowLeft → page.url()이 그대로다. Alt를 누른 채 사진을 끌어 놓고 Alt를 뗀 뒤 ArrowRight → 사진이 1px 옮겨진다(키가 편집 화면으로 간다).
```
- [ ] **Step 2:** `npx vitest run tests/e2e/smoke.test.ts` → 새 흐름이 통과할 때까지 드러난 흠을 고친다. 고친 것마다 그 흠을 잡는 jsdom 또는 core 테스트를 그 기능의 테스트 파일에 더한다.
- [ ] **Step 3:** 저장이 흐리지 않은지(Task 6의 시험과 같은 조건): 3600×2400 줄무늬 사진(폭 1px 흑백 세로 줄이 번갈아)을 넣고 손잡이로 300×1200 칸으로 줄인 뒤 자르기의 밀대로 2배(focus 가운데, `setZoom` 하나)로 해 저장한 PNG의 그 칸 한 줄에서 밝기 최솟값 < 64, 최댓값 > 192. 확대가 없으면(덮는 그림 1800×1200) 옛 한도 2400으로도 선명해 이 시험은 아무것도 재지 못한다.
- [ ] **Step 4:** `npx tsx scripts/demo-club.ts`의 임시 동호회로 띄워 UI 작업 규칙대로 전체를 한 번 돌며 캡처한다(템플릿 묶음 → 끌기 → 손잡이 → 맞바꾸기 → 밖으로 → 자르기 → 돌리기 → 바꾸기 → 빈틈 정리 → 템플릿으로 다시 → 작업 내역 열기: 이름들이 이 계획의 것인지 → 미니맵과 저장 대화 상자의 미리 보기). 본 것과 고친 것을 보고에 적는다.
- [ ] **Step 5:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 6:** 커밋 `test: end to end, what I placed is what is saved`

### Task 25: `duplicateBlock`과 `복제` (UI)

**Files:** Modify `src/core/commands.ts`, `src/core/labels.ts`, `src/web/Toolbar.tsx`(묶음 띠), `src/web/StoryPane.tsx`(복제한 묶음 고르기). Test `tests/core/placement.test.ts`, `tests/core/labels.test.ts`, `tests/web/toolbar.test.tsx`

**Interfaces:** Consumes: `normalizeBundle`(Task 7, `commands.ts` 안), `renderPane`과 그것이 돌려주는 `show`(`tests/helpers/weblayout.ts`, Task 13). Produces:
```ts
| { type: 'duplicateBlock'; blockId: string }
```
글: 단추 `복제`(아이콘 `copy`). 작업 기록 이름: `사진 묶음 복제함`, `글 복제함`, `연속 컷 복제함`, `움짤 복제함`(블록을 못 찾으면 `고침`).

- [ ] **Step 1:** 실패하는 테스트를 쓴다.
```ts
test('duplicateBlock puts a deep copy right below with every id new', () => {
  // 직접 놓은 묶음(사진 둘: box, zoom 2, turn 90, 제목, 글자 하나) → blocks 길이 +1, 원본 바로 아래
  // 복사본: 블록·사진·글자의 id가 원본의 어느 id와도 다르고 서로 다르다. id를 뺀 나머지는 toEqual. 입력 문서는 그대로다
});
test('a copy of a hand-edited mixed bundle is tidied; the original is left as it is', …);   // 섞인 묶음(사진 둘 가운데 하나에만 box)을 복제 → 복사본의 어느 사진에도 box가 없다(normalizeBundle, 설계 6.10). 원본 블록은 box까지 그대로
test('text, sequence and gif blocks are duplicated; a logo block is refused', …);   // '로고 블록은 복제할 수 없습니다' ; 컷의 id도 새것 ; 움짤은 같은 파일
test('storyFault is null after duplicating a free bundle', …);
// tests/core/labels.test.ts — before 문서에 그 종류의 블록이 있을 때
'사진 묶음 복제함', '글 복제함', '연속 컷 복제함', '움짤 복제함', 그리고 없는 blockId → '고침'
// tests/web/toolbar.test.tsx — 고르기는 StoryPane의 일이라 renderBar(Toolbar만 그린다)로는 잴 수 없다.
// 이 테스트는 renderPane과 그 show(tests/helpers/weblayout.ts)로 StoryPane째 그린다
test('복제 on the bundle bar sends duplicateBlock and the copy becomes the selection', …);
// 묶음 p1을 고르고 띠의 '복제' → run 한 번 { type: 'duplicateBlock', blockId: 'p1' } ; 복사본이 p1 바로 아래에 든 문서를 show → onSelect({ blockId: 복사본의 id })
```
- [ ] **Step 2:** `npx vitest run tests/core tests/web/toolbar.test.tsx` → 실패
- [ ] **Step 3:** 명령(깊은 복사, `newId`로 모든 id. 사진 묶음이면 끝에 복사본을 `normalizeBundle`로 다듬는다: 설계 6.10의 다듬는 명령 목록에 `duplicateBlock`(복사본)이 있다. 원본은 다듬지 않는다), 이름, 단추를 더한다. 복제 뒤에는 답으로 온 문서에서 원본 바로 아래 블록을 고른다.
- [ ] **Step 4:** `npm run typecheck && npx vitest run` → 통과
- [ ] **Step 5:** UI 작업 규칙의 화면 증명: 복제한 뒤(복사본이 골라져 있다).
- [ ] **Step 6:** 커밋 `feat: duplicate a block`

---

## 일부러 뺀 것

- 설계 2절 "이번에 하지 않는 것"의 모든 항목.
- 설계 11.6의 "옛 스키마(`z.literal(1)`)로는 버전 2가 읽히지 않는다": 옛 스키마가 이 브랜치에 남지 않으므로 시험으로 두지 않는다. 같은 약속을 이 빌드 쪽에서 `버전 3은 거절한다`(Task 2)가 잰다.
- 미니맵, 저장 대화 상자, 종이 나눔: 설계 10절대로 고칠 것이 없다. Task 24의 화면 돌기에서 눈으로 본다.
