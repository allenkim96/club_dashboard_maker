import type { CSSProperties } from 'react';
import { computeLayout, type Rect } from '../core/layout';
import { MISSING_ASPECT, bundleGeometry, isFree, zoomOf } from '../core/place';
import type { AssetInfo } from '../core/library';
import type { AssetRef, Block, GifBlock, Label, Overlay, PhotoItem, PhotosBlock, SequenceBlock, Story, Turn } from '../core/types';

export type RenderCtx = {
  assets: Map<string, AssetInfo>; // key = `${root}:${path}`
  urlFor(ref: AssetRef): string; // 화면은 1600 축소 이미지 주소, 내보내기는 원본 주소
  /**
   * 움짤 파일의 주소. 줄이지 않은 움직이는 파일이어야 한다. 없으면 urlFor를 쓴다.
   * null이면 파일을 받지 않고 같은 크기의 빈 칸만 그린다(미니맵: 큰 움짤 파일을 받지 않는다).
   */
  gifUrl?(ref: AssetRef): string | null;
  logoUrl: string | null;
};

const TITLE_MARGIN = 16;
const DARK_TEXT = '#111111';
const LIGHT_TEXT = '#FFFFFF';
const LIGHT_SHADOW = '0 1px 6px rgba(255, 255, 255, 0.7)';
const DARK_SHADOW = '0 1px 6px rgba(0, 0, 0, 0.55)';

export function assetKey(ref: AssetRef): string {
  return `${ref.root}:${ref.path}`;
}

export function resolveTitleColor(color: 'auto' | string, lumas: number[]): string {
  if (color !== 'auto') return color;
  if (lumas.length === 0) return DARK_TEXT;
  const mean = lumas.reduce((s, l) => s + l, 0) / lumas.length;
  return mean < 0.62 ? LIGHT_TEXT : DARK_TEXT;
}

/** '#RGB' / '#RRGGBB'의 밝기(0~1). 읽지 못하면 밝다고 본다. */
function colorLuma(color: string): number {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return 1;
  const hex = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const shadowFor = (color: string) => (colorLuma(color) < 0.62 ? LIGHT_SHADOW : DARK_SHADOW);

/** 자료 목록의 가로/세로. 자료가 없거나 크기가 쓸 수 없으면 MISSING_ASPECT. */
export function assetAspect(src: AssetRef, assets: Map<string, AssetInfo>): number {
  const a = assets.get(assetKey(src));
  return a && a.width > 0 && a.height > 0 ? a.width / a.height : MISSING_ASPECT;
}

const px = (n: number) => `${n}px`;

function overlayStyle(o: Overlay, color: string, maxWidth: number): CSSProperties {
  return { fontSize: px(o.size), color, textShadow: shadowFor(color), maxWidth: px(maxWidth) };
}

/** 자유 글자는 사진 폭에서 이만큼 뺀 폭까지 쓰고, 넘으면 줄을 바꾼다. */
const LABEL_INSET = 16;

function LabelView({ label, photoWidth }: { label: Label; photoWidth: number }) {
  return (
    <span
      className="label"
      data-label-id={label.id}
      style={{
        left: `${label.x * 100}%`,
        top: `${label.y * 100}%`,
        transform: `translate(-50%, -50%) rotate(${label.rotate}deg)`,
        fontSize: px(label.size),
        color: label.color,
        textShadow: shadowFor(label.color),
        maxWidth: px(Math.max(0, photoWidth - LABEL_INSET)),
      }}
    >
      {label.text}
    </span>
  );
}

/** 찾을 수 없는 사진·컷·움짤 자리의 글: 파일 이름과 안내. */
function MissingText({ src, what = '사진' }: { src: AssetRef; what?: '사진' | '움짤' }) {
  return (
    <>
      <div className="missing-name">{src.path.split('/').pop() ?? src.path}</div>
      <div>{`${what}을 찾을 수 없습니다`}</div>
    </>
  );
}

const boxStyle = (rect: Rect): CSSProperties => ({ left: px(rect.x), top: px(rect.y), width: px(rect.w), height: px(rect.h) });

type Point = { x: number; y: number };

/** img의 보이는 부분(object-position)과, 확대하면 같은 점을 기준으로 한 scale. p는 img 좌표의 0~1. */
function imgStyle(p: Point, zoom: number): CSSProperties {
  const at = `${p.x * 100}% ${p.y * 100}%`;
  return zoom === 1 ? { objectPosition: at } : { objectPosition: at, transform: `scale(${zoom})`, transformOrigin: at };
}

/** focus는 보이는 모습 기준이다. 돌리기 전 img에 적는 좌표 (u, v)(설계 8.3의 표). */
function unturned(f: Point, turn: Turn): Point {
  switch (turn) {
    case 90:
      return { x: f.y, y: 1 - f.x };
    case 180:
      return { x: 1 - f.x, y: 1 - f.y };
    case 270:
      return { x: 1 - f.y, y: f.x };
  }
}

/**
 * 돌린 사진을 감싸는 span: 돌리기 전의 크기(90·270도면 칸의 가로·세로를 바꾼 크기)로 칸의 가운데에 놓고 그 가운데를 기준으로 돈다.
 * 칸의 가로·세로 차가 홀수면 자리가 반 px에 걸려 브라우저가 가장자리를 칸의 회색 바탕과 섞을 수 있다:
 * 그때는 가운데를 그대로 두고 사방으로 반 px씩(폭·높이 1px) 넉넉히 잡아 정수 px에 놓는다. 넘친 부분은 figure가 자른다.
 */
function turnStyle(w: number, h: number, turn: Turn): CSSProperties {
  const rotate = `rotate(${turn}deg)`;
  if (turn === 180) return { left: px(0), top: px(0), width: px(w), height: px(h), transform: rotate };
  const odd = (w - h) % 2 !== 0;
  const [left, top] = [(w - h) / 2, (h - w) / 2];
  return odd
    ? { left: px(Math.floor(left)), top: px(Math.floor(top)), width: px(h + 1), height: px(w + 1), transform: rotate }
    : { left: px(left), top: px(top), width: px(h), height: px(w), transform: rotate };
}

function FigureView({ item, rect, ctx }: { item: PhotoItem; rect: Rect; ctx: RenderCtx }) {
  const asset = ctx.assets.get(assetKey(item.src));
  const box = boxStyle(rect);
  const title = item.title;
  const titleColor = title ? resolveTitleColor(title.color, asset?.topLuma != null ? [asset.topLuma] : []) : '';
  const overlays = (
    <>
      {title && (
        <div className="item-title" style={overlayStyle(title, titleColor, rect.w - 2 * TITLE_MARGIN)}>
          {title.text}
        </div>
      )}
      {item.labels.map((l) => <LabelView key={l.id} label={l} photoWidth={rect.w} />)}
    </>
  );
  if (!asset) {
    return (
      <figure className="missing" data-item-id={item.id} style={box}>
        <MissingText src={item.src} />
        {overlays}
      </figure>
    );
  }
  const zoom = zoomOf(item);
  const img = (p: Point) => <img src={ctx.urlFor(item.src)} alt="" draggable={false} style={imgStyle(p, zoom)} />;
  return (
    <figure data-item-id={item.id} style={box}>
      {item.turn === undefined ? (
        img(item.focus)
      ) : (
        <span className="turn" style={turnStyle(rect.w, rect.h, item.turn)}>
          {img(unturned(item.focus, item.turn))}
        </span>
      )}
      {overlays}
    </figure>
  );
}

function PhotosView({ block, width, ctx }: { block: PhotosBlock; width: number; ctx: RenderCtx }) {
  const layout = bundleGeometry(block, block.items.map((i) => assetAspect(i.src, ctx.assets)), width);
  const free = isFree(block);
  const topLumas: number[] = [];
  block.items.forEach((item, i) => {
    const luma = ctx.assets.get(assetKey(item.src))?.topLuma;
    const r = layout.rects[i]!;
    const underTitle = free ? r.y <= TITLE_MARGIN && TITLE_MARGIN < r.y + r.h : r.y === 0;
    if (underTitle && luma != null) topLumas.push(luma);
  });
  const title = block.title;
  return (
    <section data-block-id={block.id} data-block-type="photos">
      <div className="photos" style={{ width: px(width), height: px(layout.height) }}>
        {block.items.map((item, i) => <FigureView key={item.id} item={item} rect={layout.rects[i]!} ctx={ctx} />)}
        {title && (
          <div className="title" style={overlayStyle(title, resolveTitleColor(title.color, topLumas), width - 2 * TITLE_MARGIN)}>
            {title.text}
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * 연속 컷: 컷들을 같은 높이로 틈 없이 한 줄에(사진 묶음의 '한 줄' 배치와 같은 계산). 컷은 시각 순서다.
 * 제목은 사진 묶음의 블록 제목과 같은 자리·같은 규칙이다(자동 색은 컷들의 윗부분 밝기로).
 * 컷에는 data-item-id를 달지 않는다: 화면에서 눌러도 컷 하나가 아니라 블록을 고른다.
 */
function SequenceView({ block, width, ctx }: { block: SequenceBlock; width: number; ctx: RenderCtx }) {
  const layout = computeLayout(block.cuts.map((c) => assetAspect(c.src, ctx.assets)), 'row', width);
  const topLumas = block.cuts.flatMap((c) => {
    const luma = ctx.assets.get(assetKey(c.src))?.topLuma;
    return luma != null ? [luma] : [];
  });
  const title = block.title;
  return (
    <section className="sequence" data-block-id={block.id} data-block-type="sequence">
      <div className="photos" style={{ width: px(width), height: px(layout.height) }}>
        {block.cuts.map((cut, i) => {
          const box = boxStyle(layout.rects[i]!);
          return ctx.assets.has(assetKey(cut.src)) ? (
            <figure key={cut.id} data-cut-id={cut.id} style={box}>
              <img src={ctx.urlFor(cut.src)} alt="" draggable={false} />
            </figure>
          ) : (
            <figure key={cut.id} className="missing" data-cut-id={cut.id} style={box}>
              <MissingText src={cut.src} />
            </figure>
          );
        })}
        {title && (
          <div className="title" style={overlayStyle(title, resolveTitleColor(title.color, topLumas), width - 2 * TITLE_MARGIN)}>
            {title.text}
          </div>
        )}
      </div>
    </section>
  );
}

/** 크기를 알 수 없는 움짤(손으로 고친 문서)의 자리: 세로 영상 움짤의 기본 폭과 3:4. */
const GIF_FALLBACK = { width: 360, height: 480 };
const usable = (n: number) => Number.isFinite(n) && n > 0;

/** 움짤이 그려지는 크기(px): 제 크기, 글 폭보다 넓으면 글 폭으로 줄인다. 크기가 쓸 수 없는 값이면 null. */
export function gifBox(block: GifBlock, width: number): { width: number; height: number } | null {
  if (!usable(block.width) || !usable(block.height)) return null;
  const w = Math.min(block.width, width);
  return { width: w, height: Math.round((block.height * w) / block.width) };
}

/**
 * 움짤: 글 폭 가운데에 제 폭으로(글 폭보다 넓으면 글 폭으로 줄여) 그림 하나.
 * 파일이 자료 목록에 없거나 크기를 알 수 없으면 같은 자리에 빈 칸(사진과 같은 방법: 자료 목록이 정한다).
 * ctx.gifUrl이 null을 주면 파일을 받지 않고 같은 크기의 칸만 그린다.
 * 내보내기는 이 블록을 찍지 않는다: 그 자리에서 이미지를 나누고 GIF 파일을 따로 저장한다.
 */
function GifView({ block, width, ctx }: { block: GifBlock; width: number; ctx: RenderCtx }) {
  const size = gifBox(block, width);
  const shown = size ?? { width: Math.min(GIF_FALLBACK.width, width), height: Math.round((GIF_FALLBACK.height * Math.min(GIF_FALLBACK.width, width)) / GIF_FALLBACK.width) };
  const box = { width: px(shown.width), height: px(shown.height) };
  const url = size && ctx.assets.has(assetKey(block.src)) ? (ctx.gifUrl ? ctx.gifUrl(block.src) : ctx.urlFor(block.src)) : undefined;
  return (
    <section className="gif-block" data-block-id={block.id} data-block-type="gif">
      {url === undefined ? (
        <figure className="missing" style={box}>
          <MissingText src={block.src} what="움짤" />
        </figure>
      ) : url === null ? (
        <div className="gif-still" style={box} />
      ) : (
        <img src={url} alt="" draggable={false} style={box} />
      )}
    </section>
  );
}

export function BlockView({ block, width, ctx }: { block: Block; width: number; ctx: RenderCtx }): React.JSX.Element {
  switch (block.type) {
    case 'text':
      return (
        <section className="text-block" data-block-id={block.id} data-block-type="text">
          {block.paragraphs.map((p, i) => <p key={i}>{p}</p>)}
        </section>
      );
    case 'logo':
      if (ctx.logoUrl === null) return <></>;
      return (
        <section className="logo-block" data-block-id={block.id} data-block-type="logo">
          <img src={ctx.logoUrl} alt="" draggable={false} />
        </section>
      );
    case 'photos':
      return <PhotosView block={block} width={width} ctx={ctx} />;
    case 'sequence':
      return <SequenceView block={block} width={width} ctx={ctx} />;
    case 'gif':
      return <GifView block={block} width={width} ctx={ctx} />;
  }
}

export function StoryView({ story, ctx }: { story: Story; ctx: RenderCtx }): React.JSX.Element {
  return (
    <div className="story" style={{ width: px(story.width) }}>
      {story.blocks.map((b) => <BlockView key={b.id} block={b} width={story.width} ctx={ctx} />)}
    </div>
  );
}
