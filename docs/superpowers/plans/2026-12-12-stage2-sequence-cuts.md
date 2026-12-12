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
- 화면을 만드는 Task 7, 8, 11은 시작할 때 frontend-design 스킬을 불러 읽고, `docs/superpowers/specs/2026-12-12-editor-ui-redesign-design.md`(스튜디오 디자인: 4절 편집 화면, 6절 움직임과 문구, 7절·7.1절 필름 띠와 움짤)를 따른다. 1단계 계획의 "화면 디자인 방향"은 그 문서가 대신했다. 시험용 동호회 폴더로 화면을 띄워 캡처를 보고 스스로 고친 뒤 끝낸다.
- 움짤(Animated GIF)은 `docs/superpowers/specs/2026-12-12-animated-gif-design.md`를 따른다(Task 9, 10, 11). 움짤이 쓰는 곳은 `<활동 폴더>\등록\_도구\움짤\**`과, 내보낼 때의 `<활동 폴더>\등록\`(도구가 만든 파일만)이다. 움짤 블록은 혼자 한 행을 차지하고, 내보낼 때 그 자리에서 이미지가 위·아래로 나뉜다.
- 실행 순서: Task 1~6(끝남) → 9 → 10 → 7 → 8 → 11.

## 필름 띠 디자인

2026-12-12에 편집 화면이 "스튜디오" 디자인으로 바뀌었다. 필름 띠 화면의 모양은 `docs/superpowers/specs/2026-12-12-editor-ui-redesign-design.md`의 7절(1~8번)과 7.1절(8번)이 정하고, 이 절에 있던 옛 그림과 규칙은 쓰지 않는다. 문구, 키보드 동작, 단추 이름은 Task 7·8·11에 적힌 그대로다.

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
src/web/filmstripRules.ts    순수 함수: 표시 옮기기 규칙(새 파일)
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

### Task 7: 필름 띠 화면 (연속 컷 고르기, 움짤 구간 고르기)

> 2026-12-12에 다시 썼다. 편집 화면이 "스튜디오" 디자인으로 바뀌어 `main`에서 이 브랜치로 합쳐졌고, 움짤 기능이 더해졌다. 실행 순서는 Task 9 → 10 → 7 → 8 → 11이다.

**Files:**
- Create: `src/web/FilmStrip.tsx`, `src/web/filmstripRules.ts`
- Modify: `src/web/AssetPane.tsx`, `src/web/App.tsx`, `src/web/app.css`, `scripts/demo-club.ts`
- Test: `tests/web/filmstrip.test.tsx`, `tests/web/assetpane.test.tsx`

**Interfaces:**
- Consumes: Task 5, 6, 9, 10 (`api.videoSheet`, `api.videoFrameUrl`, `api.videoPosterUrl`, `api.extractCuts`, `api.makeGif`, `estimateGifBytes`, `GIF_MIN_SECONDS`, `GIF_MAX_SECONDS`)
- Produces:

```ts
// filmstripRules.ts (순수 함수)
export function moveMarker(markers: number[], index: number, to: number, frameCount: number): number[];
// index번째 표시를 to로 옮긴다. 이웃 표시를 넘지 못한다(이웃 ± 1 프레임에서 멈춘다). 0…frameCount−1.
export function addMarker(markers: number[], frameCount: number): { markers: number[]; added: number } | null;   // 가장 넓은 빈 구간의 가운데. 6개면 null
export function removeMarker(markers: number[], index: number): number[] | null;                                // 1개면 null
export function frameAtX(x: number, stripWidth: number, frameCount: number): number;
export type Range = { from: number; to: number };                                                               // 프레임 번호, 둘 다 포함
export function initialRange(candidates: number[], frameCount: number, fps: number): Range;
// 첫 후보 − 0.3초 … 마지막 후보 + 0.3초를 0…frameCount−1과 0.5~10초 안으로 맞춘 것
export function moveRange(range: Range, handle: 'from' | 'to' | 'both', to: number, frameCount: number, fps: number): Range;
// 한쪽 손잡이를 옮기면 길이가 0.5초보다 짧아지거나 10초보다 길어지지 않는 곳에서 멈춘다. 'both'는 길이를 지키며 통째로 옮긴다.
// FilmStrip.tsx
export function FilmStrip(props: {
  activity: string; video: AssetInfo;
  mode?: 'cuts' | 'gif';                          // 처음 보일 쪽. 기본 'cuts'
  initialFrames?: number[];                       // 있으면 후보 대신 이것으로 시작(컷 바꾸기)
  initialRange?: { from: number; to: number; speed: 1 | 0.5 };   // 있으면 이것으로 시작(구간 바꾸기)
  lockMode?: boolean;                             // true면 연속 컷/움짤 단추 묶음을 그리지 않는다(바꾸기로 열었을 때)
  submitLabel?: string;                           // 기본 '연속 컷으로 넣기' / '움짤로 넣기'
  onSequence(cuts: CutFile[]): void;              // 4~6컷
  onSinglePhoto?(cut: CutFile): void;             // '이 컷만 사진으로 넣기'. 없으면 버튼을 그리지 않는다
  onGif(gif: GifFile): void;
  onClose(): void;
}): React.JSX.Element;
```

화면은 `docs/superpowers/specs/2026-12-12-editor-ui-redesign-design.md`의 4.1(면과 색), 4.2(글꼴과 아이콘), 6(움직임과 문구), **7(1~8번)**, **7.1의 8번**을 따른다. 이 계획의 옛 "필름 띠 디자인" 절은 그 문서가 대신한다. 요점:

- 창 전체를 덮는 어두운 화면(`<dialog>`, `--chrome`). 색은 `tokens.css`의 변수만 쓴다.
- 위쪽 가운데에 창 높이의 절반쯤 되는 큰 미리 보기, 그 아래 "넣을 모습", 그 아래 필름 띠, 필름 띠 바로 아래 초 눈금자와 움직임 선(`--go`).
- 컷 표시는 필름 띠의 그 프레임에 얹은 틀과 번호다. 틀을 끌어 옮기고, 고른 틀은 더 굵다.
- 위쪽에 `연속 컷` / `움짤` 단추 묶음. 움짤 쪽에서는 필름 띠 위에 시작·끝 두 손잡이가 달린 구간 틀을 끌어 정하고, 큰 미리 보기가 그 구간을 되풀이해 보여 준다(고른 속도로). 옆에 구간 길이(`2.4초`)와 예상 파일 크기(`약 3MB`), 속도 고르기(`보통 속도` / `느리게`).

동작:

- 왼쪽 자료 칸의 영상 칸은 UI 설계 4.4의 모양(대표 그림 `videoPosterUrl`, 왼쪽 위 영상 아이콘, 오른쪽 아래 길이)이고, 누르면(Enter·Space 포함) 필름 띠가 열린다. "영상 컷은 다음 단계에서 넣을 수 있습니다" 알림은 없앤다. 길이는 영상 정보(`videoSheet`)를 이미 받은 영상만 적는다(자료 칸을 그리려고 영상을 펼치지 않는다).
- 열리면 `videoSheet`를 부르고 그동안 `영상을 펼치는 중입니다`를 보여 준다. 실패하면 서버의 문장을 보여 주고 `닫기`만 남긴다.
- 연속 컷: 표시는 `sheet.candidates`(또는 `initialFrames`)로 시작한다. 표시를 끌면 `moveMarker` 규칙으로 움직이고 큰 미리 보기와 "넣을 모습"이 바로 따라온다. ← →는 한 프레임, Shift와 함께는 10프레임. Tab으로 표시 사이를 옮긴다. 표시마다 `aria-label="컷 3, 7.9초"`. `컷 더하기`, `이 컷 빼기`. 컷이 4개보다 적으면 주요 단추를 끄고 `연속 컷은 4~6컷입니다.`를 보여 준다.
- 움짤: 구간은 `initialRange(...)`(또는 `props.initialRange`)로 시작한다. 손잡이마다 `aria-label="시작, 3.2초"` / `"끝, 5.6초"`, ← →로 한 프레임, Shift와 함께 10프레임. 구간 틀의 가운데를 끌면 통째로 옮긴다. 되풀이 미리 보기는 `prefers-reduced-motion`이면 멈춰 있고 `재생` 단추로만 돈다.
- 필름 띠 위에 마우스를 올리면 큰 미리 보기가 그 프레임을 보여 주고, 벗어나면 원래대로 돌아온다. 고른 표시(또는 손잡이) 앞뒤 3프레임은 미리 불러 둔다.
- `연속 컷으로 넣기` → `컷을 뽑는 중입니다` → `api.extractCuts` → `onSequence`. `움짤로 넣기` → `움짤을 만드는 중입니다` → `api.makeGif` → `onGif`. 실패하면 문장을 보여 주고 화면은 그대로 둔다. 만드는 동안에는 닫기와 Esc를 막는다.
- 이 작업에서 `App`은 `onSequence`로 `insertSequence`를, `onGif`로 `insertGif`를 이야기 맨 끝(로고 앞)에 보내고, 띠를 닫고, 새 블록을 고른다. 자리 지정, 한 컷 사진, 바꾸기는 Task 8·11이다.
- `scripts/demo-club.ts`가 시험용 영상 2개(세로 1개는 회전 정보 포함, 한 번 크게 움직이는 것 1개와 두 번 움직이는 것 1개)를 만들게 한다.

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
test('moveRange keeps the range between half a second and ten seconds', () => {
  expect(moveRange({ from: 30, to: 90 }, 'from', 85, 600, 30)).toEqual({ from: 76, to: 90 });     // 15프레임에서 멈춘다
  expect(moveRange({ from: 30, to: 90 }, 'to', 500, 600, 30)).toEqual({ from: 30, to: 329 });      // 300프레임에서 멈춘다
  expect(moveRange({ from: 30, to: 90 }, 'both', 560, 600, 30)).toEqual({ from: 539, to: 599 });   // 끝에서 멈추고 길이는 그대로
  expect(moveRange({ from: 30, to: 90 }, 'from', -9, 600, 30)).toEqual({ from: 0, to: 90 });
});
test('initialRange wraps the candidates and respects the limits', …);
test('opens with the candidates marked and the first one chosen', …);          // api를 흉내 낸다
test('arrow keys move the chosen marker by one frame, shift by ten', …);
test('dragging a marker updates the preview and the result row', …);
test('with three cuts the main button is off and the rule is shown', …);       // '연속 컷은 4~6컷입니다.'
test('연속 컷으로 넣기 extracts the marked frames and reports them', …);        // api.extractCuts(…, [frames]) → onSequence
test('switching to 움짤 shows the range with its length and estimated size', …);
test('arrow keys on a handle move it by one frame and stop at the limits', …);
test('움짤로 넣기 makes the gif for the chosen range and speed and reports it', …);   // api.makeGif(…, { from, to, speed }) → onGif
test('lockMode hides the 연속 컷 / 움짤 switch', …);
test('a failed sheet shows the server sentence and only 닫기', …);
test('Esc closes, but not while cuts or a gif are being made', …);
test('a video tile shows a poster and opens the strip on click and on Enter', …);   // assetpane.test.tsx
```

- [ ] **Step 2: 실패 확인 → Step 3: 구현.** frontend-design 스킬과 UI 설계 문서를 따른다.
- [ ] **Step 4: 통과 확인(전체 스위트, 타입 검사).**
- [ ] **Step 5: 눈으로 확인.** `npx tsx scripts/demo-club.ts`로 만든 폴더로 실제 도구를 띄우고(임시 `CLUB_POST_MAKER_HOME`, `CLUB_POST_MAKER_NO_OPEN=1`) 1440×900에서 영상 열기 → 표시 끌기 → 키로 한 프레임 옮기기 → 움짤로 바꿔 구간 끌기 → 넣기를 해 보며 캡처한다. 캡처를 열어 UI 설계 문서와 비교하고 고친다. 띄운 프로세스와 임시 폴더를 정리한다.
- [ ] **Step 6: 커밋.** `git commit -m "feat: film strip for picking cuts and gif ranges"`

---

### Task 8: 연속 컷을 이야기와 잇기, 전체 흐름 검사

**Files:**
- Modify: `src/web/App.tsx`, `src/web/StoryPane.tsx`, `src/web/Toolbar.tsx`, `src/web/TitlePanel.tsx`, `src/web/AssetPane.tsx`, `src/web/app.css`
- Test: `tests/web/editor.test.tsx`, `tests/web/toolbar.test.tsx`, `tests/e2e/smoke.test.ts`

**Interfaces:**
- Consumes: Task 5, 6, 7

동작(화면 규칙은 UI 설계 문서 4.6, 4.7, 7의 5~7번):

- 영상 칸을 이야기의 끼워 넣는 자리로 끌어다 놓으면 필름 띠가 열리고, 넣으면 그 자리에 들어간다. 눌러서 열었으면 맨 끝(로고 앞)이다.
- `이 컷만 사진으로 넣기`: 고른 표시의 컷 하나를 뽑아 같은 자리에 사진 묶음(사진 1장)으로 넣는다(`insertPhotos`, 비율은 컷의 가로/세로, `takenAt`은 null). 넣은 뒤에는 보통 사진처럼 제목·자유 글자·보이는 부분 조정이 된다.
- 연속 컷을 넣은 뒤 새 블록이 골라지고 그 도구 띠의 `제목` 판이 열린다. 제목 칸의 안내 글은 `이름 : 한 줄 평`.
- 연속 컷 블록의 도구 띠: `컷 바꾸기` │ `제목` │ `회원` │ 지우기. `컷 바꾸기`는 그 블록의 영상과 컷(`round(t × 30)`)으로 필름 띠를 열고(`lockMode`, `submitLabel`은 `컷 바꾸기`), 끝나면 `setSequenceCuts`를 보낸다. 영상이 자료 목록에 없으면 단추를 끄고 `이 컷을 뽑은 영상을 찾을 수 없습니다.`를 보여 준다.
- 글 블록의 `사진 위에 얹기`는 바로 위가 연속 컷 블록일 때도 나온다(`textToTitle`이 이미 받는다).
- 연속 컷이나 움짤에 쓴 영상은 왼쪽 자료 칸에서 `사용됨` 표시가 붙는다.
- 연속 컷 블록도 블록 손잡이로 옮기고 Delete로 지우고 되돌리기가 된다(테스트로 확인).

- [ ] **Step 1: 실패하는 테스트 쓰기.**

```ts
test('dropping a video on a slot opens the strip and inserts there', …);
test('이 컷만 사진으로 넣기 inserts a one-photo bundle at the same place', …);
test('after inserting a sequence the block is selected and its 제목 panel is open', …);
test('컷 바꾸기 opens the strip with the block\'s frames and sends setSequenceCuts', …);
test('컷 바꾸기 is off when the video is gone', …);
test('사진 위에 얹기 is offered for text right below a sequence block', …);
test('a video used by a sequence block is marked 사용됨', …);
test('a sequence block can be moved, deleted and brought back with undo', …);
```

전체 흐름(`tests/e2e/smoke.test.ts`에 테스트 하나 추가): 한글·공백 경로의 동호회 폴더에 사진 2장과 HEVC 세로 영상(180×320, 90프레임, `mark: true`) 1개 → 실제 서버와 실제 브라우저 → 영상 칸 누르기 → 필름 띠가 열리고 표시 5개 → 세 번째 표시를 → 키로 두 프레임 옮기기 → `연속 컷으로 넣기` → 이야기에 연속 컷 블록(컷 5개) → 제목 쓰기 → PNG로 저장 → 저장된 이미지의 높이가 화면의 전체 길이와 같고, 저장된 이미지에서 블록의 다섯 칸을 잘라 `frameIndexOf`로 읽은 번호가 화면에서 고른 프레임들과 같다 → 활동 폴더의 원본(영상 포함)이 이름과 내용 해시 그대로이고 새로 생긴 것은 `등록` 아래뿐이다.

- [ ] **Step 2: 실패 확인 → Step 3: 구현 → Step 4: 통과 확인(전체 스위트, 타입 검사).**
- [ ] **Step 5: 눈으로 확인.** Task 7과 같은 방법으로 실제 도구를 띄워 영상 2개로 연속 컷 블록 2개와 한 컷 사진 1개를 넣고, 제목을 쓰고, 컷을 바꾸고, 긴 이미지로 저장한다. 이야기 칸 캡처와 저장된 이미지를 열어 같은지 비교한다. 프로세스와 임시 폴더를 정리한다.
- [ ] **Step 6: 커밋.** `git commit -m "feat: sequence cuts in the story, e2e"`

---

### Task 9: 움짤 만들기 (영상 구간 → GIF 파일)

**Spec:** `docs/superpowers/specs/2026-12-12-animated-gif-design.md` 4.2, 5

**Files:**
- Create: `src/core/gif.ts`
- Modify: `src/core/paths.ts`(`gifsDir`), `src/core/video.ts`(프레임 사슬과 영상 식별 해시를 `gif.ts`가 함께 쓰도록 내보내기만)
- Test: `tests/core/gif.test.ts`

**Interfaces:**
- Consumes: Task 1(`runFfmpeg`, `VideoError`), Task 3(`openVideo`, 프레임 사슬), Task 4(컷 이름의 해시 규칙 — `video.root`, `video.path`, 크기, 수정 시각)
- Produces:

```ts
// paths.ts
export function gifsDir(activityDir: string): string;      // <활동 폴더>\등록\_도구\움짤
// gif.ts
export const GIF_FPS = 15;
export const GIF_MIN_SECONDS = 0.5;
export const GIF_MAX_SECONDS = 10;
export const GIF_PORTRAIT_WIDTH = 360;                      // 보는 방향으로 세로가 더 긴 영상
export const GIF_LANDSCAPE_WIDTH = 640;
export type GifSpeed = 1 | 0.5;
export type GifFile = { src: AssetRef; from: number; to: number; speed: GifSpeed; width: number; height: number; bytes: number };
export function gifSize(videoWidth: number, videoHeight: number): { width: number; height: number };
// 폭은 위 상수(원본이 더 좁으면 원본 폭), 높이는 비율대로 반올림
export function estimateGifBytes(width: number, height: number, frames: number): number;   // 화면의 "약 3MB"용 어림값
export async function makeGif(roots: Roots, video: AssetRef, from: number, to: number, speed: GifSpeed): Promise<GifFile>;
```

규칙:

- `from`, `to`는 30fps 미리보기의 프레임 번호이고 둘 다 포함한다. 프레임 고르기는 미리보기·컷과 같은 사슬(같은 입력 옵션, `fps=30`이 필터의 맨 앞, 그 뒤 프레임 번호로 고르기)이다. `-ss`로 건너뛰지 않는다.
- GIF는 초당 15장으로 재생된다. 속도 1은 구간의 프레임을 하나 걸러 하나씩(`from`, `from+2`, …) 담고, 속도 0.5는 구간의 모든 프레임을 담는다(같은 장면이 두 배 시간 동안 보인다). 끝없이 되풀이한다.
- 색상표는 그 구간 전체에서 한 번 뽑는다(`palettegen` → `paletteuse`). ffmpeg 실행 횟수는 한 번이다.
- 보는 방향 그대로 바로 선다(회전 정보가 붙은 세로 영상이 눕지 않는다).
- 검사는 아무것도 쓰기 전에 한다. 정수가 아니거나, `0 ≤ from < to < frameCount`를 벗어나면 `extractCuts`가 영상에 없는 프레임에 쓰는 것과 같은 문장. 구간 길이 `(to − from + 1) / 30`가 0.5초보다 짧거나 10초보다 길면 `움짤은 0.5초에서 10초 사이로 고르세요.`. 속도가 1, 0.5가 아니면 거절.
- 파일 이름: `<영상 이름(확장자 뺀 것)>-<컷과 같은 해시 6자>-f<from 5자리>-<to 5자리>-<x1|x05>.gif`. 같은 영상·구간·속도의 파일이 이미 있고 읽을 수 있는 움직이는 GIF면 다시 만들지 않는다. 0바이트이거나 읽을 수 없으면 없는 것으로 보고 다시 만든다.
- 쓰기는 `gifsDir` 안의 임시 이름으로 만든 뒤 이름을 바꾼다. 멈추거나 실패한 실행은 최종 이름의 파일을 남기지 않고 임시 파일도 지운다. 쓰는 곳은 `gifsDir`뿐이고 모든 쓰기는 `assertWritable`을 거친다. 원본 영상은 바뀌지 않는다.
- 영어 라이브러리 오류가 밖으로 나가지 않는다(`VideoError`와 한글 문장).
- `estimateGifBytes`는 이 작업에서 만든 시험 영상들의 실제 크기를 재어 정한 상수 하나로 계산한다(프레임 수 × 폭 × 높이 × 상수). 보고서에 잰 값과 상수를 적는다.

- [ ] **Step 1: 실패하는 테스트 쓰기.** 시험 영상은 `tests/helpers/video.ts`의 `makeVideo`로 임시 폴더(한글·공백 이름)에 만든다. GIF의 장면은 sharp로 한 장씩 꺼내(`animated`/`pages`) `frameIndexOf`로 읽는다.

```ts
test('speed 1 keeps every other frame of the range, starting at from', …);        // mark: true, from 20, to 49 → 장면 15개, 번호 20, 22, …, 48
test('speed 0.5 keeps every frame of the range', …);                              // from 20, to 49 → 장면 30개, 번호 20…49
test('the gif plays at 15 frames a second and loops forever', …);                 // 장면 간격(delay)과 loop 값
test('a portrait phone video gives an upright gif 360 wide', …);                  // 저장 320×180 + rotate 90 은 원본이 좁으므로 180×320 그대로; 1080×1920 은 360×640
test('a landscape video gives a gif 640 wide', …);                                // 1280×720 → 640×360
test('the file lands in 등록\\_도구\\움짤 with the range and speed in its name', …);
test('the same range and speed is reused, not remade', …);                        // ffmpeg 실행 수, mtime, 바이트
test('a zero-byte or garbage file under the final name is replaced', …);
test('refuses a range outside the video, a reversed range and non-integers', …);
test('refuses a range shorter than half a second or longer than ten seconds', …); // 14프레임, 301프레임
test('a replaced video does not reuse the old gif', …);                           // 이름의 해시
test('writes only under 움짤 and leaves the video untouched', …);                  // 폴더 전체 비교, 영상의 sha1
test('a stopped run leaves no gif and no temp file, and a retry works', …);
test('works on a path with Korean and spaces', …);
test('estimateGifBytes is within a factor of three of the real size', …);         // 시험 영상 두 가지
```

- [ ] **Step 2: 실패 확인 → Step 3: 구현.** 쓰는 ffmpeg 옵션과 필터(`select`, `setpts`, `fps`, `scale`, `split`, `palettegen`, `paletteuse`, GIF 먹서의 `-loop`)는 받아 온 실행 파일의 도움말로 확인한다.
- [ ] **Step 4: 통과 확인(전체 스위트, 타입 검사, 남은 ffmpeg 프로세스 없음).**
- [ ] **Step 5: 재기.** 1080×1920 300프레임 시험 영상에서 3초(90프레임) 구간을 속도 1과 0.5로 만드는 데 걸리는 시간과 파일 크기를 보고서에 적는다.
- [ ] **Step 6: 커밋.** `git commit -m "feat: animated gif from a video range"`

---

### Task 10: 움짤 블록, 내보내기 나눔, 서버 길

**Spec:** `docs/superpowers/specs/2026-12-12-animated-gif-design.md` 4.1, 4.4, 5

**Files:**
- Modify: `src/core/types.ts`, `src/core/commands.ts`, `src/core/store.ts`, `src/core/export.ts`, `src/render/StoryView.tsx`, `src/render/story.css`, `src/server/app.ts`, `src/web/api.ts`
- Modify(깨지지 않을 만큼만): `src/web/StoryPane.tsx`, `src/web/Toolbar.tsx`, `src/web/ExportDialog.tsx`
- Test: `tests/core/commands.test.ts`, `tests/core/store.test.ts`, `tests/core/export.test.ts`, `tests/render/storyview.test.tsx`, `tests/server/video.test.ts`, `tests/server/export.test.ts`(있는 파일 이름을 따른다), `tests/web/api.test.ts`, `tests/web/editor.test.tsx`

**Interfaces:**
- Consumes: Task 9(`makeGif`, `GifFile`, `gifsDir`), Task 5(블록을 더하는 방식), Task 6(영상 길의 보호·오류 규칙)
- Produces:

```ts
// types.ts
export type GifBlock = {
  id: string; type: 'gif';
  video: AssetRef; from: number; to: number; speed: 1 | 0.5;
  src: AssetRef; width: number; height: number; bytes: number;
};
export type Block = TextBlock | PhotosBlock | SequenceBlock | GifBlock | LogoBlock;
// commands.ts
type GifInput = Omit<GifBlock, 'id' | 'type'>;
| { type: 'insertGif'; at: number; gif: GifInput }
| { type: 'setGifRange'; blockId: string; gif: GifInput }      // 구간·속도를 바꿔 다시 만든 결과로 교체. video는 그대로여야 한다
// export.ts
export type ExportFile = …;   // 지금 모양 그대로. GIF 파일도 같은 모양으로 담는다
// api.ts
export function makeGif(activity: string, ref: AssetRef, range: { from: number; to: number; speed: 1 | 0.5 }): Promise<GifFile>;
export function gifUrl(activity: string, src: AssetRef): string;
```

문서와 명령:

- 문서 버전은 1 그대로다. `store.ts`의 아는 블록 종류에 `'gif'`를 더한다(Task 5의 "모르는 블록 종류" 테스트는 다른 이름으로 바꾼다).
- `insertGif`의 자리는 다른 넣기 명령과 같은 규칙으로 맞춘다(로고는 늘 맨 끝). `removeBlock`, `moveBlock`은 그대로 된다.
- 움짤 블록에는 제목·꾸밈 글자·사진이 없다. 사진·연속 컷용 명령(`addPhotosToBlock`, `removePhoto`, `setLayout`, `setFocus`, 글자 명령, `setTitle`, `setSequenceCuts`)은 움짤 블록을 거절하고, `textToTitle`은 바로 위가 움짤 블록이면 거절한다.
- `GifInput`의 검사: `from < to`인 0 이상의 정수, 속도는 1이나 0.5, 폭·높이·바이트는 양의 정수, `src`는 `등록/_도구/움짤/` 아래의 `.gif`. 어긋나면 `CommandError`.

그리기:

- `StoryView`는 움짤 블록을 글 폭 가운데에 제 폭(글 폭보다 넓으면 글 폭)으로 `<img>` 하나로 그린다. 주소는 지금 사진과 같은 방식으로 호출하는 쪽이 준다(편집 화면은 `gifUrl`). 파일이 없을 때는 빠진 사진과 같은 자리 표시.
- 편집 화면의 "종이가 갈라지는" 모습은 Task 11이다. 이 작업에서는 움짤 블록이 든 이야기가 깨지지 않고, 블록을 고르고 옮기고 지울 수 있으면 된다(도구 띠에는 지우기만).

내보내기:

- 움짤 블록은 반드시 끊는 자리다. 블록들을 위에서부터 묶어 `이미지, GIF, 이미지, …` 순서의 파일로 만든다. 움짤 블록 자체는 찍지 않는다.
- 움짤이 없으면 결과가 지금과 바이트까지 같다(파일 수, 이름, 내용).
- 움짤이 있으면 파일 이름에 올릴 순서대로 번호를 붙인다: `<이름>-1.png`, `<이름>-2.gif`, `<이름>-3.png`. 높이 제한으로 나누는 것은 이미지 묶음 안에서 지금처럼 적용하고, 번호는 전체를 통틀어 매긴다.
- 움짤이 맨 위·맨 아래에 있거나 두 개가 붙어 있어도 빈 이미지를 만들지 않는다.
- 끝에 로고 블록이 없으면 자동으로 붙이는 규칙은 그대로이고 로고는 마지막 이미지에 들어간다. 맨 끝 블록이 움짤이면 로고만 든 이미지가 하나 더 생긴다.
- 내보내는 GIF는 `_도구\움짤\`의 파일과 바이트가 같다(다시 만들지 않는다).
- GIF 파일이 없으면 `missing`에 넣고, 그 파일은 건너뛰되 끊는 자리는 그대로 두며, 번호는 실제로 쓰는 파일만 이어서 매긴다.
- `등록\`에 쓴 GIF도 지금의 이미지와 같은 방식으로 "도구가 만든 파일"로 기록한다(다음 저장 때 덮어쓸 수 있는 것은 그 기록에 있는 파일뿐).
- 저장 대화 상자는 받은 파일을 순서대로 모두 나열한다(모양 다듬기는 Task 11).

서버 길(모두 기존 요청 보호를 거친다. 오류 규칙은 Task 6과 같다):

- `POST /api/activities/:a/video/gif?path=<영상>` 본문 `{ from, to, speed }` → `GifFile`. 본문은 zod로 검사한다. 영상 경로는 Task 6과 같은 "자료 목록의 영상만" 규칙.
- `GET /api/activities/:a/gif?path=<등록/_도구/움짤/….gif>` → GIF 바이트 그대로(`image/gif`). `gifsDir` 바로 아래의 `.gif`만 준다(`..`, 절대 경로, UNC, 다른 폴더, 다른 확장자는 404). 성공한 응답에만 캐시 표시(ETag)를 붙인다.

- [ ] **Step 1: 실패하는 테스트 쓰기.**

```ts
// commands
test('insertGif puts a gif block at the place and keeps the logo last', …);
test('setGifRange replaces range, speed and file but keeps id and video', …);
test('photo, sequence, label and title commands refuse a gif block', …);          // 명령마다
test('textToTitle refuses when the block above is a gif', …);
test('insertGif refuses a src outside 등록/_도구/움짤 and a bad range or speed', …);
// store
test('a story with a gif block survives save, undo, redo and reload', …);
test('a document saved before gif blocks loads unchanged', …);
// render
test('a gif block is one centred image at its own width', …);
test('a gif wider than the story is shown at the story width', …);
// export
test('without gif blocks the export is byte-identical to before', …);             // 파일 수, 이름, sha1
test('a gif in the middle gives image, gif, image with numbered names', …);       // -1.png, -2.gif, -3.png; GIF 바이트가 원본과 같다
test('the images above and below contain exactly their own blocks', …);           // 높이와 픽셀
test('a gif at the top, at the bottom, and two gifs in a row make no empty image', …);
test('the auto logo goes into the last image; after a trailing gif it is an image of its own', …);
test('a height limit splits inside a run and numbering continues across files', …);
test('a missing gif file is reported in missing and the rest is still written', …);
test('exported gif names are recorded as made by the tool', …);
// server
test('POST video/gif makes the gif and returns its size', …);                     // 한글·공백 경로
test('POST video/gif answers a bad body or range with 400 and a Korean sentence', …);
test('GET gif serves the bytes as image/gif', …);
test('GET gif refuses ../, absolute, UNC, another folder and another extension', …);
test('both gif routes are refused for a foreign Origin, a wrong Host and cross-site', …);
test('error responses of the gif routes carry no etag and no cache-control', …);
// web
test('a story with a gif block opens, and the block can be selected, moved and deleted', …);
```

- [ ] **Step 2: 실패 확인 → Step 3: 구현 → Step 4: 통과 확인(전체 스위트, 타입 검사, 남은 ffmpeg 프로세스 없음).**
- [ ] **Step 5: 커밋.** `git commit -m "feat: gif block, split export, gif routes"`

---

### Task 11: 움짤을 이야기와 잇기 (갈라진 종이, 저장 화면), 전체 흐름 검사, 안내 문서

**Spec:** `docs/superpowers/specs/2026-12-12-editor-ui-redesign-design.md` 7.1(1~7번, 9번), `docs/superpowers/specs/2026-12-12-animated-gif-design.md` 4.3, 4.4

**Files:**
- Modify: `src/web/App.tsx`, `src/web/StoryPane.tsx`, `src/web/BlockHandles.tsx`, `src/web/Toolbar.tsx`, `src/web/Minimap.tsx`, `src/web/ExportDialog.tsx`, `src/web/app.css`, `README.md`
- Create(필요하면): `src/web/pieces.ts`(순수 함수: 블록 목록 → 파일 조각 목록)
- Test: `tests/web/pieces.test.ts`, `tests/web/editor.test.tsx`, `tests/web/toolbar.test.tsx`, `tests/web/minimap.test.tsx`, `tests/web/exportdialog.test.tsx`, `tests/e2e/smoke.test.ts`

**Interfaces:**
- Consumes: Task 7, 8, 10
- Produces:

```ts
// pieces.ts
export type Piece = { kind: 'image' | 'gif'; number: number; blockIds: string[] };
export function piecesOf(blocks: Block[]): Piece[];   // 내보내기의 나눔 규칙과 같다: 빈 이미지 조각 없음, 번호는 1부터
```

동작(UI 설계 문서 7.1 그대로):

- 움짤 블록의 위와 아래에서 흰 종이가 끊기고 28px 틈으로 작업 면이 보인다. 조각마다 종이 그림자가 따로 진다. 움짤이 없으면 지금과 똑같이 종이 한 장이다.
- 움짤 조각은 어두운 틀(`--chrome`)에 담겨 가운데에 제 폭으로 놓이고 실제로 움직인다.
- 조각마다 블록 손잡이 줄에 `1 이미지`, `2 움짤`, `3 이미지` 딱지. 움짤 딱지에는 파일 크기(`3.2MB`).
- 틈 가운데에 가위 아이콘, 점선, `여기서 파일이 나뉩니다`. 틈에 끌어다 놓은 글·사진은 가까운 조각에 붙는다.
- 움짤 블록의 도구 띠: `구간 바꾸기` │ `보통 속도 / 느리게` │ 지우기. `구간 바꾸기`는 그 블록의 영상·구간·속도로 필름 띠를 열고(`mode: 'gif'`, `lockMode`, `submitLabel`은 `구간 바꾸기`), 끝나면 `setGifRange`. 속도 단추는 같은 구간으로 `api.makeGif`를 다시 부르고 `setGifRange`를 보낸다(`움짤을 만드는 중입니다`). 영상이 자료 목록에 없으면 두 단추를 끄고 `이 움짤을 만든 영상을 찾을 수 없습니다.`.
- 영상 칸을 끼워 넣는 자리로 끌어다 놓고 필름 띠에서 `움짤`을 골라 넣으면 그 자리에 들어간다.
- 미니맵: 조각 사이에 틈, 조각마다 번호, 움짤 조각은 `--go` 색 띠, 아래 숫자는 `이미지 2장, 움짤 1개`.
- 머리줄의 저장 단추: 움짤이 있으면 `파일 3개로 저장`(수는 `piecesOf`의 길이).
- 저장 대화 상자: 미리 보기를 같은 조각 모양으로 그리고, 저장한 뒤의 목록은 번호와 종류를 붙여 순서대로(`1 …-1.png`, `2 …-2.gif`, `3 …-3.png`), 위에 `이 순서대로 올리세요`.
- 움직임(7.1의 9번): 넣으면 종이가 갈라지며 280ms 동안 벌어지고 움짤이 0.96배에서 커지며 나타난다. 지우면 다시 붙는다. `prefers-reduced-motion`에서는 바로 바뀐다.
- README: 영상 기능 사용법(연속 컷, 한 컷 사진, 움짤) 다섯 문장 안팎, 움짤을 넣으면 파일이 여러 개로 저장되고 번호 순서대로 올린다는 것, ffmpeg을 설치할 때 함께 받는다는 것과 받지 못했을 때 하는 일(`CLUB_POST_MAKER_FFMPEG`), 영상 캐시 위치와 30일 뒤 자동으로 지워진다는 것, 뽑은 컷과 움짤이 놓이는 곳, "아직 없는 것"에서 영상 연속 컷을 뺀다. ffmpeg의 사용 조건(GPL)과 이 도구가 그것을 다시 배포하지 않는다는 한 줄.

- [ ] **Step 1: 실패하는 테스트 쓰기.**

```ts
test('piecesOf: no gif is one image piece', …);
test('piecesOf: a gif in the middle gives image 1, gif 2, image 3', …);
test('piecesOf: gifs at the ends or in a row make no empty image piece', …);
test('piecesOf agrees with the export on every arrangement', …);                 // 같은 블록 목록으로 내보내기의 파일 수·종류와 비교
test('the paper is split around a gif block and each piece has its label', …);   // '1 이미지', '2 움짤 3.2MB', '3 이미지'
test('the gap says 여기서 파일이 나뉩니다 and is not inside any paper piece', …);
test('a story without gifs is still one paper with no labels', …);
test('the gif toolbar offers 구간 바꾸기, speed and delete, and no title buttons', …);
test('구간 바꾸기 opens the strip locked to 움짤 with the block\'s range and sends setGifRange', …);
test('the speed button remakes the gif for the same range and sends setGifRange', …);
test('the gif buttons are off when the video is gone', …);
test('dropping a video on a slot and choosing 움짤 inserts the gif there', …);
test('the minimap shows the pieces and counts 이미지 2장, 움짤 1개', …);
test('the save button reads 파일 3개로 저장 when there is one gif in the middle', …);
test('the save dialog lists the files in upload order under 이 순서대로 올리세요', …);
```

전체 흐름(`tests/e2e/smoke.test.ts`에 테스트 하나 추가): 한글·공백 경로의 동호회 폴더에 사진 2장과 영상(180×320, 90프레임, `mark: true`) 1개 → 실제 서버와 실제 브라우저 → 사진 묶음 넣기 → 영상 칸 누르기 → `움짤` 고르기 → 끝 손잡이를 ← 키로 세 프레임 옮기기 → `움짤로 넣기` → 사진 묶음 하나 더 넣기 → 화면에 조각 셋(`1 이미지`, `2 움짤`, `3 이미지`) → 저장 → `등록\`에 `…-1.png`, `…-2.gif`, `…-3.png` → GIF의 첫 장면과 마지막 장면을 `frameIndexOf`로 읽은 번호가 화면에서 고른 구간과 맞고, 두 PNG의 높이가 화면의 각 종이 조각 높이와 같다 → 원본(영상 포함)이 이름과 내용 해시 그대로이고 새로 생긴 것은 `등록` 아래뿐이다.

- [ ] **Step 2: 실패 확인 → Step 3: 구현.** frontend-design 스킬과 UI 설계 문서를 따른다.
- [ ] **Step 4: 통과 확인(전체 스위트, 타입 검사).**
- [ ] **Step 5: 눈으로 확인.** 실제 도구를 띄워 사진 묶음 사이에 움짤을 넣고, 구간과 속도를 바꾸고, 옮기고, 지웠다 되돌리고, 저장한다. 이야기 칸·미니맵·저장 대화 상자 캡처를 UI 설계 문서 7.1과 비교하고, 저장된 PNG들이 화면의 종이 조각과 같은지 연다. 프로세스와 임시 폴더를 정리한다.
- [ ] **Step 6: 커밋.** `git commit -m "feat: gif in the story as split paper, e2e, readme"`

---

## 실제 자료로 확인 (사용자가 직접)

구현하는 쪽은 실제 폴더를 건드리지 않는다. 다 끝난 뒤 사용자가 실제 활동 폴더로 아래를 본다.

- 휴대폰 원본 영상(수십 MB, HEVC)을 처음 여는 데 걸리는 시간.
- 후보 5컷이 "틀린 컷 하나를 고치는 데 끌기 한 번" 기준에 드는지. 안 들면 그 영상에서 어디가 틀렸는지를 알려 주면 계산식(Task 2)을 고친다.
- 영상 40여 개가 있는 폴더에서 왼쪽 자료 칸의 대표 그림이 뜨는 속도.
- 스윙 3초 움짤의 실제 파일 크기와 화질(기본 폭 360/640, 초당 15장이 맞는지), 화면의 예상 크기가 실제와 얼마나 다른지.
- 대시보드가 GIF를 받는지, 크기 제한이 있는지, 폭이 다른 이미지와 GIF를 어떻게 보여 주는지.
