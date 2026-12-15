import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Command } from '../core/commands';
import type { AssetInfo } from '../core/library';
import { LAYOUT_NAMES } from '../core/layout';
import type { AssetRef, BlankBlock, GifBlock, Label, LayoutKind, Note, PhotoItem, PhotosBlock, SequenceBlock, Story } from '../core/types';
import { NOTE_COLORS, NOTE_SIZE } from '../core/notes';
import { isFree, safeAspect, turnedAspect } from '../core/place';
import { assetKey } from '../render/StoryView';
import { aspectList, bundleState, canTidy, orderStep } from './bundle';
import { LABEL_COLORS, LABEL_SIZE, NEW_LABEL, NOTE_SIZE_STEPS, useDraft } from './fields';
import { Icon } from './Icon';
import { LayoutPanel, portraitNote } from './LayoutPanel';
import { findSelection, type Selection } from './StoryPane';
import { SizePicker, Swatches, TitlePanel } from './TitlePanel';

const NO_VIDEO = '이 컷을 뽑은 영상을 찾을 수 없습니다.';
const NO_GIF_VIDEO = '이 움짤을 만든 영상을 찾을 수 없습니다.';
const SPEEDS = [{ speed: 1, name: '보통 속도' }, { speed: 0.5, name: '느리게' }] as const;

const NO_ASSETS = new Map<string, AssetInfo>();
const ALIGNS = [{ value: 'left', name: '왼쪽' }, { value: 'center', name: '가운데' }] as const;
/** 자리 다시 잡기 알림이 떠 있는 시간 */
const AGAIN_MS = 4000;
export const AGAIN = '자리를 다시 잡았습니다. 되돌리려면 Ctrl+Z';

const Sep = () => <span className="bar-sep" aria-hidden="true" />;

function Trash(props: { name: string; onClick(): void }): React.JSX.Element {
  return (
    <button type="button" className="icon-btn is-danger" aria-label={props.name} title={`${props.name} (Delete)`} onClick={props.onClick}>
      <Icon name="trash" />
    </button>
  );
}

function LabelFields(props: { label: Label; autoSelect: boolean; onAutoSelected(): void; update(patch: Partial<Omit<Label, 'id'>>): void }): React.JSX.Element {
  const { label, update } = props;
  const field = useRef<HTMLInputElement>(null);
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
      <input
        ref={field}
        className="field label-input"
        type="text"
        aria-label="글자 내용"
        value={text.draft}
        onChange={(e) => text.setDraft(e.target.value)}
        onBlur={() => text.commit(text.draft)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            text.commit(text.draft);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            text.reset();
            field.current?.blur();
          }
        }}
      />
      <Sep />
      <Swatches label="글자 색" options={LABEL_COLORS} value={label.color.toUpperCase()} onPick={(color) => update({ color })} />
      <Sep />
      <SizePicker label="글자 크기" value={label.size} range={LABEL_SIZE} onPick={(size) => update({ size })} />
    </>
  );
}

const ZOOM = { min: 1, max: 4, step: 0.1 } as const;

/**
 * 자르기 띠(설계 9.5): 축소, 밀대, 확대, 배율 글자, 처음으로, 완료. 밀대는 끄는 동안 미리 보이고 놓을 때 한 번 보낸다.
 * 밀대에 초점이 있을 때의 키는 브라우저에 맡기지 않는다(한 칸마다 input·change가 와 명령이 하나씩 간다): onKey가 다른 자르기 키처럼 모은다.
 * 밀대의 눈금은 1·2·3·4배 자리다(app.css의 .crop-zoom).
 */
function CropBar(props: {
  zoom: number;
  onZoom(zoom: number, commit: boolean): void;
  /** 밀대 위의 키. 맡았으면 true(브라우저의 기본 동작을 막는다) */
  onKey(key: string): boolean;
  onReset(): void;
  onDone(): void;
}): React.JSX.Element {
  const slider = useRef<HTMLInputElement>(null);
  const sliding = useRef(false);
  const { zoom } = props;
  const latest = useRef(props);
  latest.current = props;

  /** 밀대를 놓았다(포인터를 떼거나 브라우저가 놓을 때의 change를 낸다). 끄는 중이 아니었으면 아무것도 하지 않는다. */
  const release = () => {
    if (!sliding.current || !slider.current) return;
    sliding.current = false;
    latest.current.onZoom(Number(slider.current.value), true);
  };
  // React의 onChange는 input마다 온다. 놓을 때의 change는 따로 듣는다.
  useEffect(() => {
    const el = slider.current;
    el?.addEventListener('change', release);
    return () => el?.removeEventListener('change', release);
  }, []);

  const step = (sign: 1 | -1) => props.onZoom(zoom + sign * ZOOM.step, true); // 반올림은 받는 쪽(cleanZoom)이 한다
  const fill = (Math.min(ZOOM.max, Math.max(ZOOM.min, zoom)) - ZOOM.min) / (ZOOM.max - ZOOM.min);
  return (
    <>
      <button type="button" className="icon-btn" aria-label="축소" title="축소 (−)" disabled={zoom <= ZOOM.min} onClick={() => step(-1)}>
        <Icon name="minus" size={16} />
      </button>
      <span className="crop-zoom" style={{ '--fill': fill } as React.CSSProperties}>
        <input
          ref={slider}
          type="range"
          className="crop-slider"
          aria-label="확대"
          aria-valuetext={`${zoom.toFixed(1)}배`}
          min={ZOOM.min}
          max={ZOOM.max}
          step={0.01}
          value={zoom}
          onChange={(e) => {
            sliding.current = true;
            props.onZoom(Number(e.currentTarget.value), false);
          }}
          onPointerUp={release}
          onKeyDown={(e) => {
            // 밀대에 초점이 있어도 Esc·Enter는 자르기에서 나간다
            if (e.key === 'Escape' || e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              release();
              props.onDone();
              return;
            }
            // Ctrl·⌘과 함께면 종이 배율의 키다. Alt는 브라우저의 것
            if (e.altKey || e.ctrlKey || e.metaKey) return;
            if (props.onKey(e.key)) e.preventDefault();
          }}
        />
      </span>
      <button type="button" className="icon-btn" aria-label="확대" title="확대 (+)" disabled={zoom >= ZOOM.max} onClick={() => step(1)}>
        <Icon name="plus" size={16} />
      </button>
      <output className="crop-value num">{`${zoom.toFixed(1)}배`}</output>
      <Sep />
      <button type="button" className="bar-btn" title="1배, 가운데 (0)" onClick={props.onReset}>
        처음으로
      </button>
      <Sep />
      <button type="button" className="bar-btn is-done" title="완료 (Enter)" onClick={props.onDone}>
        <Icon name="check" size={16} />
        완료
      </button>
    </>
  );
}

/**
 * 고른 것 위에 뜨는 도구 띠. 고른 것(사진 묶음, 사진 한 장, 자유 글자, 글, 연속 컷, 움짤)에 따라 내용이 달라진다.
 * 바꾸는 일은 모두 명령 하나(되돌리기 한 번)다. 자리는 부르는 쪽(StoryPane)이 정한다.
 */
export function Toolbar(props: {
  story: Story;
  selected: Selection;
  members: string[];
  run(cmd: Command): Promise<unknown> | void;
  /** "글자 추가" 뒤 새 글자를, `묶음`으로 묶음을 고르는 데 쓴다 */
  onSelect?(s: Selection): void;
  /** '자동' 배치가 지금 무엇으로 풀리는지 알리는 데 쓴다 */
  assets?: Map<string, AssetInfo>;
  /** 글 블록의 `글 고치기` */
  onEditText?(blockId: string): void;
  /** 사진 묶음 띠의 `글 상자`: 그 묶음의 새 글 상자 자리에 입력 칸을 연다(명령은 넣을 때 간다) */
  onAddNote?(blockId: string): void;
  /** 글 상자 띠의 `글 고치기` */
  onEditNote?(blockId: string, noteId: string): void;
  /** 연속 컷 블록의 `컷 바꾸기`: 그 블록과, 자료 목록에서 찾은 그 영상 */
  onChangeCuts?(block: SequenceBlock, video: AssetInfo): void;
  /** 움짤 블록의 `구간 바꾸기`: 그 블록과, 자료 목록에서 찾은 그 영상 */
  onChangeGif?(block: GifBlock, video: AssetInfo): void;
  /** 움짤 블록의 속도 단추: 같은 구간을 그 속도로 다시 만든다. 도는 동안과 실패는 아래 두 값으로 알려 준다. */
  onGifSpeed?(block: GifBlock, speed: 1 | 0.5): void;
  /** 다시 만드는 중인 움짤 블록(id): 그 블록의 구간·속도 단추를 끈다 */
  remakingGifs?: ReadonlySet<string>;
  /** 다시 만들지 못한 움짤 블록(id)과 화면에 보일 문장 */
  gifErrors?: ReadonlyMap<string, string>;
  /** 이 블록(id)을 고른 채로 띠가 열리면 `제목` 판도 연다(연속 컷을 막 넣었을 때) */
  openTitleFor?: string | null;
  /** 이 사진(`블록 id/사진 id`)을 고른 채로 띠가 열리면 이름 판을 연다(동그라미 얼굴 카드의 "이름 넣기": 회원 이름 딱지가 바로 아래에 있다) */
  openNameFor?: string | null;
  /** 자르기 상태인 사진과 지금 보이는 확대. 그 사진이 골라져 있으면 띠가 자르기 도구가 된다 */
  crop?: { itemId: string; zoom: number } | null;
  /** 사진 띠의 `자르기`(그 사진 id. 키로 눌렀으면 fromKeys), 자르기 띠의 `완료`(null) */
  onCrop?(itemId: string | null, fromKeys?: boolean): void;
  /** 자르기 띠의 밀대(포인터로 끄는 동안 commit false, 놓을 때 true)와 축소·확대 단추(true) */
  onZoom?(zoom: number, commit: boolean): void;
  /** 밀대에 초점이 있을 때의 키(화살표, PageUp·PageDown, Home·End, `+` `−` `0`). 맡았으면 true */
  onCropKey?(key: string): boolean;
  /** 자르기 띠의 `처음으로`: 1배, 가운데 */
  onResetCrop?(): void;
  /** 사진 띠의 `바꾸기`(왼쪽 자료 칸의 사진으로 바꾼다)와, 바꿀 사진을 고르는 중인지 */
  onReplace?(): void;
  replacing?: boolean;
  /** 배치 고르기 판의 작은 그림에 쓰는 사진 주소(편집 화면과 같은 주소라 이미 받은 그림을 쓴다) */
  urlFor?(ref: AssetRef): string;
}): React.JSX.Element | null {
  const { story, selected, onSelect } = props;
  const run = (cmd: Command) => void props.run(cmd);
  const [panel, setPanel] = useState<'text' | 'members' | 'layout' | null>(null);
  const [focusLabel, setFocusLabel] = useState<string | null>(null);
  const pendingAdd = useRef<{ blockId: string; itemId: string; before: Set<string> } | null>(null);
  const titleButton = useRef<HTMLButtonElement>(null);
  const layoutButton = useRef<HTMLButtonElement>(null);
  const assetMap = props.assets ?? NO_ASSETS;
  // 배치를 고른 뒤 띠 끝에 4초 동안 보이는 알림(직접 놓은 묶음의 되돌리기, 파노라마 띠의 세로 사진)
  const [again, setAgain] = useState<string | null>(null);
  const againTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const announceAgain = (text: string) => {
    clearTimeout(againTimer.current);
    setAgain(text);
    againTimer.current = setTimeout(() => setAgain(null), AGAIN_MS);
  };
  useEffect(() => () => clearTimeout(againTimer.current), []);
  const key = selected ? `${selected.blockId}/${selected.itemId ?? ''}/${selected.labelId ?? ''}/${selected.noteId ?? ''}` : '';
  const openTitle = selected !== null && selected.itemId === undefined && props.openTitleFor === selected.blockId;
  const openName = selected?.itemId !== undefined && selected.labelId === undefined && props.openNameFor === `${selected.blockId}/${selected.itemId}`;

  // 다른 것을 고르면 판을 닫는다(막 넣은 연속 컷이면 제목 판을, 얼굴 카드의 이름 넣기면 이름 판을 연다: 이름 칸에 초점, 아래에 회원 이름).
  useEffect(() => {
    setPanel(openTitle || openName ? 'text' : null);
    clearTimeout(againTimer.current);
    setAgain(null);
  }, [key, openTitle, openName]);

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

  const found = findSelection(story, selected);
  if (!found || !selected) return null;
  const { block, item, label, note } = found;
  // 빈 연속 컷 자리에는 띠가 없다: 옮기기·빼기는 블록 손잡이와 키(Alt+↑/↓, Delete)로, 채우기는 영상 고르기로 한다
  if (block.type === 'blank' && block.want === 'sequence') return null;

  const closePanel = () => {
    const was = panel;
    setPanel(null);
    (was === 'layout' ? layoutButton : titleButton).current?.focus();
  };
  const titleButtons = (
    <>
      <button ref={titleButton} type="button" className="bar-btn" aria-expanded={panel === 'text'} onClick={() => setPanel(panel === 'text' ? null : 'text')}>
        <Icon name="title" size={16} />
        제목
      </button>
      <button
        type="button"
        className="bar-btn"
        aria-expanded={panel === 'members'}
        title={props.members.length === 0 ? '설정에서 회원 이름을 넣으면 골라 붙입니다' : '제목 앞에 회원 이름 붙이기'}
        onClick={() => setPanel(panel === 'members' ? null : 'members')}
      >
        <Icon name="user" size={16} />
        회원
      </button>
    </>
  );

  // 블록 제목(사진 묶음, 연속 컷, 빈 사진 자리): 같은 판, 같은 명령. 빈 자리의 제목은 채운 묶음의 제목이 되고, 글로 내리지 않는다.
  const blockTitlePanel = (b: PhotosBlock | SequenceBlock | BlankBlock, focus: 'text' | 'members') => (
    <TitlePanel
      key={`${key}-${focus}`}
      legend="묶음 제목"
      placeholder={b.type === 'sequence' ? '이름 : 한 줄 평' : undefined}
      overlay={b.title}
      members={props.members}
      focus={focus}
      canLower={b.type !== 'blank' && b.title !== undefined}
      onCommit={(title) => run({ type: 'setTitle', blockId: b.id, title })}
      onLower={() => {
        setPanel(null);
        run({ type: 'titleToText', blockId: b.id });
      }}
      onClose={closePanel}
    />
  );

  let name: string;
  let body: React.JSX.Element;
  let panelBody: React.JSX.Element | null = null;

  if (block.type === 'text') {
    const index = story.blocks.indexOf(block);
    const prev = index > 0 ? story.blocks[index - 1] : undefined;
    // 바로 위가 제목 없는 사진 묶음이나 연속 컷일 때(textToTitle이 받는 것과 같다)
    const canRaise = (prev?.type === 'photos' || prev?.type === 'sequence') && !prev.title;
    name = '글 도구';
    body = (
      <>
        {props.onEditText && (
          <button type="button" className="bar-btn" title="글 고치기 (두 번 누르기)" onClick={() => props.onEditText!(block.id)}>
            <Icon name="type" size={16} />
            글 고치기
          </button>
        )}
        {canRaise && (
          <button
            type="button"
            className="bar-btn"
            title={prev?.type === 'sequence' ? '이 글이 위 연속 컷의 제목이 됩니다' : '이 글이 위 사진 묶음의 제목이 됩니다'}
            onClick={() => run({ type: 'textToTitle', blockId: block.id })}
          >
            <Icon name="layers" size={16} />
            사진 위에 얹기
          </button>
        )}
        {(props.onEditText || canRaise) && <Sep />}
        <Trash name="글 지우기" onClick={() => run({ type: 'removeBlock', blockId: block.id })} />
      </>
    );
  } else if (note) {
    // 글 상자(글 상자 설계 8장): 하나마다 명령 하나. 지금 값과 같은 것은 보내지 않는다(빈 되돌리기 단계가 생기지 않게)
    const ids = { blockId: block.id, noteId: note.id };
    const update = (patch: Partial<Omit<Note, 'id'>>) => run({ type: 'updateNote', ...ids, patch });
    name = '글 상자 도구';
    body = (
      <>
        {props.onEditNote && (
          <>
            <button type="button" className="bar-btn" title="글 고치기 (두 번 누르기)" onClick={() => props.onEditNote!(block.id, note.id)}>
              <Icon name="type" size={16} />
              글 고치기
            </button>
            <Sep />
          </>
        )}
        <SizePicker label="글자 크기" number value={note.size} range={NOTE_SIZE} steps={NOTE_SIZE_STEPS} onPick={(size) => update({ size })} />
        <Sep />
        <Swatches label="글자 색" options={NOTE_COLORS} value={note.color.toUpperCase()} onPick={(color) => update({ color })} />
        <Sep />
        <div className="seg" role="group" aria-label="정렬">
          {ALIGNS.map((a) => (
            <button key={a.value} type="button" aria-pressed={note.align === a.value} onClick={() => note.align !== a.value && update({ align: a.value })}>
              {a.name}
            </button>
          ))}
        </div>
        <Sep />
        <Trash name="글 상자 지우기" onClick={() => run({ type: 'removeNote', ...ids })} />
      </>
    );
  } else if (label && item) {
    const ids = { blockId: block.id, itemId: item.id, labelId: label.id };
    name = '글자 도구';
    body = (
      <>
        <LabelFields
          key={label.id}
          label={label}
          autoSelect={focusLabel === label.id}
          onAutoSelected={() => setFocusLabel(null)}
          update={(patch) => run({ type: 'updateLabel', ...ids, patch })}
        />
        <Sep />
        <Trash name="글자 지우기" onClick={() => run({ type: 'removeLabel', ...ids })} />
      </>
    );
  } else if (item && props.crop?.itemId === item.id) {
    name = '자르기 도구';
    body = (
      <CropBar
        zoom={props.crop.zoom}
        onZoom={(z, commit) => props.onZoom?.(z, commit)}
        onKey={(key) => props.onCropKey?.(key) ?? false}
        onReset={() => props.onResetCrop?.()}
        onDone={() => props.onCrop?.(null)}
      />
    );
  } else if (item) {
    const photos = block as PhotosBlock;
    const it: PhotoItem = item;
    // 동그라미 얼굴 카드: 사진 제목이 동그라미 아래 이름이다
    const face = photos.layout === 'circles';
    name = '사진 도구';
    body = (
      <>
        {titleButtons}
        <button
          type="button"
          className="bar-btn"
          onClick={() => {
            pendingAdd.current = { blockId: photos.id, itemId: it.id, before: new Set(it.labels.map((l) => l.id)) };
            run({ type: 'addLabel', blockId: photos.id, itemId: it.id, label: NEW_LABEL });
          }}
        >
          <Icon name="type" size={16} />
          글자 추가
        </button>
        <Sep />
        {props.onReplace && (
          <button type="button" className="bar-btn bar-replace" aria-pressed={props.replacing === true} onClick={props.onReplace}>
            <Icon name="image" size={16} />
            바꾸기
          </button>
        )}
        {props.replacing === true && (
          <span className="bar-status bar-waiting" role="status">
            왼쪽에서 바꿀 사진을 누르세요
          </span>
        )}
        {(props.onReplace || props.replacing === true) && <Sep />}
        {/* detail 0: 마우스가 아니라 키(Enter·Space)로 눌렀다 → 초점이 자르기 띠의 밀대로 간다 */}
        {props.onCrop && (
          <button type="button" className="bar-btn" onClick={(e) => props.onCrop!(it.id, e.detail === 0)}>
            <Icon name="crop" size={16} />
            자르기
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          aria-label="돌리기"
          title="돌리기"
          onClick={() => run({ type: 'turnPhoto', blockId: photos.id, itemId: it.id })}
        >
          <Icon name="rotate" size={17} />
        </button>
        {/* 순서: 보이는 순서로 한 칸. 켜지는 것은 reorderPhoto 명령이 받아 줄 때만이다(같은 규칙: orderStep) */}
        <div className="order-pair" role="group" aria-label="순서">
          {([-1, 1] as const).map((dir) => {
            const step = orderStep(photos, assetMap, story.width, it.id, dir);
            const label = dir < 0 ? '순서 앞으로' : '순서 뒤로';
            return (
              <button
                key={dir}
                type="button"
                className="icon-btn"
                aria-label={label}
                title={step.why}
                aria-disabled={step.move ? undefined : true}
                onClick={() => step.move && run({ type: 'reorderPhoto', blockId: photos.id, itemId: it.id, ...step.move })}
              >
                <Icon name={dir < 0 ? 'chevron-left' : 'chevron'} size={17} />
              </button>
            );
          })}
        </div>
        <Sep />
        <button type="button" className="bar-btn" title="이 사진이 든 묶음의 자리 다시 잡기와 제목" onClick={() => onSelect?.({ blockId: photos.id })}>
          <Icon name="layout-grid" size={16} />
          {bundleState(photos, assetMap)}
        </button>
        <Sep />
        <Trash name="사진 지우기" onClick={() => run({ type: 'removePhoto', blockId: photos.id, itemId: it.id })} />
      </>
    );
    if (panel === 'text' || panel === 'members') {
      panelBody = (
        <TitlePanel
          key={`${key}-${panel}`}
          legend={face ? '이름' : '사진 제목'}
          face={face}
          overlay={it.title}
          members={props.members}
          focus={panel}
          canLower={false}
          onCommit={(title) => run({ type: 'setTitle', blockId: photos.id, itemId: it.id, title })}
          onLower={() => {}}
          onClose={closePanel}
        />
      );
    }
  } else if (block.type === 'sequence') {
    // 배치·초점·글자는 사진 묶음의 것이라 없다. 컷 바꾸기는 이 컷을 뽑은 영상이 자료 목록에 있어야 한다.
    const seq = block;
    const video = props.assets?.get(assetKey(seq.video));
    const source = video?.kind === 'video' ? video : null;
    name = '연속 컷 도구';
    body = (
      <>
        {props.onChangeCuts && (
          <>
            <button
              type="button"
              className="bar-btn"
              aria-disabled={source === null ? true : undefined}
              aria-describedby={source === null ? `${seq.id}-no-video` : undefined}
              title={source === null ? NO_VIDEO : '필름 띠에서 컷을 다시 고릅니다'}
              onClick={() => source !== null && props.onChangeCuts!(seq, source)}
            >
              <Icon name="video" size={16} />
              컷 바꾸기
            </button>
            {source === null && <span id={`${seq.id}-no-video`} className="sr-only">{NO_VIDEO}</span>}
            <Sep />
          </>
        )}
        {titleButtons}
        <Sep />
        <Trash name="연속 컷 지우기" onClick={() => run({ type: 'removeBlock', blockId: block.id })} />
      </>
    );
    if (panel === 'text' || panel === 'members') panelBody = blockTitlePanel(block, panel);
  } else if (block.type === 'gif') {
    // 움짤에는 제목·글자가 없다. 구간과 속도는 이 움짤을 만든 영상이 자료 목록에 있어야 바꾼다.
    const gif = block;
    const video = props.assets?.get(assetKey(gif.video));
    const source = video?.kind === 'video' ? video : null;
    const busy = props.remakingGifs?.has(gif.id) ?? false;
    const failed = props.gifErrors?.get(gif.id);
    const off = source === null || busy;
    const offProps = (what: string) => ({
      'aria-disabled': off ? true : undefined,
      'aria-describedby': source === null ? `${gif.id}-no-video` : undefined,
      title: source === null ? NO_GIF_VIDEO : what,
    });
    const remake = (speed: 1 | 0.5) => {
      if (off || speed === gif.speed) return;
      props.onGifSpeed?.(gif, speed);
    };
    name = '움짤 도구';
    body = (
      <>
        {props.onChangeGif && (
          <>
            <button type="button" className="bar-btn" {...offProps('필름 띠에서 구간을 다시 고릅니다')} onClick={() => !off && props.onChangeGif!(gif, source!)}>
              <Icon name="video" size={16} />
              구간 바꾸기
            </button>
            <Sep />
          </>
        )}
        {props.onGifSpeed && (
          <>
            <div className="seg" role="group" aria-label="속도">
              {SPEEDS.map((x) => (
                <button key={x.speed} type="button" className="seg-btn" aria-pressed={gif.speed === x.speed} {...offProps(`같은 구간을 ${x.name}로 다시 만듭니다`)} onClick={() => remake(x.speed)}>
                  {x.name}
                </button>
              ))}
            </div>
            <Sep />
          </>
        )}
        {source === null && <span id={`${gif.id}-no-video`} className="sr-only">{NO_GIF_VIDEO}</span>}
        <Trash name="움짤 지우기" onClick={() => run({ type: 'removeBlock', blockId: gif.id })} />
        {busy && (
          <span className="bar-status" role="status">
            움짤을 만드는 중입니다
          </span>
        )}
        {failed !== undefined && !busy && (
          <span className="bar-status is-error" role="alert">
            {failed}
          </span>
        )}
      </>
    );
  } else if (block.type === 'blank') {
    // 빈 사진 자리(배치 고르기 판 그림의 "빈 사진 자리에서"): 사진이 아직 없으니 판은 14종을 정해 둔 모양으로 그린다
    const blank = block;
    const chooseLayout = (kind: LayoutKind) => {
      setPanel(null);
      layoutButton.current?.focus();
      if (blank.layout !== kind) run({ type: 'setLayout', blockId: blank.id, layout: kind });
    };
    const panelId = `${blank.id}-layouts`;
    name = '빈 사진 자리 도구';
    body = (
      <>
        <button
          ref={layoutButton}
          type="button"
          className="bar-btn bar-layout"
          aria-expanded={panel === 'layout'}
          aria-controls={panel === 'layout' ? panelId : undefined}
          title="사진을 넣었을 때 놓일 배치를 고릅니다"
          onClick={() => setPanel(panel === 'layout' ? null : 'layout')}
        >
          <Icon name={`layout-${blank.layout}`} size={16} />
          배치
          <Icon name="caret" size={14} />
        </button>
        <span className="bar-state" role="status" data-state="blank" title="왼쪽 자료에서 사진을 끌어 놓으면 이 배치로 채워집니다">
          빈 자리: {LAYOUT_NAMES[blank.layout]}
        </span>
        <Sep />
        <button type="button" className="bar-btn" title="이 빈 자리를 바로 아래에 하나 더 만듭니다" onClick={() => run({ type: 'duplicateBlock', blockId: blank.id })}>
          <Icon name="copy" />
          복제
        </button>
        <Sep />
        <button ref={titleButton} type="button" className="bar-btn" aria-expanded={panel === 'text'} onClick={() => setPanel(panel === 'text' ? null : 'text')}>
          <Icon name="title" size={16} />
          제목
        </button>
        <Sep />
        <Trash name="빈 자리 지우기" onClick={() => run({ type: 'removeBlock', blockId: blank.id })} />
      </>
    );
    if (panel === 'layout') {
      panelBody = <LayoutPanel key={`${key}-layout`} id={panelId} current={blank.layout} onPick={chooseLayout} onClose={closePanel} />;
    } else if (panel) panelBody = blockTitlePanel(blank, panel);
  } else {
    const photos = block as PhotosBlock;
    const state = bundleState(photos, assetMap);
    const free = isFree(photos);
    const tidy = canTidy(photos, story.width);
    // 그리는 비율(돌린 뒤): 작은 그림, 맞는 장수, 파노라마의 세로 사진 수가 모두 이것으로 잰다
    const turned = aspectList(photos, assetMap).map((a, i) => turnedAspect(safeAspect(a), photos.items[i]!.turn));
    const chooseLayout = (kind: LayoutKind) => {
      setPanel(null);
      layoutButton.current?.focus();
      // 템플릿 묶음에서 지금과 같은 템플릿은 보내지 않는다. 직접 놓은 묶음에서는 늘 보내고 알린다.
      if (!free && photos.layout === kind) return;
      run({ type: 'setLayout', blockId: photos.id, layout: kind });
      const portraits = kind === 'panorama' ? turned.filter((a) => a < 1).length : 0;
      if (portraits > 0) announceAgain(free ? `${portraitNote(portraits)}. 되돌리려면 Ctrl+Z` : portraitNote(portraits));
      else if (free) announceAgain(AGAIN);
    };
    const panelId = `${photos.id}-layouts`;
    name = '사진 묶음 도구';
    body = (
      <>
        <button
          ref={layoutButton}
          type="button"
          className="bar-btn bar-layout"
          aria-expanded={panel === 'layout'}
          aria-controls={panel === 'layout' ? panelId : undefined}
          title="사진 자리를 다른 배치로 다시 잡습니다"
          onClick={() => setPanel(panel === 'layout' ? null : 'layout')}
        >
          <Icon name={`layout-${photos.layout}`} size={16} />
          배치
          <Icon name="caret" size={14} />
        </button>
        <span
          className="bar-state"
          role="status"
          data-state={free ? 'free' : 'template'}
          title="템플릿은 지금 자리만 잡아 줍니다. 사진을 옮기거나 크기를 바꾸면 직접 놓은 자리가 됩니다."
        >
          {state}
        </span>
        {/* 동그라미 얼굴 묶음은 카드 크기가 모두 같아 빈틈 정리를 하지 않는다(명령도 거절한다) */}
        {photos.layout !== 'circles' && (
          <>
            <Sep />
            <button
              type="button"
              className="bar-btn"
              aria-disabled={tidy ? undefined : true}
              title={tidy ? '사진 사이의 빈 곳을 모두 없애고 위와 왼쪽으로 붙입니다. 일부러 띄운 곳도 닫힙니다.' : '정리할 빈틈이 없습니다'}
              onClick={() => tidy && run({ type: 'tidyBlock', blockId: photos.id })}
            >
              빈틈 정리
            </button>
          </>
        )}
        <Sep />
        <button
          type="button"
          className="bar-btn"
          title="이 묶음을 바로 아래에 똑같이 하나 더 만듭니다"
          onClick={() => run({ type: 'duplicateBlock', blockId: photos.id })}
        >
          <Icon name="copy" />
          복제
        </button>
        <Sep />
        {titleButtons}
        {props.onAddNote && (
          <button type="button" className="bar-btn" title="이 묶음의 빈 곳에 여러 줄 설명을 넣습니다" onClick={() => props.onAddNote!(photos.id)}>
            <Icon name="note" size={16} />
            글 상자
          </button>
        )}
        <Sep />
        <Trash name="묶음 지우기" onClick={() => run({ type: 'removeBlock', blockId: photos.id })} />
        {again !== null && (
          <span className="bar-status" role="status">
            {again}
          </span>
        )}
      </>
    );
    if (panel === 'layout') {
      const srcs = photos.items.map((it) => (props.urlFor && assetMap.has(assetKey(it.src)) ? props.urlFor(it.src) : null));
      panelBody = (
        <LayoutPanel
          key={`${key}-layout`}
          id={panelId}
          photos={{ aspects: turned, srcs, turns: photos.items.map((it) => it.turn) }}
          current={free ? null : photos.layout}
          free={free}
          onPick={chooseLayout}
          onClose={closePanel}
        />
      );
    } else if (panel) panelBody = blockTitlePanel(photos, panel);
  }

  return (
    <div className="toolbar-wrap" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <div className="toolbar float" role="toolbar" aria-label={name} key={name}>
        {body}
      </div>
      {panelBody}
    </div>
  );
}
