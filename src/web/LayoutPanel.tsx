import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { computeLayout, LAYOUT_FIT, LAYOUT_NAMES, pickLayout, type Rect } from '../core/layout';
import { faceCard, looksOf, pictureArea, type Look } from '../core/looks';
import { LAYOUT_KINDS, type LayoutKind, type PhotoItem, type Turn } from '../core/types';
import { Icon } from './Icon';

/** 판 아래의 한 줄: 템플릿 묶음과 직접 놓은 묶음에서 고르면 일어나는 일 */
export const NOTE_TEMPLATE = '배치는 처음 자리만 잡아 줍니다. 고른 뒤에도 사진을 옮기고 크기를 바꿀 수 있습니다.';
export const NOTE_FREE = '지금은 직접 놓은 자리입니다. 고르면 사진 자리를 새로 잡고, Ctrl+Z로 되돌립니다.';
export const HEAD_BLANK = '사진을 넣으면 이렇게 놓입니다';
export const headFits = (n: number): string => `사진 ${n}장에 잘 맞는 배치`;
export const HEAD_REST = '다른 배치';
/** 파노라마 띠는 사진마다 1200×400이라 세로 사진은 가운데 띠만 남는다 */
export const portraitNote = (n: number): string => `세로 사진 ${n}장은 가운데 띠만 보입니다`;

const W = 1200;
const THUMB = { w: 92, h: 64 };
const LAND = 4 / 3;
const PORT = 3 / 4;
/** 빈 사진 자리의 그림: 사진이 아직 없으니 배치마다 정해 둔 가로·세로 섞음으로 그린다 */
const SAMPLE: Record<Exclude<LayoutKind, 'auto'>, number[]> = {
  row: [PORT, LAND, PORT],
  column: [LAND, LAND],
  bigTop: [LAND, PORT, PORT],
  grid: [LAND, LAND, LAND, LAND],
  half: [PORT],
  bigSide: [LAND, LAND, LAND],
  bigCenter: [PORT, LAND, LAND, LAND, LAND],
  justified: [LAND, PORT, LAND, PORT, PORT, LAND, LAND],
  masonry: [PORT, LAND, LAND, PORT, LAND, PORT],
  grid3: [LAND, LAND, LAND, LAND, LAND, LAND],
  inset: [LAND, PORT, LAND],
  panorama: [LAND, LAND, LAND],
  circles: [PORT, PORT, PORT, PORT],
};

/** 몇 장에 맞는지 사람 말로 */
export function fitText(kind: LayoutKind): string {
  if (kind === 'auto') return '몇 장이든';
  const f = LAYOUT_FIT[kind];
  return f.min === f.max ? `${f.min}장` : `${f.min}~${f.max}장`;
}

export const fits = (kind: LayoutKind, n: number): boolean => n >= LAYOUT_FIT[kind].min && n <= LAYOUT_FIT[kind].max;

/** 템플릿 묶음 n장의 꾸밈. looksOf는 장수와 box 유무만 보므로 빈 사진 칸으로 묻는다. */
const looksFor = (kind: LayoutKind, n: number): Look[] => looksOf({ layout: kind, items: Array.from({ length: n }, () => ({}) as PhotoItem) });

const at = (r: Rect, s: number): CSSProperties => ({ left: `${r.x * s}px`, top: `${r.y * s}px`, width: `${r.w * s}px`, height: `${r.h * s}px` });

export type PanelPhotos = {
  /** 돌린 비율(그리는 비율) */
  aspects: number[];
  /** 그릴 사진 주소. 읽지 못한 사진은 null(빈 칸) */
  srcs: (string | null)[];
  turns?: (Turn | undefined)[];
};

/** 배치 하나의 작은 그림. srcs가 있으면 그 사진으로, 없으면 빈 칸으로 그린다. */
function Thumb(props: { kind: LayoutKind; aspects: number[]; srcs?: (string | null)[]; turns?: (Turn | undefined)[] }): React.JSX.Element {
  const { kind, aspects, srcs, turns } = props;
  const layout = computeLayout(aspects, kind, W);
  const looks = looksFor(kind, aspects.length);
  const s = Math.min(THUMB.w / W, THUMB.h / Math.max(1, layout.height));
  // 흰 테두리 사진은 바탕 위에 그린다(그리는 차례: 떠 있지 않은 것 먼저)
  const order = layout.rects.map((_, i) => i).sort((a, b) => Number(looks[a] === 'framed') - Number(looks[b] === 'framed'));
  /** 칸(작은 그림의 px)을 덮는 사진. 돌린 사진은 돌리기 전 모양으로 놓고 가운데에서 돌린다. */
  const picture = (i: number, cell: Rect) => {
    const src = srcs?.[i];
    if (!src) return null;
    const turn = turns?.[i];
    if (!turn) return <img src={src} alt="" draggable={false} loading="lazy" />;
    const side = turn === 90 || turn === 270;
    const style: CSSProperties = {
      width: `${(side ? cell.h : cell.w) * s}px`,
      height: `${(side ? cell.w : cell.h) * s}px`,
      transform: `translate(-50%, -50%) rotate(${turn}deg)`,
    };
    return <img className="is-turned" src={src} alt="" draggable={false} loading="lazy" style={style} />;
  };
  return (
    <span className="thumb-box" aria-hidden="true">
      <span className="thumb" style={{ width: `${W * s}px`, height: `${layout.height * s}px` }}>
        {order.map((i) => {
          const rect = layout.rects[i]!;
          const look = looks[i] ?? 'plain';
          if (look === 'circle') {
            const card = faceCard(rect, W);
            return (
              <span key={i}>
                <span className="thumb-cell is-circle" style={at(card.circle, s)}>{picture(i, card.circle)}</span>
                <span className="thumb-name" style={at({ x: card.name.x + card.name.w * 0.2, y: card.name.y + card.name.h * 0.3, w: card.name.w * 0.6, h: card.name.h * 0.4 }, s)} />
              </span>
            );
          }
          if (look === 'framed') {
            const inner = pictureArea('framed', rect, W);
            return (
              <span key={i} className="thumb-cell is-framed" style={at(rect, s)}>
                <span className="thumb-in" style={at({ x: inner.x - rect.x, y: inner.y - rect.y, w: inner.w, h: inner.h }, s)}>{picture(i, inner)}</span>
              </span>
            );
          }
          return <span key={i} className="thumb-cell" style={at(rect, s)}>{picture(i, rect)}</span>;
        })}
      </span>
    </span>
  );
}

/**
 * 배치 고르기 판(4단계 설계 9절, 배치 고르기 판 그림).
 * - 사진 묶음: 지금 장수에 맞는 배치는 그 묶음의 사진으로 그린 작은 그림, 나머지는 아이콘과 이름 줄.
 * - 빈 사진 자리(photos 없음): 14종 모두를 정해 둔 모양으로.
 * 고르면 onPick, Esc는 onClose. 눌린 표시는 템플릿 묶음의 지금 배치에만 단다(직접 놓은 묶음은 null).
 */
export function LayoutPanel(props: {
  id: string;
  photos?: PanelPhotos;
  current: LayoutKind | null;
  free?: boolean;
  onPick(kind: LayoutKind): void;
  onClose(): void;
}): React.JSX.Element {
  const { photos, current } = props;
  const root = useRef<HTMLDivElement>(null);

  // 열리면 판 전체가 보이게 한 번 굴린다: 아래쪽 확대 막대에 가리지 않게 app.css의 scroll-margin만큼 비켜 서고,
  // 이야기의 맨 끝 블록에서도 그만큼 굴릴 수 있게 판 아래에 보이지 않는 꼬리(::after)를 둔다. 초점은 눌린 배치에서 시작한다.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    (el.querySelector<HTMLElement>('[aria-pressed="true"]') ?? el.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
  }, []);

  const pick = (kind: LayoutKind) => (
    <button key={kind} type="button" className="pick" aria-pressed={current === kind} onClick={() => props.onPick(kind)}>
      {photos ? (
        <Thumb kind={kind} aspects={photos.aspects} srcs={photos.srcs} turns={photos.turns} />
      ) : kind === 'auto' ? (
        <span className="thumb-box is-icon" aria-hidden="true"><Icon name="layout-auto" size={30} /></span>
      ) : (
        <Thumb kind={kind} aspects={SAMPLE[kind]} />
      )}
      <span className="pick-name">{LAYOUT_NAMES[kind]}</span>
      <span className="pick-sub">
        {kind !== 'auto' ? fitText(kind) : photos ? `지금은 ${LAYOUT_NAMES[pickLayout(photos.aspects)]}` : '넣는 사진 수에 맞춰'}
      </span>
    </button>
  );

  let body: React.JSX.Element;
  if (!photos) {
    body = (
      <>
        <p className="panel-head">{HEAD_BLANK}</p>
        <div className="pick-grid">{LAYOUT_KINDS.map(pick)}</div>
      </>
    );
  } else {
    const n = photos.aspects.length;
    const good = LAYOUT_KINDS.filter((k) => fits(k, n));
    const rest = LAYOUT_KINDS.filter((k) => !fits(k, n));
    const portraits = photos.aspects.filter((a) => a < 1).length;
    body = (
      <>
        <p className="panel-head">{headFits(n)}</p>
        <div className="pick-grid">{good.map(pick)}</div>
        {rest.length > 0 && (
          <>
            <p className="panel-head">{HEAD_REST}</p>
            <div className="pick-chips">
              {rest.map((k) => (
                <button
                  key={k}
                  type="button"
                  className="pick-chip"
                  aria-pressed={current === k}
                  title={k === 'panorama' && portraits > 0 ? portraitNote(portraits) : undefined}
                  onClick={() => props.onPick(k)}
                >
                  <Icon name={`layout-${k}`} size={16} />
                  <span className="pick-name">{LAYOUT_NAMES[k]}</span>
                  <span className="pick-sub">{fitText(k)}</span>
                </button>
              ))}
            </div>
          </>
        )}
        <p className="panel-note">{props.free ? NOTE_FREE : NOTE_TEMPLATE}</p>
      </>
    );
  }

  return (
    <div
      ref={root}
      id={props.id}
      className="layout-panel float"
      role="group"
      aria-label="배치 고르기"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        props.onClose();
      }}
    >
      {body}
    </div>
  );
}
