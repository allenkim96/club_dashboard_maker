import type { CSSProperties } from 'react';
import { computeLayout, type Rect } from '../core/layout';
import type { AssetInfo } from '../core/library';
import type { AssetRef, Block, Label, Overlay, PhotoItem, PhotosBlock, SequenceBlock, Story } from '../core/types';

export type RenderCtx = {
  assets: Map<string, AssetInfo>; // key = `${root}:${path}`
  urlFor(ref: AssetRef): string; // 화면은 1600 축소 이미지 주소, 내보내기는 원본 주소
  logoUrl: string | null;
};

const TITLE_MARGIN = 16;
const DARK_TEXT = '#111111';
const LIGHT_TEXT = '#FFFFFF';
const MISSING_ASPECT = 4 / 3;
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

function aspectOf(src: AssetRef, ctx: RenderCtx): number {
  const a = ctx.assets.get(assetKey(src));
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

/** 찾을 수 없는 사진·컷 자리의 글: 파일 이름과 안내. */
function MissingText({ src }: { src: AssetRef }) {
  return (
    <>
      <div className="missing-name">{src.path.split('/').pop() ?? src.path}</div>
      <div>사진을 찾을 수 없습니다</div>
    </>
  );
}

const boxStyle = (rect: Rect): CSSProperties => ({ left: px(rect.x), top: px(rect.y), width: px(rect.w), height: px(rect.h) });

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
  return (
    <figure data-item-id={item.id} style={box}>
      <img
        src={ctx.urlFor(item.src)}
        alt=""
        draggable={false}
        style={{ objectPosition: `${item.focus.x * 100}% ${item.focus.y * 100}%` }}
      />
      {overlays}
    </figure>
  );
}

function PhotosView({ block, width, ctx }: { block: PhotosBlock; width: number; ctx: RenderCtx }) {
  const layout = computeLayout(block.items.map((i) => aspectOf(i.src, ctx)), block.layout, width);
  const topLumas: number[] = [];
  block.items.forEach((item, i) => {
    const luma = ctx.assets.get(assetKey(item.src))?.topLuma;
    if (layout.rects[i]!.y === 0 && luma != null) topLumas.push(luma);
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
  const layout = computeLayout(block.cuts.map((c) => aspectOf(c.src, ctx)), 'row', width);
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
  }
}

export function StoryView({ story, ctx }: { story: Story; ctx: RenderCtx }): React.JSX.Element {
  return (
    <div className="story" style={{ width: px(story.width) }}>
      {story.blocks.map((b) => <BlockView key={b.id} block={b} width={story.width} ctx={ctx} />)}
    </div>
  );
}
