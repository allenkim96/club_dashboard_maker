import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { Command } from '../core/commands';
import type { AssetInfo } from '../core/library';
import type { Label, LayoutKind, Overlay, PhotoItem, PhotosBlock, Story, TextBlock } from '../core/types';
import { effectiveLayout } from './FocusDrag';
import { findSelection, type Selection } from './StoryPane';

const LAYOUTS: { id: LayoutKind; name: string }[] = [
  { id: 'auto', name: '자동' },
  { id: 'row', name: '한 줄' },
  { id: 'column', name: '쌓기' },
  { id: 'bigTop', name: '큰 사진+아래' },
  { id: 'grid', name: '격자' },
  { id: 'half', name: '절반' },
];
const LAYOUT_NAME = Object.fromEntries(LAYOUTS.map((l) => [l.id, l.name])) as Record<LayoutKind, string>;

const TITLE_COLORS = [
  { value: 'auto', name: '자동' },
  { value: '#FFFFFF', name: '흰색' },
  { value: '#111111', name: '검정' },
  { value: '#F2792B', name: '주황' },
];
const LABEL_COLORS = [
  { value: '#F2792B', name: '주황' },
  { value: '#FFFFFF', name: '흰색' },
  { value: '#111111', name: '검정' },
];
const TITLE_SIZE = { min: 20, max: 80, initial: 34 };
const LABEL_SIZE = { min: 20, max: 96 };
const TILT = { min: -45, max: 45 };
/** 새 자유 글자: types.ts의 Label 주석에 적힌 기본값, 사진 가운데 */
const NEW_LABEL: Omit<Label, 'id'> = { text: '글자', x: 0.5, y: 0.5, rotate: -12, color: '#F2792B', size: 34 };
const PENDING_FORGET_MS = 1000;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 제목 앞에 '이름 : '을 붙인다. 이미 회원 이름으로 시작하면 그 앞말을 바꾼다. */
export function withMember(text: string, member: string, members: string[]): string {
  const names = [...members].filter((m) => m !== '').sort((a, b) => b.length - a.length).map(escapeRe);
  const rest = names.length > 0 ? text.replace(new RegExp(`^(?:${names.join('|')}) :(?: |$)`), '') : text;
  return `${member} : ${rest}`;
}

/** 입력 중인 글. 문서 값이 바뀌면 따라가고, 같은 글을 두 번 보내지 않는다. */
function useDraft(value: string, onCommit: (text: string) => boolean | void) {
  const [draft, setDraft] = useState(value);
  const sent = useRef(value);
  useEffect(() => {
    setDraft(value);
    sent.current = value;
  }, [value]);
  const commit = (text: string) => {
    if (text === sent.current) return;
    if (onCommit(text) === false) {
      setDraft(value);
      return;
    }
    sent.current = text;
  };
  return { draft, setDraft, commit, reset: () => setDraft(value) };
}

/** 끄는 동안은 미리 보기만, 놓을 때(포인터·키를 뗄 때) 한 번 보낸다. */
function Slider(props: {
  label: string;
  min: number;
  max: number;
  value: number;
  unit: string;
  onPreview(v: number | null): void;
  onCommit(v: number): void;
}): React.JSX.Element {
  const id = useId();
  const [v, setV] = useState(props.value);
  const latest = useRef(props.value);
  const sent = useRef(props.value);
  useEffect(() => {
    setV(props.value);
    latest.current = props.value;
    sent.current = props.value;
  }, [props.value]);
  const release = () => {
    const x = latest.current;
    if (x === sent.current) {
      props.onPreview(null);
      return;
    }
    sent.current = x;
    props.onCommit(x);
  };
  return (
    <div className="insp-row">
      <label className="insp-label" htmlFor={id}>{props.label}</label>
      <input
        id={id}
        className="insp-range"
        type="range"
        min={props.min}
        max={props.max}
        step={1}
        value={v}
        onChange={(e) => {
          const x = Number(e.target.value);
          latest.current = x;
          setV(x);
          props.onPreview(x);
        }}
        onPointerUp={release}
        onKeyUp={release}
        onBlur={release}
      />
      <output className="insp-value num" htmlFor={id}>
        {v}
        {props.unit}
      </output>
    </div>
  );
}

function Swatches(props: {
  label: string;
  options: { value: string; name: string }[];
  value: string | null;
  onPick(v: string): void;
}): React.JSX.Element {
  return (
    <div className="insp-stack">
      <span className="insp-label" aria-hidden="true">색</span>
      <div className="swatches" role="group" aria-label={props.label}>
        {props.options.map((o) => (
          <button
            key={o.value}
            type="button"
            className="swatch"
            aria-pressed={props.value === o.value}
            onClick={() => {
              if (props.value !== o.value) props.onPick(o.value);
            }}
          >
            <span className={`swatch-chip${o.value === 'auto' ? ' is-auto' : ''}`} style={o.value === 'auto' ? undefined : { background: o.value }} aria-hidden="true" />
            {o.name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** 묶음 제목과 사진 제목: 글, 회원 이름 붙이기, 색, 크기. */
function OverlayFields(props: {
  legend: '묶음 제목' | '사진 제목';
  overlay: Overlay | undefined;
  members: string[];
  onCommit(title: Overlay | null): void;
  onPreview(title: Overlay | null): void;
}): React.JSX.Element {
  const { overlay, members } = props;
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const text = useDraft(overlay?.text ?? '', (t) => {
    if (t.trim() === '') {
      if (overlay) props.onCommit(null);
      else return false;
      return;
    }
    props.onCommit({ text: t, color: overlay?.color ?? 'auto', size: overlay?.size ?? TITLE_SIZE.initial });
  });

  function pickMember(member: string) {
    if (member === '') return;
    const next = withMember(text.draft, member, members);
    text.setDraft(next);
    text.commit(next);
    const el = field.current;
    if (el) {
      el.focus();
      requestAnimationFrame(() => el.setSelectionRange(next.length, next.length));
    }
  }

  return (
    <div className="insp-group" role="group" aria-label={`${props.legend} 설정`}>
      <label className="insp-field-label" htmlFor={id}>{props.legend}</label>
      <input
        id={id}
        ref={field}
        className="input insp-input"
        type="text"
        value={text.draft}
        placeholder="사진 왼쪽 위에 얹을 제목"
        onChange={(e) => text.setDraft(e.target.value)}
        onBlur={() => text.commit(text.draft)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            text.commit(text.draft);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            text.reset();
          }
        }}
      />
      {members.length > 0 ? (
        <select className="input insp-select" aria-label="회원 이름 붙이기" value="" onChange={(e) => pickMember(e.target.value)}>
          <option value="">회원 이름 붙이기</option>
          {members.map((m) => (
            <option key={m} value={m}>{m}</option>
          ))}
        </select>
      ) : (
        <p className="insp-note">설정에서 회원 이름을 넣으면 여기에서 골라 붙입니다.</p>
      )}
      {/* 색과 크기는 제목이 생긴 뒤에 고른다 */}
      {overlay && (
        <>
          <Swatches
            label={`${props.legend} 색`}
            options={TITLE_COLORS}
            value={overlay.color}
            onPick={(color) => props.onCommit({ ...overlay, color })}
          />
          <Slider
            label="크기"
            min={TITLE_SIZE.min}
            max={TITLE_SIZE.max}
            value={overlay.size}
            unit="px"
            onPreview={(size) => props.onPreview(size !== null ? { ...overlay, size } : null)}
            onCommit={(size) => props.onCommit({ ...overlay, size })}
          />
        </>
      )}
    </div>
  );
}

function LayoutIcon({ kind }: { kind: LayoutKind }): React.JSX.Element {
  const r = (x: number, y: number, w: number, h: number) => <rect key={`${x}-${y}`} x={x} y={y} width={w} height={h} rx={1} />;
  const shapes: Record<LayoutKind, React.JSX.Element[]> = {
    auto: [r(1, 1, 28, 20)],
    row: [r(1, 4, 13, 14), r(16, 4, 13, 14)],
    column: [r(6, 1, 18, 9), r(6, 12, 18, 9)],
    bigTop: [r(1, 1, 28, 12), r(1, 15, 13, 6), r(16, 15, 13, 6)],
    grid: [r(1, 1, 13, 9), r(16, 1, 13, 9), r(1, 12, 13, 9), r(16, 12, 13, 9)],
    half: [r(1, 1, 13, 20)],
  };
  return (
    <svg className={`layout-icon${kind === 'auto' ? ' is-auto' : ''}`} viewBox="0 0 30 22" width="30" height="22" aria-hidden="true">
      {shapes[kind]}
    </svg>
  );
}

function Section(props: { title: string; note?: string; children?: React.ReactNode }): React.JSX.Element {
  const id = useId();
  return (
    <section className="insp-section" aria-labelledby={id}>
      <h2 id={id} className="insp-title">{props.title}</h2>
      {props.note && <p className="insp-note">{props.note}</p>}
      {props.children}
    </section>
  );
}

function DeleteButton(props: { name: string; onClick(): void }): React.JSX.Element {
  return (
    <div className="insp-delete">
      <button type="button" className="btn btn-delete" onClick={props.onClick}>{props.name}</button>
      <p className="insp-note">Delete 키로도 지웁니다.</p>
    </div>
  );
}

type Ctx = {
  run(cmd: Command): void;
  preview(cmd: Command | null): void;
  members: string[];
  assets?: Map<string, AssetInfo>;
};

function BundleFields({ block, c }: { block: PhotosBlock; c: Ctx }): React.JSX.Element {
  const resolved = c.assets ? effectiveLayout(block, c.assets) : null;
  return (
    <>
      <div className="insp-group">
        <span className="insp-field-label" aria-hidden="true">배치</span>
        <div className="layout-picker" role="group" aria-label="배치">
          {LAYOUTS.map((l) => (
            <button
              key={l.id}
              type="button"
              className="layout-btn"
              aria-pressed={block.layout === l.id}
              onClick={() => block.layout !== l.id && c.run({ type: 'setLayout', blockId: block.id, layout: l.id })}
            >
              <LayoutIcon kind={l.id} />
              <span>{l.name}</span>
            </button>
          ))}
        </div>
        {block.layout === 'auto' && resolved && <p className="insp-note">자동은 지금 {LAYOUT_NAME[resolved]}로 놓입니다.</p>}
      </div>
      <OverlayFields
        key={`${block.id}-title`}
        legend="묶음 제목"
        overlay={block.title}
        members={c.members}
        onCommit={(title) => c.run({ type: 'setTitle', blockId: block.id, title })}
        onPreview={(title) => c.preview(title && { type: 'setTitle', blockId: block.id, title })}
      />
      {block.title && (
        <div className="insp-group">
          <button type="button" className="btn btn-quiet" onClick={() => c.run({ type: 'titleToText', blockId: block.id })}>
            글로 내리기
          </button>
          <p className="insp-note">제목이 사진 바로 아래 글이 됩니다.</p>
        </div>
      )}
    </>
  );
}

function LabelFields(props: { block: PhotosBlock; item: PhotoItem; label: Label; c: Ctx; autoSelect: boolean; onAutoSelected(): void }): React.JSX.Element {
  const { block, item, label, c } = props;
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const ids = { blockId: block.id, itemId: item.id, labelId: label.id };
  const update = (patch: Partial<Omit<Label, 'id'>>) => c.run({ type: 'updateLabel', ...ids, patch });
  const show = (patch: Partial<Omit<Label, 'id'>> | null) => c.preview(patch && { type: 'updateLabel', ...ids, patch });
  // 빈 글자는 받지 않는다(지우려면 "글자 지우기").
  const text = useDraft(label.text, (t) => (t.trim() === '' ? false : update({ text: t })));

  useLayoutEffect(() => {
    if (!props.autoSelect || !field.current) return;
    field.current.focus();
    field.current.select();
    props.onAutoSelected();
  }, [props.autoSelect]);

  return (
    <>
      <div className="insp-group">
        <label className="insp-field-label" htmlFor={id}>글자 내용</label>
        <input
          id={id}
          ref={field}
          className="input insp-input"
          type="text"
          value={text.draft}
          onChange={(e) => text.setDraft(e.target.value)}
          onBlur={() => text.commit(text.draft)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              text.commit(text.draft);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              text.reset();
            }
          }}
        />
      </div>
      <div className="insp-group">
        <Swatches label="글자 색" options={LABEL_COLORS} value={label.color.toUpperCase()} onPick={(color) => update({ color })} />
        <Slider label="크기" min={LABEL_SIZE.min} max={LABEL_SIZE.max} value={label.size} unit="px" onPreview={(size) => show(size === null ? null : { size })} onCommit={(size) => update({ size })} />
        <Slider label="기울기" min={TILT.min} max={TILT.max} value={label.rotate} unit="°" onPreview={(rotate) => show(rotate === null ? null : { rotate })} onCommit={(rotate) => update({ rotate })} />
      </div>
    </>
  );
}

/**
 * 오른쪽 설정 칸: 고른 블록·사진·자유 글자의 설정. 바꾸는 일은 모두 명령 하나(되돌리기 한 번)다.
 * 글 입력은 칸을 떠나거나 Enter를 누를 때, 밀대는 놓을 때 보낸다.
 */
export function Inspector(props: {
  story: Story;
  selected: Selection;
  members: string[];
  run(cmd: Command): Promise<void>;
  /** "글자 추가" 뒤 새 글자를 고르는 데 쓴다 */
  onSelect?(s: Selection): void;
  /** 밀대를 끄는 동안의 값(종이에 얹어 보여 준다). 답이 오면 null. */
  onPreview?(cmd: Command | null): void;
  /** '자동' 배치가 지금 무엇으로 풀리는지 알리는 데 쓴다 */
  assets?: Map<string, AssetInfo>;
}): React.JSX.Element {
  const { story, selected, run, onSelect, onPreview } = props;
  const [focusLabel, setFocusLabel] = useState<string | null>(null);
  const pendingAdd = useRef<{ blockId: string; itemId: string; before: Set<string> } | null>(null);

  // 새 글자가 문서에 생기면 그 글자를 고르고 글 칸을 연다.
  useEffect(() => {
    const p = pendingAdd.current;
    if (!p) return;
    const item = findSelection(story, { blockId: p.blockId, itemId: p.itemId })?.item;
    if (!item) {
      pendingAdd.current = null;
      return;
    }
    const fresh = item.labels.find((l) => !p.before.has(l.id));
    if (!fresh) return;
    pendingAdd.current = null;
    setFocusLabel(fresh.id);
    onSelect?.({ blockId: p.blockId, itemId: p.itemId, labelId: fresh.id });
  }, [story, onSelect]);

  const c: Ctx = {
    run: (cmd) => {
      void run(cmd).then(() => onPreview?.(null));
    },
    preview: (cmd) => onPreview?.(cmd),
    members: props.members,
    assets: props.assets,
  };

  const found = findSelection(story, selected);
  if (!found || !selected) {
    return (
      <div className="inspector">
        <p className="placeholder">블록을 고르면 여기에서 설정을 바꿉니다.</p>
      </div>
    );
  }
  const key = `${selected.blockId}/${selected.itemId ?? ''}/${selected.labelId ?? ''}`;
  const { block, item, label } = found;

  if (block.type === 'text') {
    const index = story.blocks.indexOf(block);
    const prev = story.blocks[index - 1];
    const canLift = prev?.type === 'photos' && !prev.title;
    return (
      <div className="inspector" key={key}>
        <Section title="글" note="두 번 눌러 그 자리에서 고칩니다.">
          {canLift && <TextActions block={block} c={c} />}
        </Section>
        <DeleteButton name="글 지우기" onClick={() => c.run({ type: 'removeBlock', blockId: block.id })} />
      </div>
    );
  }

  if (block.type === 'sequence') {
    // 연속 컷은 아직 블록 제목과 지우기만 고친다(컷 고르기 화면은 다른 작업이다).
    return (
      <div className="inspector" key={key}>
        <Section title="연속 컷" note={`컷 ${block.cuts.length}개`}>
          <OverlayFields
            key={`${block.id}-title`}
            legend="묶음 제목"
            overlay={block.title}
            members={c.members}
            onCommit={(title) => c.run({ type: 'setTitle', blockId: block.id, title })}
            onPreview={(title) => c.preview(title && { type: 'setTitle', blockId: block.id, title })}
          />
        </Section>
        <DeleteButton name="연속 컷 지우기" onClick={() => c.run({ type: 'removeBlock', blockId: block.id })} />
      </div>
    );
  }

  const photos = block;
  const grid = props.assets ? effectiveLayout(photos, props.assets) === 'grid' : photos.layout === 'grid';

  if (item && label) {
    return (
      <div className="inspector" key={key}>
        <Section title="자유 글자" note="사진 위에서 끌어 옮기고, 화살표 키로 조금씩 옮깁니다(Shift는 크게).">
          <LabelFields block={photos} item={item} label={label} c={c} autoSelect={focusLabel === label.id} onAutoSelected={() => setFocusLabel(null)} />
        </Section>
        <DeleteButton name="글자 지우기" onClick={() => c.run({ type: 'removeLabel', blockId: photos.id, itemId: item.id, labelId: label.id })} />
      </div>
    );
  }

  if (item) {
    const n = photos.items.indexOf(item) + 1;
    return (
      <div className="inspector" key={key}>
        <Section title="사진" note={`묶음의 ${n}번째 사진${grid ? '. 끌면 보이는 부분이 옮겨집니다.' : ''}`}>
          <OverlayFields
            legend="사진 제목"
            overlay={item.title}
            members={props.members}
            onCommit={(title) => c.run({ type: 'setTitle', blockId: photos.id, itemId: item.id, title })}
            onPreview={(title) => c.preview(title && { type: 'setTitle', blockId: photos.id, itemId: item.id, title })}
          />
          <div className="insp-group">
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => {
                pendingAdd.current = { blockId: photos.id, itemId: item.id, before: new Set(item.labels.map((l) => l.id)) };
                const mine = pendingAdd.current;
                void run({ type: 'addLabel', blockId: photos.id, itemId: item.id, label: NEW_LABEL }).then(() => {
                  setTimeout(() => {
                    if (pendingAdd.current === mine) pendingAdd.current = null;
                  }, PENDING_FORGET_MS);
                });
              }}
            >
              글자 추가
            </button>
            <p className="insp-note">사진 가운데에 기울인 주황 글자를 얹습니다.</p>
          </div>
        </Section>
        <Section title="사진 묶음" note={`사진 ${photos.items.length}장`}>
          <BundleFields block={photos} c={c} />
        </Section>
        <DeleteButton name="사진 지우기" onClick={() => c.run({ type: 'removePhoto', blockId: photos.id, itemId: item.id })} />
      </div>
    );
  }

  return (
    <div className="inspector" key={key}>
      <Section title="사진 묶음" note={`사진 ${photos.items.length}장`}>
        <BundleFields block={photos} c={c} />
      </Section>
      <DeleteButton name="묶음 지우기" onClick={() => c.run({ type: 'removeBlock', blockId: photos.id })} />
    </div>
  );
}

function TextActions({ block, c }: { block: TextBlock; c: Ctx }): React.JSX.Element {
  return (
    <div className="insp-group">
      <button type="button" className="btn btn-quiet" onClick={() => c.run({ type: 'textToTitle', blockId: block.id })}>
        사진 위에 얹기
      </button>
      <p className="insp-note">첫 문단이 바로 위 사진 묶음의 제목이 됩니다.</p>
    </div>
  );
}
