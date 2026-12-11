import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Command } from '../core/commands';
import type { AssetInfo } from '../core/library';
import type { GifBlock, Label, PhotoItem, PhotosBlock, SequenceBlock, Story } from '../core/types';
import { assetKey } from '../render/StoryView';
import { LABEL_COLORS, LABEL_SIZE, LAYOUTS, NEW_LABEL, useDraft } from './fields';
import { effectiveLayout } from './FocusDrag';
import { Icon } from './Icon';
import { findSelection, type Selection } from './StoryPane';
import { SizePicker, Swatches, TitlePanel } from './TitlePanel';

const NO_VIDEO = '이 컷을 뽑은 영상을 찾을 수 없습니다.';
const NO_GIF_VIDEO = '이 움짤을 만든 영상을 찾을 수 없습니다.';
const SPEEDS = [{ speed: 1, name: '보통 속도' }, { speed: 0.5, name: '느리게' }] as const;

const Sep = () =><span className="bar-sep" aria-hidden="true" />;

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
  /** 연속 컷 블록의 `컷 바꾸기`: 그 블록과, 자료 목록에서 찾은 그 영상 */
  onChangeCuts?(block: SequenceBlock, video: AssetInfo): void;
  /** 움짤 블록의 `구간 바꾸기`: 그 블록과, 자료 목록에서 찾은 그 영상 */
  onChangeGif?(block: GifBlock, video: AssetInfo): void;
  /** 움짤 블록의 속도 단추: 같은 구간을 그 속도로 다시 만든다(끝나면 풀리는 약속) */
  onGifSpeed?(block: GifBlock, speed: 1 | 0.5): Promise<unknown>;
  /** 이 블록(id)을 고른 채로 띠가 열리면 `제목` 판도 연다(연속 컷을 막 넣었을 때) */
  openTitleFor?: string | null;
}): React.JSX.Element | null {
  const { story, selected, onSelect } = props;
  const run = (cmd: Command) => void props.run(cmd);
  const [panel, setPanel] = useState<'text' | 'members' | null>(null);
  const [focusLabel, setFocusLabel] = useState<string | null>(null);
  /** 움짤을 다시 만드는 중(블록 id)과, 실패했을 때의 블록 id */
  const [remaking, setRemaking] = useState<string | null>(null);
  const [remakeFailed, setRemakeFailed] = useState<string | null>(null);
  const pendingAdd = useRef<{ blockId: string; itemId: string; before: Set<string> } | null>(null);
  const titleButton = useRef<HTMLButtonElement>(null);
  const key = selected ? `${selected.blockId}/${selected.itemId ?? ''}/${selected.labelId ?? ''}` : '';
  const openTitle = selected !== null && selected.itemId === undefined && props.openTitleFor === selected.blockId;

  // 다른 것을 고르면 판을 닫는다(막 넣은 연속 컷이면 제목 판을 연다).
  useEffect(() => setPanel(openTitle ? 'text' : null), [key, openTitle]);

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
  const { block, item, label } = found;

  const closePanel = () => {
    setPanel(null);
    titleButton.current?.focus();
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

  // 블록 제목(사진 묶음, 연속 컷): 같은 판, 같은 명령.
  const blockTitlePanel = (b: PhotosBlock | SequenceBlock, focus: 'text' | 'members') => (
    <TitlePanel
      key={`${key}-${focus}`}
      legend="묶음 제목"
      placeholder={b.type === 'sequence' ? '이름 : 한 줄 평' : undefined}
      overlay={b.title}
      members={props.members}
      focus={focus}
      canLower={b.title !== undefined}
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
  } else if (item) {
    const photos = block as PhotosBlock;
    const it: PhotoItem = item;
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
        <button type="button" className="bar-btn" title="이 사진이 든 묶음의 배치와 제목" onClick={() => onSelect?.({ blockId: photos.id })}>
          <Icon name="layout-grid" size={16} />
          묶음
        </button>
        <Sep />
        <Trash name="사진 지우기" onClick={() => run({ type: 'removePhoto', blockId: photos.id, itemId: it.id })} />
      </>
    );
    if (panel) {
      panelBody = (
        <TitlePanel
          key={`${key}-${panel}`}
          legend="사진 제목"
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
    if (panel) panelBody = blockTitlePanel(block, panel);
  } else if (block.type === 'gif') {
    // 움짤에는 제목·글자가 없다. 구간과 속도는 이 움짤을 만든 영상이 자료 목록에 있어야 바꾼다.
    const gif = block;
    const video = props.assets?.get(assetKey(gif.video));
    const source = video?.kind === 'video' ? video : null;
    const busy = remaking === gif.id;
    const off = source === null || busy;
    const offProps = (what: string) => ({
      'aria-disabled': off ? true : undefined,
      'aria-describedby': source === null ? `${gif.id}-no-video` : undefined,
      title: source === null ? NO_GIF_VIDEO : what,
    });
    const remake = (speed: 1 | 0.5) => {
      if (off || speed === gif.speed || !props.onGifSpeed) return;
      setRemaking(gif.id);
      setRemakeFailed(null);
      props.onGifSpeed(gif, speed).then(
        () => setRemaking(null),
        () => {
          setRemaking(null);
          setRemakeFailed(gif.id);
        },
      );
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
        {remakeFailed === gif.id && !busy && (
          <span className="bar-status is-error" role="alert">
            움짤을 만들지 못했습니다. 다시 시도하세요.
          </span>
        )}
      </>
    );
  } else {
    const photos = block as PhotosBlock;
    const resolved = photos.layout === 'auto' && props.assets ? effectiveLayout(photos, props.assets) : null;
    name = '사진 묶음 도구';
    body = (
      <>
        <div className="layout-picker" role="group" aria-label="배치">
          {LAYOUTS.map((l) => (
            <button
              key={l.id}
              type="button"
              className="icon-btn layout-btn"
              aria-label={l.name}
              title={l.id === 'auto' && resolved ? `자동 (지금은 ${LAYOUTS.find((x) => x.id === resolved)!.name})` : l.name}
              aria-pressed={photos.layout === l.id}
              data-resolved={resolved === l.id ? 'true' : undefined}
              onClick={() => photos.layout !== l.id && run({ type: 'setLayout', blockId: photos.id, layout: l.id })}
            >
              <Icon name={`layout-${l.id}`} />
            </button>
          ))}
        </div>
        <Sep />
        {titleButtons}
        <Sep />
        <Trash name="묶음 지우기" onClick={() => run({ type: 'removeBlock', blockId: photos.id })} />
      </>
    );
    if (panel) panelBody = blockTitlePanel(photos, panel);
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
