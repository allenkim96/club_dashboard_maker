import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { GIF_FPS, GIF_MIN_SECONDS, estimateGifBytes, gifFrames, gifSize, type GifFile, type GifSpeed } from '../core/gifRules';
import type { AssetInfo } from '../core/library';
import type { CutFile, VideoSheet } from '../core/video';
import { api, ApiError } from './api';
import { formatBytes } from './pieces';
import {
  MAX_MARKERS, addMarker, clockLabel, frameAtX, initialRange as startRange, moveMarker, moveRange, removeMarker, secondsLabel, spreadBadges, xOfFrame,
  type Range,
} from './filmstripRules';
import { Icon } from './Icon';
import { reducedMotion } from './motion';

const MIN_CUTS = 4;
const CUT_RULE = '연속 컷은 4~6컷입니다.';
/** 영상이 너무 짧아 그 쪽을 만들 수 없을 때(서버의 규칙과 같다: 연속 컷 4프레임, 움짤 0.5초). */
const CUTS_TOO_SHORT = '이 영상은 너무 짧아 연속 컷 4컷을 고를 수 없습니다. 더 긴 영상을 고르세요.';
const GIF_TOO_SHORT = '이 영상은 0.5초보다 짧아 움짤을 만들 수 없습니다. 0.5초보다 긴 영상을 고르세요.';
const MODE_NOTE_ID = { cuts: 'film-cuts-off', gif: 'film-gif-off' } as const;
/** 필름 띠 한 칸의 높이(app.css의 .film-frames와 같다). 칸의 폭은 영상 비율을 따른다. */
const FRAME_HEIGHT = 72;
/** 띠 위 컷 번호표(끌 손잡이)의 폭. 가까운 컷의 번호표는 이만큼씩 벌려 놓고 가는 선으로 제자리를 가리킨다. */
const BADGE_SIZE = 26;
/** 번호표 아래 끝에서 띠 위 컷 표시까지 잇는 선의 높이(app.css의 .film-leaders와 같다). */
const LEADER_HEIGHT = 15;
/** 폭을 아직 잴 수 없을 때(처음 그릴 때) 늘어놓는 칸 수. */
const FALLBACK_THUMBS = 24;
/** 고른 표시(손잡이) 앞뒤로 미리 불러 둘 프레임 수. */
const PRELOAD_AROUND = 3;
/** 화살표로 손잡이를 옮긴 뒤 큰 미리 보기가 그 프레임에 머무는 시간. 그 뒤에는 되풀이 미리 보기로 돌아간다. */
const PEEK_MS = 900;

type Mode = 'cuts' | 'gif';
type Handle = 'from' | 'to' | 'both';
/** 끄는 중인 것: 컷 표시(index) 또는 구간 손잡이. startFrame은 누른 곳의 프레임, start는 그때의 값. */
type Drag = { pointerId: number; startFrame: number } & ({ kind: 'marker'; index: number; start: number } | { kind: 'range'; handle: Handle; start: Range });

const sentence = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/**
 * 처음 컷 표시. 받은 컷(컷 바꾸기)이 영상 안에 모두 있으면 그것, 하나라도 영상 끝을 넘으면(더 짧은 영상으로 바뀌었다) 후보.
 * 후보가 없으면(움직임이 없는 영상) 영상 전체에 다섯 개를 고르게 놓는다.
 */
function firstMarkers(sheet: VideoSheet, initial?: number[]): number[] {
  const fits = (f: number) => Number.isInteger(f) && f >= 0 && f < sheet.frameCount;
  const inside = (list: number[]) => [...new Set(list.filter(fits))].sort((a, b) => a - b);
  const given = inside(initial !== undefined && initial.every(fits) ? initial : sheet.candidates);
  if (given.length > 0) return given.slice(0, MAX_MARKERS);
  const n = Math.min(5, sheet.frameCount);
  return inside(Array.from({ length: n }, (_, k) => Math.floor(((k + 0.5) * sheet.frameCount) / n)));
}

/** 띠 아래 눈금: 몇 초마다 숫자를 적을지(12개를 넘지 않게). */
function rulerStep(duration: number): number {
  return [1, 2, 5, 10, 15, 30].find((s) => duration / s <= 12) ?? 60;
}

/**
 * 필름 띠 화면: 영상 하나를 창 전체에 펼쳐 연속 컷 4~6개를 고르거나(연속 컷), 0.5~10초 구간을 골라 움짤을 만든다(움짤).
 * 프레임 번호는 서버와 같다: 미리보기 프레임 n = extractCuts([n])이 저장하는 프레임 = makeGif의 from/to.
 */
export function FilmStrip(props: {
  activity: string;
  video: AssetInfo;
  /** 처음 보일 쪽. 기본 'cuts' */
  mode?: Mode;
  /** 있으면 후보 대신 이것으로 시작(컷 바꾸기) */
  initialFrames?: number[];
  /** 있으면 이것으로 시작(구간 바꾸기) */
  initialRange?: { from: number; to: number; speed: GifSpeed };
  /** true면 연속 컷/움짤 단추 묶음을 그리지 않는다(바꾸기로 열었을 때) */
  lockMode?: boolean;
  /** 기본 '연속 컷으로 넣기' / '움짤로 넣기' */
  submitLabel?: string;
  onSequence(cuts: CutFile[]): void;
  /** '이 컷만 사진으로 넣기'. 없으면 단추를 그리지 않는다 */
  onSinglePhoto?(cut: CutFile): void;
  onGif(gif: GifFile): void;
  onClose(): void;
  /** 영상 정보를 받았을 때(자료 칸이 길이를 적는 데 쓴다) */
  onSheet?(sheet: VideoSheet): void;
}): React.JSX.Element {
  const { activity, video } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const frames = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  const [sheet, setSheet] = useState<VideoSheet | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>(props.mode ?? 'cuts');
  const [markers, setMarkers] = useState<number[]>([]);
  const [chosen, setChosen] = useState(0);
  const [range, setRange] = useState<Range>({ from: 0, to: 0 });
  const [speed, setSpeed] = useState<GifSpeed>(props.initialRange?.speed ?? 1);
  const [busy, setBusy] = useState<'cuts' | 'photo' | 'gif' | null>(null);
  // 닫기 이벤트는 그리기와 상관없이 온다: 일이 도는 중인지는 ref로도 들고 있는다.
  const busyNow = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [peek, setPeek] = useState<number | null>(null);
  const [playing, setPlaying] = useState(() => !reducedMotion());
  const [loopIndex, setLoopIndex] = useState(0);
  const [stripWidth, setStripWidth] = useState(0);
  const drag = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState<Drag | null>(null);

  // 처음 받은 값만 쓴다(열린 뒤 바뀌는 것은 따라가지 않는다).
  const initial = useRef({ frames: props.initialFrames, range: props.initialRange, onSheet: props.onSheet });

  useEffect(() => {
    alive.current = true;
    // 이 효과가 다시 돌면(개발 빌드의 StrictMode) 앞선 요청의 답은 버린다: 늦게 온 답이 이미 옮긴 표시와 구간을 처음으로 되돌리지 않게.
    let current = true;
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    api.videoSheet(activity, video.ref).then(
      (s) => {
        if (!current || !alive.current) return;
        const start = initial.current;
        setSheet(s);
        setMarkers(firstMarkers(s, start.frames));
        setChosen(0);
        // 받은 구간(구간 바꾸기)이 영상 끝을 넘으면(더 짧은 영상으로 바뀌었다) 처음 제안하는 구간으로 연다.
        const kept = start.range !== undefined && start.range.from >= 0 && start.range.from < start.range.to && start.range.to <= s.frameCount - 1;
        setRange(kept ? { from: start.range!.from, to: start.range!.to } : startRange(s.candidates, s.frameCount, s.fps));
        start.onSheet?.(s);
      },
      (e: unknown) => current && alive.current && setLoadError(sentence(e, '영상을 펼치지 못했습니다. 닫고 다시 열어 보세요.')),
    );
    return () => {
      current = false;
      alive.current = false;
    };
  }, [activity, video.ref]);

  // 띠의 폭: 몇 칸을 늘어놓을지 정한다. 표시와 손잡이의 자리는 폭에 대한 비율이라 폭을 몰라도 맞다.
  useLayoutEffect(() => {
    const el = frames.current;
    if (!el) return;
    setStripWidth(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => setStripWidth(entries[0]?.contentRect.width ?? 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, [sheet]);

  const frameUrl = useCallback((i: number) => api.videoFrameUrl(activity, video.ref, sheet?.key ?? '', i), [activity, video.ref, sheet?.key]);
  const fc = sheet?.frameCount ?? 0;
  const fps = sheet?.fps ?? 30;
  const loop = useMemo(() => gifFrames(range.from, range.to, speed), [range.from, range.to, speed]);
  // 영상이 너무 짧으면 그 쪽은 고를 수 없다(서버가 받지 않는 것을 내밀지 않는다).
  const possible = { cuts: fc >= MIN_CUTS, gif: fc >= Math.ceil(GIF_MIN_SECONDS * fps) };
  const tooShort = { cuts: CUTS_TOO_SHORT, gif: GIF_TOO_SHORT };
  // 움직임 선은 시트가 바뀔 때만 다시 만든다(손을 움직일 때마다 프레임 수만큼 잇지 않는다).
  const motionLine = useMemo(() => sheet?.motion.map((m, i) => `${i + 0.5},${(100 - m * 92).toFixed(1)}`).join(' ') ?? '', [sheet]);

  // 되풀이 미리 보기: 움짤 파일과 같은 프레임을 같은 빠르기(초당 15장)로. 구간이나 속도가 바뀌면 처음부터.
  useEffect(() => {
    setLoopIndex(0);
    if (mode !== 'gif' || !playing || sheet === null || loop.length < 2) return;
    const id = setInterval(() => setLoopIndex((i) => (i + 1) % loop.length), 1000 / GIF_FPS);
    return () => clearInterval(id);
  }, [mode, playing, sheet, loop]);

  useEffect(() => {
    if (peek === null) return;
    const id = setTimeout(() => setPeek(null), PEEK_MS);
    return () => clearTimeout(id);
  }, [peek]);

  // 고른 표시(손잡이) 앞뒤 프레임을 미리 불러 둔다: 화살표로 옮길 때 그림이 바로 바뀐다.
  const warm = useRef<HTMLImageElement[]>([]);
  const focusFrames = mode === 'cuts' ? [markers[chosen]] : [range.from, range.to];
  const focusKey = focusFrames.join(',');
  useEffect(() => {
    if (sheet === null) return;
    const want = new Set<number>();
    for (const f of focusKey.split(',').map(Number)) {
      if (!Number.isInteger(f)) continue;
      for (let d = -PRELOAD_AROUND; d <= PRELOAD_AROUND; d++) if (f + d >= 0 && f + d < sheet.frameCount) want.add(f + d);
    }
    warm.current = [...want].map((f) => {
      const img = new Image();
      img.src = frameUrl(f);
      return img;
    });
  }, [focusKey, sheet, frameUrl]);

  // 되풀이할 프레임들은 구간을 다 고른 뒤(잠깐 멈춘 뒤)에 불러 둔다.
  const warmLoop = useRef<HTMLImageElement[]>([]);
  useEffect(() => {
    if (mode !== 'gif' || sheet === null) return;
    const id = setTimeout(() => {
      warmLoop.current = loop.map((f) => {
        const img = new Image();
        img.src = frameUrl(f);
        return img;
      });
    }, 250);
    return () => clearTimeout(id);
  }, [mode, sheet, loop, frameUrl]);

  const working = busy !== null;
  const close = () => {
    if (!working) dialog.current?.close();
  };

  // ---------- 끌기 ----------

  function pointerFrame(clientX: number): number {
    const rect = frames.current?.getBoundingClientRect();
    return rect ? frameAtX(clientX - rect.left, rect.width, fc) : 0;
  }

  function startDrag(e: PointerEvent<HTMLElement>, d: Drag) {
    if (e.button !== 0 || working) return;
    drag.current = d;
    setDragging(d);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 이미 떨어진 포인터: 띠 위에서 움직이는 동안만 따라온다
    }
  }

  function onStripMove(e: PointerEvent<HTMLDivElement>) {
    if (sheet === null) return;
    const at = pointerFrame(e.clientX);
    const d = drag.current;
    if (d === null || d.pointerId !== e.pointerId) {
      setHover(at);
      return;
    }
    const delta = at - d.startFrame;
    if (d.kind === 'marker') setMarkers((m) => moveMarker(m, d.index, d.start + delta, fc));
    else {
      const from = d.handle === 'to' ? d.start.to : d.start.from;
      setRange(moveRange(d.start, d.handle, from + delta, fc, fps));
    }
  }

  // 끌기를 마치면 미리 보기는 옮긴 컷(손잡이)으로 돌아간다: 손이 띠 위에 남아 있어도 가리킨 프레임을 보이지 않는다.
  function grabCut(index: number, frame: number, e: PointerEvent<HTMLElement>) {
    setChosen(index);
    startDrag(e, { kind: 'marker', index, start: frame, pointerId: e.pointerId, startFrame: pointerFrame(e.clientX) });
  }

  function endDrag(e: PointerEvent<HTMLElement>) {
    if (drag.current?.pointerId !== e.pointerId) return;
    drag.current = null;
    setDragging(null);
    setHover(null);
  }

  // ---------- 키보드 ----------

  const stepOf = (e: KeyboardEvent) => {
    const dir = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1 }[e.key];
    return dir === undefined ? null : dir * (e.shiftKey ? 10 : 1);
  };

  function onMarkerKey(index: number, e: KeyboardEvent) {
    const step = stepOf(e);
    if (step === null || working) return;
    e.preventDefault();
    setHover(null); // 키로 옮긴 컷이 바로 보이게
    setMarkers((m) => moveMarker(m, index, m[index]! + step, fc));
  }

  function onHandleKey(handle: Handle, e: KeyboardEvent) {
    const step = stepOf(e);
    if (step === null || working) return;
    e.preventDefault();
    const next = moveRange(range, handle, (handle === 'to' ? range.to : range.from) + step, fc, fps);
    setHover(null);
    setRange(next);
    setPeek(handle === 'to' ? next.to : next.from);
  }

  // ---------- 컷 더하기·빼기 ----------

  function add() {
    const r = addMarker(markers, fc);
    if (!r) return;
    setMarkers(r.markers);
    setChosen(r.markers.indexOf(r.added));
  }

  function remove() {
    const next = removeMarker(markers, chosen);
    if (!next) return;
    setMarkers(next);
    setChosen(Math.min(chosen, next.length - 1));
  }

  // ---------- 넣기 ----------

  /** 일을 시작한다. 누른 단추가 꺼지며 초점을 잃으므로 화면이 초점을 받는다(Esc를 이 화면이 받아 막는다). */
  function begin(kind: 'cuts' | 'photo' | 'gif') {
    busyNow.current = true;
    setBusy(kind);
    setError(null);
    dialog.current?.focus();
  }

  function finish() {
    busyNow.current = false;
    if (alive.current) setBusy(null);
  }

  async function submit() {
    if (working || sheet === null || !possible[mode]) return;
    if (mode === 'cuts') {
      if (markers.length < MIN_CUTS) return;
      begin('cuts');
      try {
        const cuts = await api.extractCuts(activity, video.ref, markers);
        if (alive.current) props.onSequence(cuts);
      } catch (e) {
        if (alive.current) setError(sentence(e, '컷을 뽑지 못했습니다. 다시 시도하세요.'));
      } finally {
        finish();
      }
      return;
    }
    begin('gif');
    try {
      const gif = await api.makeGif(activity, video.ref, { from: range.from, to: range.to, speed });
      if (alive.current) props.onGif(gif);
    } catch (e) {
      if (alive.current) setError(sentence(e, '움짤을 만들지 못했습니다. 다시 시도하세요.'));
    } finally {
      finish();
    }
  }

  async function submitPhoto() {
    const frame = markers[chosen];
    if (working || frame === undefined || !props.onSinglePhoto) return;
    begin('photo');
    try {
      const [cut] = await api.extractCuts(activity, video.ref, [frame]);
      if (alive.current && cut) props.onSinglePhoto(cut);
    } catch (e) {
      if (alive.current) setError(sentence(e, '컷을 뽑지 못했습니다. 다시 시도하세요.'));
    } finally {
      finish();
    }
  }

  // ---------- 그리기 ----------

  const aspect = sheet ? sheet.previewWidth / sheet.previewHeight : 9 / 16;
  const thumbWidth = FRAME_HEIGHT * aspect;
  const thumbs = sheet === null ? 0 : Math.max(1, Math.min(fc, stripWidth > 0 ? Math.ceil(stripWidth / thumbWidth) : FALLBACK_THUMBS));
  const pct = (frame: number) => `${(xOfFrame(frame, 100, fc)).toFixed(4)}%`;
  const centerPct = (frame: number) => `${(xOfFrame(frame + 0.5, 100, fc)).toFixed(4)}%`;

  // 번호표의 가운데(px): 띠 폭을 알면 겹치지 않게 벌린다.
  const badgeX = mode === 'cuts' && stripWidth > 0 && fc > 0
    ? spreadBadges(markers.map((f) => xOfFrame(f + 0.5, stripWidth, fc)), stripWidth, BADGE_SIZE)
    : null;

  let shown: number | null = null;
  if (sheet !== null) {
    if (mode === 'cuts') {
      shown = (dragging?.kind === 'marker' ? markers[dragging.index] : hover ?? markers[chosen]) ?? null;
    } else if (dragging?.kind === 'range') {
      shown = dragging.handle === 'to' ? range.to : range.from;
    } else {
      shown = peek ?? hover ?? loop[loopIndex] ?? range.from;
    }
  }

  const rangeFrames = range.to - range.from + 1;
  const size = sheet ? gifSize(sheet.width, sheet.height) : null;
  const estimate = size ? estimateGifBytes(size.width, size.height, loop.length) : 0;
  const label = props.submitLabel ?? (mode === 'cuts' ? '연속 컷으로 넣기' : '움짤로 넣기');
  const tooFew = mode === 'cuts' && markers.length < MIN_CUTS;
  const blocked = !possible[mode];
  // 지금 쪽을 만들 수 없으면 그 까닭, 아니면(규칙 다음으로) 다른 쪽을 끈 까닭을 아래 줄에 적는다.
  const other: Mode = mode === 'cuts' ? 'gif' : 'cuts';
  const offNote: Mode | null = blocked ? mode : !possible[other] && !props.lockMode ? other : null;
  const step = sheet ? rulerStep(sheet.duration) : 1;
  const status = busy === 'gif' ? '움짤을 만드는 중입니다' : busy !== null ? '컷을 뽑는 중입니다' : null;

  return (
    <dialog
      ref={dialog}
      className="film"
      // 안의 빈 곳을 눌러도 초점이 이 화면에 남는다: 뒤의 이야기가 Delete 같은 키를 받지 않는다
      tabIndex={-1}
      aria-labelledby="film-title"
      aria-busy={sheet === null && loadError === null ? true : working}
      onCancel={(e) => working && e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && working) e.preventDefault();
      }}
      onClose={() => {
        // 일이 도는 동안 브라우저가 닫아 버렸으면(크롬은 두 번째 Esc를 cancel 없이 닫을 수 있다) 다시 연다: 결과는 꼭 전한다.
        if (busyNow.current) {
          dialog.current?.showModal();
          dialog.current?.focus();
          return;
        }
        props.onClose();
      }}
    >
      <header className="film-head">
        <h2 id="film-title" className="film-title">
          <Icon name="video" size={18} />
          <span className="film-name">{video.name}</span>
          {sheet && <span className="film-length num">{clockLabel(sheet.duration)}</span>}
        </h2>
        {sheet && !props.lockMode && (
          <div className="seg film-modes" role="group" aria-label="만들 것">
            {(['cuts', 'gif'] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                disabled={working || !possible[m]}
                aria-describedby={offNote === m ? MODE_NOTE_ID[m] : undefined}
                title={possible[m] ? undefined : tooShort[m]}
                onClick={() => setMode(m)}
              >
                {m === 'cuts' ? '연속 컷' : '움짤'}
              </button>
            ))}
          </div>
        )}
        <button type="button" className="btn btn-ghost film-close" disabled={working} onClick={close}>
          닫기
        </button>
      </header>

      {sheet === null ? (
        <div className="film-wait">
          {loadError === null ? (
            <p className="film-wait-note" role="status">영상을 펼치는 중입니다</p>
          ) : (
            <p className="error-line" role="alert">{loadError}</p>
          )}
        </div>
      ) : (
        <>
          <div className="film-stage">
            <figure className="film-preview" style={{ aspectRatio: `${sheet.previewWidth} / ${sheet.previewHeight}` }}>
              {shown !== null && (
                <img src={frameUrl(shown)} alt={`미리 보기, ${secondsLabel(shown, fps)}`} draggable={false} />
              )}
              {shown !== null && <figcaption className="film-time num" aria-hidden="true">{(shown / fps).toFixed(2)}초</figcaption>}
            </figure>

            {mode === 'cuts' ? (
              <ol className="film-result" aria-label="넣을 모습" key="cuts">
                {markers.map((f, k) => (
                  <li key={k} style={{ aspectRatio: `${sheet.previewWidth} / ${sheet.previewHeight}` }}>
                    <button type="button" className="film-result-cut" aria-pressed={k === chosen} aria-label={`컷 ${k + 1} 고르기`} onClick={() => setChosen(k)}>
                      <img src={frameUrl(f)} alt={`컷 ${k + 1}`} draggable={false} />
                    </button>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="film-gif" key="gif">
                <div className="film-loop" role="group" aria-label="되풀이 미리 보기">
                  <button type="button" className="film-play" onClick={() => setPlaying((v) => !v)}>
                    <Icon name={playing ? 'pause' : 'play'} size={16} />
                    {playing ? '멈춤' : '재생'}
                  </button>
                  <p className="film-gif-length num">{`${(rangeFrames / fps).toFixed(1)}초`}</p>
                  <p className="film-gif-size num" title="실제 크기는 영상에 따라 다릅니다">{`약 ${formatBytes(estimate)}`}</p>
                </div>
                <div className="seg film-speed" role="group" aria-label="속도">
                  <button type="button" aria-pressed={speed === 1} disabled={working} onClick={() => setSpeed(1)}>보통 속도</button>
                  <button type="button" aria-pressed={speed === 0.5} disabled={working} onClick={() => setSpeed(0.5)}>느리게</button>
                </div>
              </div>
            )}
          </div>

          <div className={`film-track is-${mode}`}>
            <div className="film-band">
              <div
                ref={frames}
                className={`film-frames${dragging !== null ? ' is-dragging' : ''}`}
                role="group"
                aria-label="필름 띠"
                onPointerMove={onStripMove}
                onPointerLeave={() => setHover(null)}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onLostPointerCapture={endDrag}
              >
                <div className="film-thumbs" aria-hidden="true">
                  {Array.from({ length: thumbs }, (_, k) => (
                    <img key={k} src={frameUrl(Math.floor(((k + 0.5) * fc) / thumbs))} alt="" draggable={false} loading="lazy" decoding="async" />
                  ))}
                </div>

                {mode === 'cuts' && (
                  <>
                    {badgeX !== null && (
                      <svg className="film-leaders" viewBox={`0 0 ${stripWidth} ${LEADER_HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
                        {markers.map((f, k) => (
                          <line
                            key={k}
                            className={k === chosen ? 'is-chosen' : undefined}
                            x1={badgeX[k]}
                            y1={0}
                            x2={xOfFrame(f + 0.5, stripWidth, fc)}
                            y2={LEADER_HEIGHT}
                          />
                        ))}
                      </svg>
                    )}
                    {markers.map((f, k) => (
                      // 띠 위의 컷 표시: 그 프레임 한 칸(보이도록 최소 폭)에 얹은 틀. 끌어도 된다.
                      <div
                        key={`cut-${k}`}
                        className={`film-cut${k === chosen ? ' is-chosen' : ''}`}
                        style={{ left: centerPct(f), '--cell': `${(100 / fc).toFixed(4)}%` } as React.CSSProperties}
                        aria-hidden="true"
                        onPointerDown={(e) => grabCut(k, f, e)}
                      />
                    ))}
                    {markers.map((f, k) => (
                      // 번호표: 끌 손잡이이자 키보드로 옮기는 자리. 가까운 컷끼리는 겹치지 않게 벌어진다.
                      <div
                        key={`badge-${k}`}
                        className={`film-badge num${k === chosen ? ' is-chosen' : ''}`}
                        style={{ left: badgeX !== null ? `${badgeX[k]!.toFixed(2)}px` : centerPct(f) }}
                        role="slider"
                        tabIndex={0}
                        aria-label={`컷 ${k + 1}, ${secondsLabel(f, fps)}`}
                        aria-valuemin={0}
                        aria-valuemax={fc - 1}
                        aria-valuenow={f}
                        aria-valuetext={secondsLabel(f, fps)}
                        aria-current={k === chosen ? 'true' : undefined}
                        onFocus={() => setChosen(k)}
                        onKeyDown={(e) => onMarkerKey(k, e)}
                        onPointerDown={(e) => grabCut(k, f, e)}
                      >
                        {k + 1}
                      </div>
                    ))}
                  </>
                )}

                {mode === 'gif' && (
                  <>
                    <div className="film-shade" style={{ left: 0, width: pct(range.from) }} aria-hidden="true" />
                    <div className="film-shade" style={{ left: pct(range.to + 1), right: 0 }} aria-hidden="true" />
                    {(['from', 'to'] as const).map((h) => {
                      const f = h === 'from' ? range.from : range.to;
                      return (
                        <div
                          key={h}
                          className={`film-handle is-${h}`}
                          style={{ left: pct(h === 'from' ? f : f + 1) }}
                          role="slider"
                          tabIndex={0}
                          aria-label={`${h === 'from' ? '시작' : '끝'}, ${secondsLabel(f, fps)}`}
                          aria-valuemin={0}
                          aria-valuemax={fc - 1}
                          aria-valuenow={f}
                          aria-valuetext={secondsLabel(f, fps)}
                          onKeyDown={(e) => onHandleKey(h, e)}
                          onPointerDown={(e) => startDrag(e, { kind: 'range', handle: h, start: range, pointerId: e.pointerId, startFrame: pointerFrame(e.clientX) })}
                        >
                          <span className="film-handle-grip" aria-hidden="true" />
                        </div>
                      );
                    })}
                    <div
                      className="film-range"
                      style={{ left: pct(range.from), width: `calc(${pct(range.to + 1)} - ${pct(range.from)})` }}
                      role="slider"
                      tabIndex={0}
                      aria-label="구간 옮기기"
                      aria-valuemin={0}
                      aria-valuemax={fc - 1}
                      aria-valuenow={range.from}
                      aria-valuetext={`${secondsLabel(range.from, fps)}부터 ${secondsLabel(range.to, fps)}까지`}
                      onKeyDown={(e) => onHandleKey('both', e)}
                      onPointerDown={(e) => startDrag(e, { kind: 'range', handle: 'both', start: range, pointerId: e.pointerId, startFrame: pointerFrame(e.clientX) })}
                    />
                  </>
                )}
              </div>
            </div>

            <div className="film-ruler" aria-hidden="true">
              <svg className="film-motion" viewBox={`0 0 ${Math.max(1, fc)} 100`} preserveAspectRatio="none">
                <polygon points={`0,100 ${motionLine} ${fc},100`} />
                <polyline points={motionLine} />
              </svg>
              {Array.from({ length: Math.floor(sheet.duration) + 1 }, (_, s) => (
                <span key={s} className={`film-tick${s % step === 0 ? ' is-major' : ''}`} style={{ left: pct(s * fps) }}>
                  {s % step === 0 && <span className="film-tick-label num">{s}초</span>}
                </span>
              ))}
            </div>
          </div>

          <footer className="film-foot">
            {mode === 'cuts' && (
              <div className="film-tools">
                <button type="button" className="btn btn-ghost" disabled={working || markers.length >= MAX_MARKERS} onClick={add}>
                  <Icon name="plus" size={16} />
                  컷 더하기
                </button>
                <button type="button" className="btn btn-ghost" disabled={working || markers.length <= 1} onClick={remove}>
                  <Icon name="minus" size={16} />
                  이 컷 빼기
                </button>
                {props.onSinglePhoto && (
                  <button type="button" className="btn btn-ghost" disabled={working} onClick={() => void submitPhoto()}>
                    <Icon name="image" size={16} />
                    이 컷만 사진으로 넣기
                  </button>
                )}
              </div>
            )}
            <div className="film-note">
              {error !== null ? (
                <p className="error-line" role="alert">{error}</p>
              ) : status !== null ? (
                <p className="film-status" role="status">{status}</p>
              ) : blocked && offNote !== null ? (
                <p className="film-rule" id={MODE_NOTE_ID[offNote]}>{tooShort[offNote]}</p>
              ) : tooFew ? (
                <p className="film-rule">{CUT_RULE}</p>
              ) : offNote !== null ? (
                <p className="film-rule" id={MODE_NOTE_ID[offNote]}>{tooShort[offNote]}</p>
              ) : null}
            </div>
            <button type="button" className="btn btn-go film-submit" disabled={working || tooFew || blocked} onClick={() => void submit()}>
              {label}
            </button>
          </footer>
        </>
      )}
    </dialog>
  );
}
