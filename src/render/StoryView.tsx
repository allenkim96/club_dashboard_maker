import type { CSSProperties } from 'react';
import { computeLayout, LAYOUT_NAMES, type Rect } from '../core/layout';
import { faceCard, floatingOf, looksOf, pictureArea, type Look } from '../core/looks';
import { bundleGeometry, isFree, turnFrame, turnedFocus, zoomOf } from '../core/place';
import { blankName } from '../core/placeholders';
import { scaled } from '../core/shapes';
import { assetAspect, assetKey } from '../core/assetIndex';
import type { AssetInfo } from '../core/library';
import type { AssetRef, BlankBlock, Block, GifBlock, Label, Note, Overlay, PhotoItem, PhotosBlock, SequenceBlock, Story, Turn } from '../core/types';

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

export { assetKey, assetAspect };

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

/** 돌린 사진을 감싸는 span: turnFrame의 틀에 놓고 그 가운데(= 칸의 가운데)를 기준으로 돈다. 넘친 부분은 figure가 자른다. */
function turnStyle(rect: Rect, turn: Turn): CSSProperties {
  const f = turnFrame(rect.w, rect.h, turn);
  return { left: px(f.left), top: px(f.top), width: px(f.width), height: px(f.height), transform: `rotate(${turn}deg)` };
}

/** rect 안에서 본 area의 칸(왼쪽 위 = rect의 왼쪽 위). */
const within = (area: Rect, rect: Rect): Rect => ({ x: area.x - rect.x, y: area.y - rect.y, w: area.w, h: area.h });

/** 얼굴 카드의 이름 자리(설계 5.4): 한 줄, 가운데, 굵게, 넘치면 …. 자동 색은 늘 어두운 글자(흰 바탕 위라서). */
function FaceName({ title, rect }: { title: Overlay; rect: Rect }) {
  const color = title.color === 'auto' ? DARK_TEXT : title.color;
  return (
    <div className="face-name" style={{ ...boxStyle(rect), fontSize: px(title.size), color, lineHeight: px(rect.h) }}>
      {title.text}
    </div>
  );
}

function FigureView({ item, rect, look, width, ctx }: { item: PhotoItem; rect: Rect; look: Look; width: number; ctx: RenderCtx }) {
  const asset = ctx.assets.get(assetKey(item.src));
  const box = boxStyle(rect);
  const title = item.title;
  const circle = look === 'circle';
  const titleColor = title ? resolveTitleColor(title.color, asset?.topLuma != null ? [asset.topLuma] : []) : '';
  const overlays = (
    <>
      {title && !circle && (
        <div className="item-title" style={overlayStyle(title, titleColor, rect.w - 2 * TITLE_MARGIN)}>
          {title.text}
        </div>
      )}
      {item.labels.map((l) => <LabelView key={l.id} label={l} photoWidth={rect.w} />)}
    </>
  );
  if (look === 'plain') {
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
          <span className="turn" style={turnStyle(rect, item.turn)}>
            {img(turnedFocus(item.focus, item.turn))}
          </span>
        )}
        {overlays}
      </figure>
    );
  }
  // 꾸민 사진: 동그라미(얼굴 카드) 또는 흰 테두리. 사진은 pictureArea의 자리에만 그린다.
  const area = within(pictureArea(look, rect, width), rect);
  const zoom = zoomOf(item);
  const inner = asset ? (
    item.turn === undefined ? (
      <img src={ctx.urlFor(item.src)} alt="" draggable={false} style={imgStyle(item.focus, zoom)} />
    ) : (
      <span className="turn" style={turnStyle(area, item.turn)}>
        <img src={ctx.urlFor(item.src)} alt="" draggable={false} style={imgStyle(turnedFocus(item.focus, item.turn), zoom)} />
      </span>
    )
  ) : (
    <MissingText src={item.src} />
  );
  const className = `${circle ? 'face' : 'framed'}${asset ? '' : ' missing'}`;
  return (
    <figure className={className} data-item-id={item.id} style={box}>
      <div className={`${circle ? 'face-circle' : 'pic'}${asset ? '' : ' missing-fill'}`} style={boxStyle(area)}>
        {inner}
      </div>
      {circle && title && <FaceName title={title} rect={within(faceCard(rect, width).name, rect)} />}
      {overlays}
    </figure>
  );
}

/** 글 상자(설계 6장): 받침과 같은 칸에 놓고 margin으로 자리를 잡아, 글이 길면 묶음이 늘어난다. */
function NoteView({ note }: { note: Note }) {
  return (
    <div
      className="note"
      data-note-id={note.id}
      style={{
        marginLeft: px(note.box.x),
        marginTop: px(note.box.y),
        width: px(note.box.w),
        minHeight: px(note.box.h),
        fontSize: px(note.size),
        color: note.color,
        textAlign: note.align,
        ...(note.color.toUpperCase() === LIGHT_TEXT ? { textShadow: DARK_SHADOW } : {}),
      }}
    >
      {note.text}
    </div>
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
  const looks = looksOf(block);
  const floating = floatingOf(block);
  // 그리는 차례: 떠 있지 않은 사진 먼저, 떠 있는 사진 나중(둘 다 items 차례). 나중에 그린 사진이 위에 온다.
  const order = [...block.items.keys()].sort((a, b) => Number(floating[a]) - Number(floating[b]) || a - b);
  const notes = block.notes ?? [];
  const hasNotes = notes.length > 0;
  return (
    <section data-block-id={block.id} data-block-type="photos">
      <div className={hasNotes ? 'photos has-notes' : 'photos'} style={hasNotes ? { width: px(width) } : { width: px(width), height: px(layout.height) }}>
        {hasNotes && <div className="photos-base" style={{ height: px(layout.height) }} />}
        {order.map((i) => <FigureView key={block.items[i]!.id} item={block.items[i]!} rect={layout.rects[i]!} look={looks[i]!} width={width} ctx={ctx} />)}
        {notes.map((n) => <NoteView key={n.id} note={n} />)}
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

/** 빈 자리 칸의 높이(폭 1200 기준 px, 설계 6.3): 사진 자리, 연속 컷 자리. */
const BLANK_HEIGHT = { photos: 360, sequence: 240 } as const;

/**
 * 빈 자리(설계 6.3): 채울 것을 알리는 점선 칸. 자리의 이름(blankName: 안내, 없으면 배치 이름 또는 "연속 컷"), 제목 글(있으면), 할 일,
 * 사진 자리는 배치 이름. 안내가 비어 배치 이름이 안내 자리에 오면 배치 이름을 두 번 쓰지 않는다.
 * 제목은 색·크기와 상관없이 칸의 글자색으로 쓴다(흰 제목도 보이게). 내보내기는 이 블록을 찍지 않는다(설계 6.3).
 */
function BlankView({ block, width }: { block: BlankBlock; width: number }) {
  const photos = block.want === 'photos';
  return (
    <section className="blank" data-block-id={block.id} data-block-type="blank">
      <div className="blank-box" style={{ height: px(scaled(BLANK_HEIGHT[block.want], width)) }}>
        <div className="blank-hint">{blankName(block)}</div>
        {block.title && <div className="blank-title">{block.title.text}</div>}
        <div className="blank-do">{photos ? '사진을 끌어 놓으세요' : '눌러서 영상을 고르세요'}</div>
        {photos && block.hint !== '' && <div className="blank-layout">{LAYOUT_NAMES[block.layout]}</div>}
      </div>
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
    case 'blank':
      return <BlankView block={block} width={width} />;
  }
}

export function StoryView({ story, ctx }: { story: Story; ctx: RenderCtx }): React.JSX.Element {
  return (
    <div className="story" style={{ width: px(story.width) }}>
      {story.blocks.map((b) => <BlockView key={b.id} block={b} width={story.width} ctx={ctx} />)}
    </div>
  );
}
