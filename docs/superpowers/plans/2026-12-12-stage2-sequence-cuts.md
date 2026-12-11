# 2단계: 영상에서 연속 컷 뽑기 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 왼쪽 자료에서 영상을 누르면 영상 전체가 필름 띠로 펼쳐지고, 도구가 표시해 둔 후보 5컷을 끌어서 고친 뒤 "연속 컷으로 넣기"를 누르면 회원 한 명의 스윙 연속 컷 블록이 이야기에 들어간다. 영상 하나당 캡처·자르기·붙이기에 쓰던 시간을 1분 안으로 줄인다.

**Architecture:** 영상은 핵심 층(`src/core`)이 프로젝트 의존성으로 받아 온 ffmpeg으로 푼다(실측 영상이 모두 HEVC여서 브라우저 재생에 기대지 않는다). 영상을 처음 열 때 초당 30장의 작은 미리보기 프레임과 움직임 값을 한 번 만들어 사용자 폴더 캐시에 두고, 필름 띠 화면은 그 프레임만 보여 준다. "넣기"를 누르면 고른 프레임만 원본 해상도로 다시 뽑아 `등록\_도구\컷\`에 저장하고, 문서에는 새 블록 종류 `sequence`를 넣는 명령을 보낸다. 표현 컴포넌트가 `sequence`를 그리므로 편집 화면과 내보내기가 같은 모습이다.

**Tech Stack:** 1단계와 같다(Node 24, TypeScript ESM, Vitest, Fastify, React 19 + Vite, sharp, playwright-core, zod). 추가: `ffmpeg-static`(설치할 때 ffmpeg 실행 파일을 함께 받는다).

**Spec:** `docs/superpowers/specs/2026-12-11-club-post-maker-design.md` (이 계획은 4.2의 "연속 컷" 블록과 4.5를 구현한다. 4.9 MCP, 4.4.2 틀, 4.6 짤은 다음 계획들이다.)

## Global Constraints

- 1단계 계획(`docs/superpowers/plans/2026-12-11-stage1-editor.md`)의 Global Constraints와 "화면 디자인 방향"이 그대로 적용된다. 아래는 이번 단계에 더해지는 것이다.
- 영상 원본은 읽기만 한다. 이번 단계에서 새로 쓰는 곳은 둘뿐이다: `~/.club-post-maker/cache/video/**`(미리보기 프레임, 영상 대표 그림)와 `<활동 폴더>\등록\_도구\컷\**`(뽑은 컷). 모든 쓰기는 `assertWritable`을 거친다.
- ffmpeg은 `spawn`에 인자 배열로 넘긴다(셸을 거치지 않는다). 입력은 자료 목록(`listAssets`)에 있는 영상 파일 하나뿐이고, 네트워크를 쓰지 않는다. 표준 입력은 닫는다.
- ffmpeg 실행 파일 위치는 환경 변수 `CLUB_POST_MAKER_FFMPEG`가 있으면 그것, 없으면 `ffmpeg-static`이 알려 주는 경로다. 실행 파일이 없어도 영상과 무관한 기능은 모두 동작하고, 영상을 열 때만 한 문장으로 알린다: `영상 기능에 필요한 ffmpeg을 찾지 못했습니다. npm install을 다시 실행하세요.`
- ffmpeg 옵션과 필터는 쓰기 전에 받아 온 실행 파일의 도움말(`ffmpeg -h full`, `ffmpeg -h filter=<이름>`)로 확인한다. 버전마다 옵션 이름이 다르다.
- 미리보기 프레임은 초당 30장(`PREVIEW_FPS = 30`), 세로 480픽셀(`PREVIEW_HEIGHT = 480`)이다. 문서에 적는 컷의 시점 `t`는 초 단위이고 `프레임 번호 / 30`이다(소수 셋째 자리까지).
- 필름 띠에서 본 프레임과 저장되는 컷은 같은 프레임이다. 원본 해상도 컷은 미리보기와 같은 프레임 선택 방식으로 뽑는다.
- 연속 컷 블록은 4~6컷이다. 후보는 5컷을 낸다.
- 서버가 끝날 때 실행 중인 ffmpeg을 모두 끝낸다. 테스트는 ffmpeg 프로세스를 남기지 않는다.
- 테스트용 영상은 테스트가 임시 폴더(이름에 한글과 공백)에 직접 만든다. 저장소에 영상 파일을 넣지 않는다. 사용자의 실제 폴더(`G:\`, 내려받기, 문서)는 읽지도 쓰지도 않는다.
- 커밋은 `feat/stage2-sequence-cuts` 브랜치에 한다.
- 화면을 만드는 Task 7, 8은 시작할 때 frontend-design 스킬을 불러 읽고, 1단계 계획의 "화면 디자인 방향"과 아래 "필름 띠 디자인"을 따른다. 시험용 동호회 폴더로 화면을 띄워 캡처를 보고 스스로 고친 뒤 끝낸다.

## 필름 띠 디자인

필름 띠는 창 전체를 덮는 작업 화면이다(`<dialog>`, Esc로 닫힘). 영상 하나를 고르는 동안에는 이야기가 보일 필요가 없다.

**이 화면에서 눈에 띄는 것 하나: 초 눈금자.** 이야기 옆의 야드 눈금자가 이미지 길이를 픽셀로 재듯이, 필름 띠 아래에 가로 눈금자가 영상 길이를 초로 잰다. 1초마다 눈금과 숫자가 있고, 눈금자 위로 움직임 크기를 페어웨이 색 선 하나로 그린다. 컷 표시는 야드 눈금자의 블록 손잡이와 같은 둥근 티 마커에 번호를 적은 것이고, 고른 표시는 블루 티 색이다. 나머지는 조용하게 둔다.

```
┌ VID_20260524_101502.mp4  12.4초                                      [닫기] ┐
│ ┌────────┐  넣을 모습                                                       │
│ │        │  ┌───┬───┬───┬───┬───┐                                          │
│ │ 고른   │  │ 1 │ 2 │ 3 │ 4 │ 5 │   (저장될 블록과 같은 배치: 같은 높이,   │
│ │ 컷     │  └───┴───┴───┴───┴───┘    틈 없이 한 줄)                        │
│ │ 480px  │  [컷 더하기] [이 컷 빼기]                                        │
│ └────────┘  표시를 끌거나 ← → 키로 한 프레임씩 옮깁니다. Shift를 누르면 … │
│ ▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢▢  영상 전체(시간 순서)         │
│ ───╱╲──────────╱╲╲─────────────────  움직임 선                              │
│ 0 ┬──①──┬─────┬──②──┬──③─④─┬──⑤──┬  초 눈금자와 표시                      │
│                          [이 컷만 사진으로 넣기]   [연속 컷으로 넣기]       │
└──────────────────────────────────────────────────────────────────────────────┘
```

- 모두 왼쪽 정렬이고, 구역은 선 하나로만 나눈다. 카드, 그림자, 색 띠를 쓰지 않는다. 그림(프레임)은 모서리가 각지다.
- 제목·회원 입력은 이 화면에 두지 않는다. 넣은 뒤 오른쪽 설정 칸의 제목 칸에 초점이 가고 거기서 "이름 : 한 줄 평"을 쓴다.
- 움직임은 없다. 끄는 대로 바로 따라온다.
- 문구: 여는 중 `영상을 펼치는 중입니다`, 뽑는 중 `컷을 뽑는 중입니다`, 주요 버튼 `연속 컷으로 넣기`(다시 고를 때는 `컷 바꾸기`), 보조 버튼 `이 컷만 사진으로 넣기`, `컷 더하기`, `이 컷 빼기`. 컷이 4개보다 적으면 주요 버튼을 끄고 `연속 컷은 4~6컷입니다.`를 보여 준다. 오류는 무엇이 잘못됐고 어떻게 하면 되는지를 한 문장으로 쓴다.

## Review Focus

1. 세로로 찍은 휴대폰 영상(회전 정보가 붙은 영상) → 미리보기와 컷이 눕지 않고 바로 선다. Task 3 `portrait phone video is upright`, Task 4 `cuts are upright`.
2. 손으로 들고 찍어 화면 전체가 흔들리거나 움직임이 뚜렷하지 않은 영상 → 후보가 한곳에 몰리거나 겹치지 않고, 요청한 수만큼 나온다. Task 2 `global shake is not motion`, `candidates are distinct and ascending`.
3. ffmpeg 실행 파일이 없다(회사 네트워크에서 설치 스크립트가 막힌 경우) → 사진·글·저장은 그대로 되고, 영상을 누를 때만 한 문장으로 알린다. Task 1 `missing binary`, Task 6 `sheet without ffmpeg answers with the sentence`.
4. 같은 영상을 빠르게 두 번 열거나, 펼치는 도중에 창을 닫거나 서버를 끈다 → ffmpeg은 한 번만 돌고, 반쯤 만든 캐시는 쓰이지 않으며, 프로세스가 남지 않는다. Task 3 `concurrent opens share one run`, `half-made cache is not used`, Task 6 `closing the app stops running work`.
5. 평소보다 긴 영상(몇 분짜리)이나 영상이 아닌 `.mp4` → 디스크를 채우거나 멈추지 않고 한 문장으로 거절한다. Task 3 `refuses a video longer than two minutes`, `refuses a file that is not a video`.

---

## File Structure

```
package.json                 ffmpeg-static 추가
src/core/ffmpeg.ts           ffmpeg 찾기와 실행(새 파일)
src/core/motion.ts           순수 함수: 움직임 값, 움직임 덩어리, 후보 시점(새 파일)
src/core/video.ts            영상 펼치기(미리보기·분석·캐시), 대표 그림, 컷 뽑기(새 파일)
src/core/paths.ts            cutsDir 추가
src/core/types.ts            SequenceBlock 추가
src/core/commands.ts         insertSequence, setSequenceCuts, 제목 명령 확장
src/core/library.ts          AssetInfo.kind에 'cut' 추가
src/core/store.ts            아는 블록 종류에 'sequence' 추가
src/core/export.ts           빠진 컷도 missing에 넣기
src/render/StoryView.tsx     sequence 블록 그리기
src/render/story.css
src/server/app.ts            영상 길 4개, 끝날 때 정리
src/web/api.ts               영상 API
src/web/FilmStrip.tsx        필름 띠 화면(새 파일)
src/web/filmstrip.ts         순수 함수: 표시 옮기기 규칙(새 파일)
src/web/AssetPane.tsx  App.tsx  StoryPane.tsx  Inspector.tsx  app.css
tests/helpers/video.ts       시험용 영상 만들기(새 파일)
tests/core/ffmpeg.test.ts  motion.test.ts  video.test.ts
tests/server/video.test.ts  tests/web/filmstrip.test.tsx  tests/e2e/smoke.test.ts
scripts/demo-club.ts         시험용 영상 2개 추가
README.md
```

---

### Task 1: ffmpeg 실행기와 시험용 영상

**Files:**
- Modify: `package.json`
- Create: `src/core/ffmpeg.ts`, `tests/helpers/video.ts`
- Test: `tests/core/ffmpeg.test.ts`

**Interfaces:**
- Produces:

```ts
// src/core/ffmpeg.ts
export class VideoError extends Error {}          // message는 화면에 그대로 보여 주는 한국어 한 문장
export const FFMPEG_MISSING = '영상 기능에 필요한 ffmpeg을 찾지 못했습니다. npm install을 다시 실행하세요.';
export function ffmpegPath(): string;             // CLUB_POST_MAKER_FFMPEG → ffmpeg-static. 파일이 없으면 VideoError(FFMPEG_MISSING)
export type RunOptions = { timeoutMs?: number; onStdout?(chunk: Buffer): void };   // timeoutMs 기본 5분
export function runFfmpeg(args: string[], opts?: RunOptions): Promise<void>;
// 항상 '-hide_banner', '-nostdin', '-loglevel', 'error'를 앞에 붙인다. 0이 아닌 종료 → VideoError.
// 시간 초과 → 프로세스를 끝내고 VideoError('영상 처리가 너무 오래 걸려 멈췄습니다. 더 짧은 영상으로 해 보세요.')
export function stopAllFfmpeg(): Promise<void>;   // 실행 중인 것을 모두 끝내고, 끝난 뒤에 풀린다

// tests/helpers/video.ts
export type FixtureVideo = {
  name: string; width: number; height: number; frames: number;       // 30fps 고정
  codec?: 'hevc' | 'h264';                                           // 기본 'hevc'
  rotate?: 90;                                                       // 휴대폰 세로 영상처럼 회전 정보를 붙인다
  mark?: boolean;                                                    // 프레임 번호 표식을 그린다(기본 false)
  draw(i: number): { box?: { x: number; y: number; w: number; h: number }; shift?: { dx: number; dy: number } };
};
export function makeVideo(dir: string, v: FixtureVideo): Promise<string>;   // 만든 파일의 절대 경로
export function frameIndexOf(image: Buffer): Promise<number>;               // 표식에서 프레임 번호를 읽는다(크기가 바뀐 그림도 읽는다)
```

`makeVideo`는 무늬가 있는 배경(체크무늬) 위에 흰 상자를 그린 프레임을 코드로 만들어 ffmpeg에 흘려 넣어 인코딩한다. `shift`는 화면 전체를 그만큼 옮긴다(손떨림 흉내). `mark`가 켜져 있으면 프레임 i의 왼쪽 아래에 가로 폭의 1/16짜리 정사각형 칸 8개를 가로로 놓아 i를 이진수로 적는다(흰 칸 = 1, 검은 칸 = 0, 왼쪽이 낮은 자리). 압축과 크기 변경을 거쳐도 어떤 프레임인지 정확히 읽기 위한 것이다. 표식은 프레임마다 바뀌어 움직임으로 잡히므로, 후보 시점을 확인하는 테스트의 영상에는 켜지 않는다.

- [ ] **Step 1: `npm install ffmpeg-static`.** 실행 파일 받기에 실패하면 다른 곳에서 내려받지 말고 BLOCKED로 보고한다. 받은 실행 파일로 `-version`과 `-decoders`(hevc가 있는지), `-encoders`(libx265가 있는지)를 확인해 보고서에 적는다. libx265가 없으면 `makeVideo`의 'hevc'는 한 문장으로 실패하게 하고 보고서에 알린다.
- [ ] **Step 2: 실패하는 테스트 쓰기.**

```ts
test('runs from a Korean path with spaces', async () => {
  const file = await makeVideo(dir /* '…\\내 드라이브 테스트 x\\영상 모음' */, still(30));
  const chunks: Buffer[] = [];
  await runFfmpeg(['-i', file, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'], { onStdout: (c) => chunks.push(c) });
  expect((await sharp(Buffer.concat(chunks)).metadata()).width).toBe(180);
});
test('decodes HEVC', …);                       // codec 'hevc'로 만든 영상에서 한 프레임을 뽑는다
test('a file that is not a video fails with a sentence', async () => {
  await expect(runFfmpeg(['-i', textFileNamedMp4, '-f', 'null', '-'])).rejects.toBeInstanceOf(VideoError);
});
test('missing binary', async () => {           // CLUB_POST_MAKER_FFMPEG를 없는 경로로
  expect(() => ffmpegPath()).toThrow(FFMPEG_MISSING);
});
test('timeout stops the process', …);          // timeoutMs 50, 끝난 뒤 실행 중인 ffmpeg이 없다
test('stopAllFfmpeg ends running work', …);
```

- [ ] **Step 3: 실패 확인.** Run: `npx vitest run tests/core/ffmpeg.test.ts` — Expected: FAIL
- [ ] **Step 4: 구현.**
- [ ] **Step 5: 통과 확인, 전체 `npx vitest run`과 `npm run typecheck`.** Expected: PASS
- [ ] **Step 6: 커밋.** `git commit -m "feat: bundled ffmpeg runner and video fixtures"`

---

### Task 2: 움직임 값과 후보 시점 (순수 함수)

**Files:**
- Create: `src/core/motion.ts`
- Test: `tests/core/motion.test.ts`

**Interfaces:**
- Produces:

```ts
export type Burst = { start: number; peak: number; end: number };    // 프레임 번호
export function motionScores(frames: Uint8Array[], width: number, height: number): number[];
// 회색조 프레임들. 결과 길이 = frames.length, [0]은 0.
// 프레임을 가로 6 × 세로 8칸으로 나눠 칸마다 앞 프레임과의 평균 밝기 차를 구하고,
// 값 = max(0, 가장 큰 칸 10%의 평균 − 모든 칸의 중앙값). 화면 전체가 같이 움직이면 모든 칸이 함께 올라 상쇄된다.
export function findBursts(scores: number[], fps: number): Burst[];
// 5프레임 이동 평균 → 문턱 = max(최댓값 × 0.25, NOISE_FLOOR) → 이어진 구간. 0.3초 안쪽으로 떨어진 구간은 합치고 0.1초보다 짧은 구간은 버린다.
// 최댓값이 NOISE_FLOOR보다 작으면 [].
export function pickCandidates(scores: number[], fps: number, count?: number): number[];   // count 기본 5
```

`pickCandidates` 규칙(프레임 번호, `q = round(0.4 × fps)`):

| 덩어리 | 후보 5개 |
|---|---|
| 없음 | 같은 간격: `round((k + 1) × (n − 1) / (count + 1))`, k = 0…count−1 |
| 1개 | `start − q`, `start`와 `peak`의 가운데, `peak`, `peak`와 `end`의 가운데, `end + q` |
| 2개 이상 (마지막이 main, 그 앞이 prev) | `첫 덩어리의 start − q`, `prev.peak`, `main.peak`, `main.peak`와 `main.end`의 가운데, `main.end + q` |

그 뒤 0…n−1로 자르고, 겹치거나 순서가 뒤집힌 값은 한 프레임씩 밀어 모두 다르고 오름차순이 되게 한다. 프레임 수가 `count`보다 적으면 있는 프레임을 모두 낸다. `count`가 5가 아니면 "없음" 규칙을 쓴다.

- [ ] **Step 1: 실패하는 테스트 쓰기.** `pulse(n, from, to, h)`는 길이 n에서 from…to만 h인 배열이다.

```ts
test('no motion → evenly spaced', () => expect(pickCandidates(new Array(121).fill(0), 30)).toEqual([20, 40, 60, 80, 100]));
test('one burst → setup, backswing, impact, follow, finish', () => {
  const c = pickCandidates(pulse(150, 60, 75, 40), 30);
  expect(c).toHaveLength(5);
  expect(c[0]).toBeLessThan(58); expect(c[0]).toBeGreaterThan(40);       // 덩어리 앞 정지 구간
  expect(c[2]).toBeGreaterThanOrEqual(58); expect(c[2]).toBeLessThanOrEqual(77);   // 덩어리 안
  expect(c[4]).toBeGreaterThan(77); expect(c[4]).toBeLessThan(95);
});
test('two bursts → one cut from the earlier burst, three around the last', () => {
  const s = pulse(240, 40, 55, 30).map((v, i) => (i >= 160 && i <= 178 ? 40 : v));
  const c = pickCandidates(s, 30);
  expect(c[0]).toBeLessThan(40);
  expect(c[1]).toBeGreaterThanOrEqual(38); expect(c[1]).toBeLessThanOrEqual(57);
  expect(c[2]).toBeGreaterThanOrEqual(158); expect(c[2]).toBeLessThanOrEqual(180);
  expect(c[4]).toBeGreaterThan(178);
});
test('candidates are distinct and ascending', () => {       // 덩어리가 영상 맨 앞·맨 끝에 붙은 경우, 프레임이 8장뿐인 경우
  for (const s of [pulse(40, 0, 6, 40), pulse(40, 33, 39, 40), pulse(8, 2, 5, 40)]) {
    const c = pickCandidates(s, 30);
    expect(new Set(c).size).toBe(c.length);
    expect([...c].sort((a, b) => a - b)).toEqual(c);
    c.forEach((f) => { expect(f).toBeGreaterThanOrEqual(0); expect(f).toBeLessThan(s.length); });
  }
});
test('fewer frames than count → every frame', () => expect(pickCandidates([0, 0, 0], 30)).toEqual([0, 1, 2]));
test('global shake is not motion', () => {       // 무늬 배경 전체가 프레임마다 1~2픽셀씩 움직이는 60프레임
  expect(findBursts(motionScores(shakeFrames, 64, 112), 30)).toEqual([]);
});
test('a moving box over a shaking background is one burst', () => {   // 20~30프레임에서만 상자가 움직인다
  const b = findBursts(motionScores(shakeWithBoxFrames, 64, 112), 30);
  expect(b).toHaveLength(1);
  expect(b[0]!.peak).toBeGreaterThanOrEqual(19); expect(b[0]!.peak).toBeLessThanOrEqual(31);
});
test('a brightness change over the whole frame is not motion', …);
test('nearby bursts merge, a single-frame spike is dropped', …);
```

- [ ] **Step 2: 실패 확인.** Run: `npx vitest run tests/core/motion.test.ts` — Expected: FAIL
- [ ] **Step 3: 구현.** `NOISE_FLOOR`는 위 시험 프레임들로 맞추고 값과 근거를 주석 한 줄로 남긴다.
- [ ] **Step 4: 통과 확인.** Expected: PASS
- [ ] **Step 5: 커밋.** `git commit -m "feat: motion scores and candidate frames"`

---

### Task 3: 영상 펼치기 (미리보기 프레임, 분석, 캐시)

**Files:**
- Create: `src/core/video.ts`
- Test: `tests/core/video.test.ts`

**Interfaces:**
- Consumes: `runFfmpeg`, `VideoError` (Task 1), `motionScores`, `pickCandidates` (Task 2), `userDir`, `assertWritable`
- Produces:

```ts
export const PREVIEW_FPS = 30;
export const PREVIEW_HEIGHT = 480;
export const MAX_SECONDS = 120;
export type VideoSheet = {
  key: string;                 // 캐시 폴더 이름: sha1(절대 경로, 크기, 고친 시각)
  frameCount: number; fps: 30; duration: number;      // duration = frameCount / 30
  width: number; height: number;                      // 보는 사람 기준(회전 반영)의 원본 크기
  previewWidth: number; previewHeight: number;
  motion: number[];            // 프레임마다 0~1(가장 큰 값이 1, 모두 0이면 모두 0)
  candidates: number[];        // pickCandidates의 결과
};
export function openVideo(absPath: string): Promise<VideoSheet>;
export function previewFrame(absPath: string, index: number): Promise<Buffer>;   // JPEG. 범위 밖 → VideoError
export function videoPoster(absPath: string): Promise<Buffer>;                   // JPEG, 긴 변 320. 1초 지점(더 짧으면 가운데) 프레임. 캐시
export function pruneVideoCache(maxAgeDays?: number): Promise<void>;             // 기본 30일. 마지막으로 쓴 지 오래된 영상 캐시 폴더를 지운다
```

- `openVideo`는 `userDir()/cache/video/<key>/`에 `f-00001.jpg…`와 `sheet.json`을 만든다. 임시 폴더에 다 만든 뒤 이름을 바꿔 자리에 놓는다. `sheet.json`이 없는 폴더는 없는 것으로 본다.
- 이미 있으면 ffmpeg을 돌리지 않고 `sheet.json`을 읽어 돌려주며, 그 파일의 고친 시각을 지금으로 바꾼다(정리 기준).
- 같은 영상을 동시에 열면 한 번만 만든다.
- 분석용 프레임은 가로 64픽셀 회색조로 받아 `motionScores`에 넘긴다. 가능하면 미리보기와 한 번의 풀기로 함께 만든다.
- 길이가 `MAX_SECONDS`를 넘으면 `VideoError('2분보다 긴 영상은 펼칠 수 없습니다. 필요한 부분만 잘라 낸 영상을 쓰세요.')`. 영상이 아니면 `VideoError('영상을 읽을 수 없습니다. 파일이 깨졌거나 영상이 아닙니다.')`.
- `videoPoster`는 `openVideo`를 부르지 않는다(자료 목록에 영상이 수십 개 있어도 가볍게).

- [ ] **Step 1: 실패하는 테스트 쓰기.** 영상은 `makeVideo`로 한글·공백 폴더에 만든다. `burst`는 180×320, 90프레임, 40~55프레임에서만 상자가 움직인다.

```ts
test('opens an HEVC video in a Korean path', async () => {
  const s = await openVideo(burstFile);
  expect(s.frameCount).toBeGreaterThanOrEqual(89); expect(s.frameCount).toBeLessThanOrEqual(91);
  expect(s.fps).toBe(30); expect(s.duration).toBeCloseTo(s.frameCount / 30, 5);
  expect([s.width, s.height]).toEqual([180, 320]);
  expect(s.previewHeight).toBe(480); expect(s.previewWidth).toBe(270);
  expect(s.motion).toHaveLength(s.frameCount); expect(Math.max(...s.motion)).toBe(1);
  expect(s.candidates).toHaveLength(5);
  expect(s.candidates.some((f) => f >= 38 && f <= 57)).toBe(true);
});
test('preview frame i is frame i of the video', async () => {      // markedFile: 180×320, 90프레임, mark: true
  for (const i of [0, 17, 60, 89]) expect(await frameIndexOf(await previewFrame(markedFile, i))).toBe(i);
});
test('portrait phone video is upright', async () => {              // 320×180으로 찍고 rotate: 90
  const s = await openVideo(rotatedFile);
  expect(s.width).toBeLessThan(s.height); expect(s.previewWidth).toBeLessThan(s.previewHeight);
});
test('second open does not run ffmpeg', …);                         // f-00001.jpg의 고친 시각이 그대로, sheet는 같다
test('concurrent opens share one run', …);                          // Promise.all 두 번 → 캐시 폴더 하나, 임시 폴더 0개
test('half-made cache is not used', …);                             // sheet.json 없는 <key> 폴더를 미리 만들어 둔다 → 새로 만든다
test('still video → evenly spaced candidates', …);
test('refuses a video longer than two minutes', …);                 // 16×16, 1fps로 만든 121초 영상
test('refuses a file that is not a video', …);
test('poster is a small jpeg and is cached', …);
test('the original is untouched and nothing is written beside it', …);   // 바이트 해시와 폴더 목록 비교
test('prune removes only caches unused for longer than the limit', …);
```

- [ ] **Step 2: 실패 확인.** Run: `npx vitest run tests/core/video.test.ts` — Expected: FAIL
- [ ] **Step 3: 구현.**
- [ ] **Step 4: 통과 확인, 전체 스위트와 타입 검사.** Expected: PASS
- [ ] **Step 5: 커밋.** `git commit -m "feat: open a video into preview frames with candidates"`

---

### Task 4: 컷 뽑아 저장하기

**Files:**
- Modify: `src/core/video.ts`, `src/core/paths.ts`, `src/core/library.ts`, `src/web/App.tsx`(타입 검사가 통과하는 만큼만)
- Test: `tests/core/video.test.ts`, `tests/core/library.test.ts`

**Interfaces:**
- Consumes: Task 1, 3
- Produces:

```ts
// paths.ts
export function cutsDir(activityDir: string): string;      // toolDir(activityDir)\컷
// video.ts
export type CutFile = { src: AssetRef; t: number; width: number; height: number };   // src.root 'activity', src.path '등록/_도구/컷/<이름>'
export function extractCuts(roots: Roots, video: AssetRef, frames: number[]): Promise<CutFile[]>;
// library.ts
export type AssetInfo = { …; kind: 'photo' | 'video' | 'cut'; … };
```

- `frames`는 미리보기 프레임 번호 1~6개다. 0개, 7개 이상, 범위 밖, 같은 번호 중복은 `VideoError`(`컷은 한 번에 1~6개까지 뽑을 수 있습니다.` / `영상 길이를 벗어난 컷입니다.`).
- 파일 이름: `<영상 파일 이름에서 확장자를 뺀 것>-<sha1(video.path)의 앞 6자>-f<다섯 자리 프레임 번호>.jpg`. 같은 이름의 파일이 이미 있으면 다시 만들지 않고 그대로 쓴다.
- 원본 해상도, 바로 선 방향, 눈으로 구별되지 않는 품질의 JPEG. 여러 컷은 영상을 한 번만 풀어 함께 뽑는다. 임시 이름으로 쓴 뒤 이름을 바꾼다.
- 결과 순서는 `frames` 순서와 같고 `t = 프레임 번호 / 30`(소수 셋째 자리 반올림).
- `listAssets`는 `cutsDir`의 `.jpg`를 `kind: 'cut'`으로 끝에 덧붙인다(가로세로·윗부분 밝기는 사진과 같은 방법, `takenAt`은 null, 중복 묶기 대상이 아님). 왼쪽 자료 칸에는 보이지 않게 `App`이 걸러 넘긴다.

- [ ] **Step 1: 실패하는 테스트 쓰기.**

```ts
test('extracts the frames the preview showed, at original size', async () => {
  const cuts = await extractCuts(roots, markedRef, [10, 45, 80]);      // mark: true 영상
  expect(cuts.map((c) => c.t)).toEqual([0.333, 1.5, 2.667]);
  for (const [k, i] of [10, 45, 80].entries()) {
    const abs = resolveAsset(cuts[k]!.src, roots);
    expect((await sharp(abs).metadata()).width).toBe(180);
    expect(await frameIndexOf(await fs.readFile(abs))).toBe(i);
  }
});
test('cut file names carry the video name, a path hash and the frame', async () => {
  const [c] = await extractCuts(roots, { root: 'activity', path: '영상 모음/스윙 01.mp4' }, [45]);
  expect(c!.src.path).toMatch(/^등록\/_도구\/컷\/스윙 01-[0-9a-f]{6}-f00045\.jpg$/);
});
test('an existing cut is reused, not rewritten', …);          // 두 번째 호출 뒤 파일의 고친 시각이 그대로
test('cuts are upright', …);                                   // rotate: 90 영상 → 컷의 가로 < 세로
test('rejects 0, 7, duplicate and out-of-range frames', …);
test('writes only under 등록\\_도구\\컷 and leaves the video untouched', …);
test('listAssets reports cuts with kind cut and their size', …);
test('cuts are not offered as photos', …);                     // kind 'photo' 목록에 없다
```

- [ ] **Step 2: 실패 확인 → Step 3: 구현 → Step 4: 통과 확인(전체 스위트, 타입 검사).**
- [ ] **Step 5: 커밋.** `git commit -m "feat: extract cuts at original size"`

---

### Task 5: 연속 컷 블록 (문서 형식, 명령, 그리기, 내보내기)

**Files:**
- Modify: `src/core/types.ts`, `src/core/commands.ts`, `src/core/store.ts`, `src/core/export.ts`, `src/render/StoryView.tsx`, `src/render/story.css`
- Modify(타입 검사가 통과하고 블록을 고를 수 있는 만큼만): `src/web/StoryPane.tsx`, `src/web/Inspector.tsx`
- Test: `tests/core/commands.test.ts`, `tests/core/store.test.ts`, `tests/render/storyview.test.tsx`, `tests/core/export.test.ts`

**Interfaces:**
- Produces:

```ts
// types.ts
export type SequenceCut = { id: string; src: AssetRef; t: number };
export type SequenceBlock = { id: string; type: 'sequence'; video: AssetRef; cuts: SequenceCut[]; title?: Overlay };
export type Block = TextBlock | PhotosBlock | SequenceBlock | LogoBlock;
// commands.ts — Command에 추가
  | { type: 'insertSequence'; at: number; video: AssetRef; cuts: { src: AssetRef; t: number }[] }
  | { type: 'setSequenceCuts'; blockId: string; cuts: { src: AssetRef; t: number }[] }
```

- `insertSequence`, `setSequenceCuts`: 컷이 4~6개가 아니면 `CommandError('연속 컷은 4~6컷이어야 합니다.')`. 컷은 `t` 오름차순으로 저장한다. 로고 블록은 계속 맨 끝이다(사진 넣기와 같은 규칙). `setSequenceCuts`는 `src`가 같은 컷의 `id`를 유지하고 제목을 그대로 둔다.
- `setTitle`은 `sequence` 블록의 제목도 바꾼다(`itemId`가 있으면 `CommandError`). `textToTitle`, `titleToText`는 `sequence` 블록을 `photos` 블록과 똑같이 다룬다. `removeBlock`, `moveBlock`은 그대로 동작한다.
- `store.ts`의 아는 블록 종류에 `'sequence'`를 더한다. 문서 `version`은 1 그대로다(옛 도구는 모르는 블록 종류를 보고 열기를 거절한다).
- 그리기: 사진 묶음과 같은 위아래 여백, 컷들은 `computeLayout(비율들, 'row', width)`로 같은 높이·틈 없이 한 줄, 제목은 사진 묶음의 블록 제목과 같은 자리·같은 규칙(자동 색은 컷들의 윗부분 밝기로, 최대 폭은 블록 폭 − 32px). 찾을 수 없는 컷은 사진과 같은 빈 자리 표시.
- 내보내기: 찾을 수 없거나 읽지 못한 컷도 `missing`에 들어간다.
- 화면 쪽은 이 작업에서 완성하지 않는다. 연속 컷 블록을 눌러 고를 수 있고, 설정 칸에 사진 묶음과 같은 제목·회원·색·크기 칸과 `지우기`가 보이면 된다(배치 고르기, 사진별 설정, 자유 글자는 없다).

- [ ] **Step 1: 실패하는 테스트 쓰기.**

```ts
test('insertSequence adds a sequence block with cuts in time order', () => {
  const s = applyCommand(withLogo, { type: 'insertSequence', at: 99, video: vid, cuts: [cut(2.0), cut(0.5), cut(1.0), cut(1.5)] }, ids());
  expect(s.blocks.map((b) => b.type)).toEqual(['text', 'sequence', 'logo']);
  expect((s.blocks[1] as SequenceBlock).cuts.map((c) => c.t)).toEqual([0.5, 1.0, 1.5, 2.0]);
});
test.each([3, 7])('insertSequence with %i cuts is refused', …);       // '연속 컷은 4~6컷이어야 합니다.'
test('setSequenceCuts keeps ids of cuts that stay, and the title', …);
test('setTitle works on a sequence block; with itemId it is refused', …);
test('textToTitle moves a paragraph onto the sequence block above', …);
test('a story with a sequence block loads; an unknown block type is still refused', …);   // store.test.ts
test('sequence: five portrait cuts in one row, equal heights, no gaps', () => {          // 1080×1920 컷 5개, width 1200
  const cuts = container.querySelectorAll('.sequence figure');
  expect([...cuts].map((f) => (f as HTMLElement).style.width)).toEqual(['239px', '239px', '239px', '239px', '244px']);   // computeLayout 'row' 그대로
  expect((container.querySelector('.sequence .photos') as HTMLElement).style.height).toBe('426px');
});
test('sequence title sits top-left across the cuts and picks white on dark cuts', …);
test('missing cut draws the placeholder', …);
test('export: a sequence block is shot at layout height + 24, and a missing cut is reported', …);
```

- [ ] **Step 2: 실패 확인 → Step 3: 구현 → Step 4: 통과 확인(전체 스위트, 타입 검사).**
- [ ] **Step 5: 커밋.** `git commit -m "feat: sequence block in the document, on screen and in the export"`

---

### Task 6: 서버 길

**Files:**
- Modify: `src/server/app.ts`, `src/server/main.ts`, `src/web/api.ts`
- Test: `tests/server/video.test.ts`

**Interfaces:**
- Consumes: Task 3, 4
- Produces:

| 길 | 답 |
|---|---|
| `GET /api/activities/:a/video/poster?path=<활동 폴더 기준 경로>` | `image/jpeg` |
| `GET /api/activities/:a/video/sheet?path=` | `VideoSheet` (처음에는 몇 초 걸린다) |
| `GET /api/activities/:a/video/frame?path=&i=<프레임>&k=<sheet.key>` | `image/jpeg`. `k`가 지금의 key와 같으면 `Cache-Control: private, max-age=31536000, immutable` |
| `POST /api/activities/:a/video/cuts` 본문 `{ path, frames }` | `CutFile[]` |

```ts
// api.ts
api.videoPosterUrl(activity: string, ref: AssetRef): string
api.videoSheet(activity: string, ref: AssetRef): Promise<VideoSheet>
api.videoFrameUrl(activity: string, ref: AssetRef, key: string, i: number): string
api.extractCuts(activity: string, ref: AssetRef, frames: number[]): Promise<CutFile[]>
```

- `path`는 그 활동의 자료 목록에 `kind: 'video'`로 있는 것(별칭 포함)만 받는다. 아니면 404 `영상을 찾을 수 없습니다.`
- `VideoError`는 400과 그 문장으로, ffmpeg이 없을 때는 500과 `FFMPEG_MISSING`으로 답한다.
- 서버를 시작할 때 `pruneVideoCache()`를 부르고(실패해도 시작은 계속), 앱이 닫힐 때 `stopAllFfmpeg()`을 부른다.
- 새 길도 기존 요청 검사(Host, Origin, Sec-Fetch-Site)를 그대로 지난다.

- [ ] **Step 1: 실패하는 테스트 쓰기.**

```ts
test('sheet, frame, poster and cuts work for a video in a Korean path', …);   // 200, 형식, cuts 뒤 파일이 등록\_도구\컷에 있다
test('a path that is not a listed video is 404', …);     // 사진 경로, '../x.mp4', 절대 경로, 등록/_도구/컷/…
test('frame with the current key is immutable; with a stale key it is not', …);
test('sheet without ffmpeg answers with the sentence', …);                     // CLUB_POST_MAKER_FFMPEG를 없는 경로로 → 500, FFMPEG_MISSING. 같은 서버에서 /story는 200
test('video routes are behind the request guard', …);                          // Host가 다르면 403
test('closing the app stops running work', …);                                 // sheet 요청 중에 app.close() → 남은 ffmpeg 없음
```

- [ ] **Step 2: 실패 확인 → Step 3: 구현 → Step 4: 통과 확인(전체 스위트, 타입 검사).**
- [ ] **Step 5: 커밋.** `git commit -m "feat: video routes"`

---

### Task 7: 필름 띠 화면

**Files:**
- Create: `src/web/FilmStrip.tsx`, `src/web/filmstrip.ts`
- Modify: `src/web/AssetPane.tsx`, `src/web/App.tsx`, `src/web/app.css`, `scripts/demo-club.ts`
- Test: `tests/web/filmstrip.test.tsx`, `tests/web/assetpane.test.tsx`

**Interfaces:**
- Consumes: Task 5, 6
- Produces:

```ts
// filmstrip.ts (순수 함수)
export function moveMarker(markers: number[], index: number, to: number, frameCount: number): number[];
// index번째 표시를 to로 옮긴다. 이웃 표시를 넘지 못한다(이웃 ± 1 프레임에서 멈춘다). 0…frameCount−1.
export function addMarker(markers: number[], frameCount: number): { markers: number[]; added: number } | null;   // 가장 넓은 빈 구간의 가운데. 6개면 null
export function removeMarker(markers: number[], index: number): number[] | null;                                // 1개면 null
export function frameAtX(x: number, stripWidth: number, frameCount: number): number;
// FilmStrip.tsx
export function FilmStrip(props: {
  activity: string; video: AssetInfo;
  initialFrames?: number[];                       // 있으면 후보 대신 이것으로 시작(다시 고르기)
  submitLabel?: string;                           // 기본 '연속 컷으로 넣기'
  onSequence(cuts: CutFile[]): void;              // 4~6컷
  onSinglePhoto?(cut: CutFile): void;             // '이 컷만 사진으로 넣기'. 없으면 버튼을 그리지 않는다
  onClose(): void;
}): React.JSX.Element;
```

동작:

- 왼쪽 자료 칸의 영상 조각에 대표 그림(`videoPosterUrl`, 늦게 불러오기)과 재생 표시를 보여 주고, 누르면(Enter·Space 포함) 필름 띠가 열린다. `다음 단계에서 지원` 문구는 없앤다.
- 열리면 `videoSheet`를 부르고 그동안 `영상을 펼치는 중입니다`를 보여 준다. 실패하면 서버의 문장을 보여 주고 `닫기`만 남긴다.
- 표시는 `sheet.candidates`(또는 `initialFrames`)로 시작한다. 고른 표시 하나가 있고 큰 미리보기는 그 프레임이다.
- 표시를 끌면 `moveMarker` 규칙으로 움직이고 큰 미리보기와 "넣을 모습"이 바로 따라온다. ← →는 한 프레임, Shift와 함께는 10프레임. Tab으로 표시 사이를 옮긴다. 표시마다 `aria-label="컷 3, 7.9초"`.
- 필름 띠(영상 전체의 작은 프레임들) 위에 마우스를 올리면 큰 미리보기가 그 프레임을 보여 주고, 벗어나면 고른 표시의 프레임으로 돌아온다. 띠를 누르면 가장 가까운 표시를 고른다(옮기지 않는다).
- 고른 표시 앞뒤 3프레임은 미리 불러 둔다.
- `연속 컷으로 넣기` → `컷을 뽑는 중입니다` → `api.extractCuts` → `onSequence`. 실패하면 문장을 보여 주고 화면은 그대로 둔다. 뽑는 동안에는 닫기와 Esc를 막는다.
- 이 작업에서 `App`은 `onSequence`로 `insertSequence`를 이야기 맨 끝(로고 앞)에 보내고, 띠를 닫고, 새 블록을 고른다. `onSinglePhoto`와 다시 고르기는 Task 8이다.
- `scripts/demo-club.ts`가 시험용 영상 2개(세로 1개는 회전 정보 포함, 스윙처럼 한 번 크게 움직이는 것 1개와 두 번 움직이는 것 1개)를 만들게 한다.

- [ ] **Step 1: 실패하는 테스트 쓰기.**

```ts
test('moveMarker stops one frame short of its neighbours and at the ends', () => {
  expect(moveMarker([10, 20, 30], 1, 5, 100)).toEqual([10, 11, 30]);
  expect(moveMarker([10, 20, 30], 1, 99, 100)).toEqual([10, 29, 30]);
  expect(moveMarker([10, 20, 30], 2, 500, 100)).toEqual([10, 20, 99]);
  expect(moveMarker([10, 20, 30], 0, -4, 100)).toEqual([0, 20, 30]);
});
test('addMarker fills the widest gap; six is the limit', () => {
  expect(addMarker([10, 20, 80, 90], 100)).toEqual({ markers: [10, 20, 50, 80, 90], added: 50 });
  expect(addMarker([1, 2, 3, 4, 5, 6], 100)).toBeNull();
});
test('removeMarker keeps at least one', …);
test('frameAtX maps the strip width onto frames', …);
test('opens with the candidates marked and the first one chosen', …);          // api를 흉내 낸다
test('arrow keys move the chosen marker by one frame, shift by ten', …);
test('dragging a marker updates the preview and the result row', …);
test('with three cuts the main button is off and the rule is shown', …);       // '연속 컷은 4~6컷입니다.'
test('연속 컷으로 넣기 extracts the marked frames and reports them', …);        // api.extractCuts(…, [frames]) → onSequence
test('a failed sheet shows the server sentence and only 닫기', …);
test('Esc closes, but not while cuts are being extracted', …);
test('a video tile shows a poster and opens the strip on click and on Enter', …);   // assetpane.test.tsx
```

- [ ] **Step 2: 실패 확인 → Step 3: 구현.** frontend-design 스킬과 "필름 띠 디자인"을 따른다.
- [ ] **Step 4: 통과 확인(전체 스위트, 타입 검사).**
- [ ] **Step 5: 눈으로 확인.** `npx tsx scripts/demo-club.ts`로 만든 폴더로 실제 도구를 띄우고(임시 `CLUB_POST_MAKER_HOME`, `CLUB_POST_MAKER_NO_OPEN=1`) 1440×900에서 영상 열기 → 표시 끌기 → 키로 한 프레임 옮기기 → 넣기를 해 보며 캡처한다. 캡처를 열어 디자인 방향과 비교하고 고친다. 띄운 프로세스와 임시 폴더를 정리한다.
- [ ] **Step 6: 커밋.** `git commit -m "feat: film strip for picking cuts"`

---

### Task 8: 이야기와 잇기, 전체 흐름 검사, 안내 문서

**Files:**
- Modify: `src/web/App.tsx`, `src/web/StoryPane.tsx`, `src/web/Inspector.tsx`, `src/web/AssetPane.tsx`, `src/web/app.css`, `README.md`
- Test: `tests/web/editor.test.tsx`, `tests/web/inspector.test.tsx`, `tests/e2e/smoke.test.ts`

**Interfaces:**
- Consumes: Task 5, 6, 7

동작:

- 영상 조각을 이야기의 "여기에 넣기" 자리로 끌어다 놓으면 필름 띠가 열리고, 넣으면 그 자리에 들어간다. 눌러서 열었으면 맨 끝(로고 앞)이다.
- `이 컷만 사진으로 넣기`: 고른 표시의 컷 하나를 뽑아 같은 자리에 사진 묶음(사진 1장)으로 넣는다(`insertPhotos`, 비율은 컷의 가로/세로, `takenAt`은 null). 넣은 뒤에는 보통 사진처럼 제목·자유 글자·보이는 부분 조정이 된다.
- 연속 컷을 넣은 뒤 새 블록이 골라지고 설정 칸의 제목 칸에 초점이 간다. 제목 칸의 안내 글은 `이름 : 한 줄 평`.
- 연속 컷 블록의 설정 칸: 제목, 회원(사진 묶음과 같은 `withMember` 규칙), 색, 크기, `컷 다시 고르기`, `지우기`. `컷 다시 고르기`는 그 블록의 영상과 컷(`round(t × 30)`)으로 필름 띠를 열고(`submitLabel`은 `컷 바꾸기`), 끝나면 `setSequenceCuts`를 보낸다. 영상이 자료 목록에 없으면 버튼을 끄고 `이 컷을 뽑은 영상을 찾을 수 없습니다.`를 보여 준다.
- 연속 컷에 쓴 영상은 왼쪽 자료 칸에서 `사용됨` 표시가 붙는다.
- 연속 컷 블록도 야드 눈금자의 손잡이로 옮기고 Delete로 지우고 되돌리기가 된다(기존 동작이 그대로 적용되는지 테스트로 확인).
- README: 영상 기능 사용법 세 문장, ffmpeg을 설치할 때 함께 받는다는 것과 받지 못했을 때 하는 일(`CLUB_POST_MAKER_FFMPEG`), 영상 캐시 위치와 30일 뒤 자동으로 지워진다는 것, 뽑은 컷이 놓이는 곳, "아직 없는 것"에서 영상 연속 컷을 뺀다. ffmpeg의 사용 조건(GPL)과 이 도구가 그것을 다시 배포하지 않는다는 한 줄.

- [ ] **Step 1: 실패하는 테스트 쓰기.**

```ts
test('dropping a video on a slot opens the strip and inserts there', …);
test('이 컷만 사진으로 넣기 inserts a one-photo bundle at the same place', …);
test('after inserting a sequence the title field has focus', …);
test('컷 다시 고르기 opens the strip with the block\'s frames and sends setSequenceCuts', …);
test('컷 다시 고르기 is off when the video is gone', …);
test('a video used by a sequence block is marked 사용됨', …);
test('a sequence block can be moved, deleted and brought back with undo', …);
```

전체 흐름(`tests/e2e/smoke.test.ts`에 테스트 하나 추가): 한글·공백 경로의 동호회 폴더에 사진 2장과 HEVC 세로 영상(180×320, 90프레임, `mark: true`) 1개 → 실제 서버와 실제 브라우저 → 영상 조각 누르기 → 필름 띠가 열리고 표시 5개 → 세 번째 표시를 → 키로 두 프레임 옮기기 → `연속 컷으로 넣기` → 이야기에 연속 컷 블록(컷 5개) → 제목 쓰기 → PNG로 저장 → 저장된 이미지의 높이가 화면의 전체 길이와 같고, 저장된 이미지에서 블록의 다섯 칸을 잘라 `frameIndexOf`로 읽은 번호가 화면에서 고른 프레임들과 같다 → 활동 폴더의 원본(영상 포함)이 이름과 내용 해시 그대로이고 새로 생긴 것은 `등록` 아래뿐이다.

- [ ] **Step 2: 실패 확인 → Step 3: 구현 → Step 4: 통과 확인(전체 스위트, 타입 검사).**
- [ ] **Step 5: 눈으로 확인.** Task 7과 같은 방법으로 실제 도구를 띄워 영상 2개로 연속 컷 블록 2개와 한 컷 사진 1개를 넣고, 제목을 쓰고, 컷을 다시 고르고, 긴 이미지로 저장한다. 이야기 칸 캡처와 저장된 이미지를 열어 같은지 비교한다. 프로세스와 임시 폴더를 정리한다.
- [ ] **Step 6: 커밋.** `git commit -m "feat: sequence cuts in the story, e2e, readme"`

---

## 실제 자료로 확인 (사용자가 직접)

구현하는 쪽은 실제 폴더를 건드리지 않는다. 다 끝난 뒤 사용자가 실제 활동 폴더로 아래를 본다.

- 휴대폰 원본 영상(수십 MB, HEVC)을 처음 여는 데 걸리는 시간.
- 후보 5컷이 "틀린 컷 하나를 고치는 데 끌기 한 번" 기준에 드는지. 안 들면 그 영상에서 어디가 틀렸는지를 알려 주면 계산식(Task 2)을 고친다.
- 영상 40여 개가 있는 폴더에서 왼쪽 자료 칸의 대표 그림이 뜨는 속도.
