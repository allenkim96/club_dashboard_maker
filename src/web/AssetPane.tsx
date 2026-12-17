import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import type { AssetInfo } from '../core/library';
import type { AssetRef } from '../core/types';
import { assetKey } from '../render/StoryView';
import { api } from './api';
import { clockLabel } from './filmstripRules';
import { filterAssets, groupByTime, groupNote, groupTitle, type AssetFilter } from './assetGroups';
import { Icon } from './Icon';
import { carriesOutside, readOutside, type OutsideDrop } from './outsideDrop';

/** 사진을 끌 때 dataTransfer에 싣는 형식. 값은 AssetRef[] JSON(목록 순서). */
export const DRAG_TYPE = 'application/x-club-assets';
/** 영상 칸을 끌 때 DRAG_TYPE과 함께 싣는 표시. 끄는 동안에도(값은 못 읽어도) 영상인 것을 알아 사진 묶음 대신 넣기 자리를 보인다. */
export const VIDEO_DRAG_TYPE = 'application/x-club-video';
const THUMB_SIZE = 320;

const FILTERS: { value: AssetFilter; name: string }[] = [
  { value: 'all', name: '전체' },
  { value: 'photo', name: '사진' },
  { value: 'video', name: '영상' },
  { value: 'unused', name: '안 쓴 것' },
];

type Mods = { toggle: boolean; range: boolean };
const keyOf = (a: AssetInfo) => assetKey(a.ref);

/**
 * 자료 칸: 찍은 시간대별 묶음, 거르기, 제 비율의 축소 사진. 여러 장을 골라 끌거나 "이야기 끝에 넣기"로 넣는다
 * (빈 사진 자리를 고른 동안은 그 단추가 "이 자리에 넣기"가 되어 그 자리를 채운다).
 */
export function AssetPane(props: {
  activity: string;
  assets: AssetInfo[];
  used: Set<string>;
  /** 고른 사진이 바뀔 때마다 목록 순서대로 알려 준다(마우스 없이 넣기에 쓴다). */
  onSelectionChange?(refs: AssetRef[]): void;
  /** 바뀔 때마다 고른 것을 비운다(고른 사진을 이야기에 넣은 뒤). */
  clearKey?: number;
  /**
   * 이 사진들을 이야기 끝에 넣는다. 시간 묶음의 "묶음으로 넣기"는 늘 이것을 부르고, 고른 사진의 단추(아래 칸의 "이야기 끝에 넣기")는
   * 채울 빈 사진 자리가 없을 때만 이것을 부른다(있으면 fillPicked.onFill).
   */
  onInsert?(refs: AssetRef[]): void;
  /**
   * 채울 빈 사진 자리가 있을 때(설계 6.5, 편집 화면이 고른 자리): 고른 사진의 단추만 label("이 자리에 넣기")이 되어 onFill을 부른다.
   * 시간 묶음의 "묶음으로 넣기"는 이것과 상관없이 늘 onInsert(이야기 끝)다.
   */
  fillPicked?: { label: string; onFill(refs: AssetRef[]): void } | null;
  /** 영상 칸을 누르면(Enter·Space 포함) 그 영상의 필름 띠를 연다. */
  onOpenVideo?(video: AssetInfo): void;
  /** 있으면 사진 한 장을 누르는 것이 고르기 대신 이것을 부른다(사진 바꾸기: 고르는 중). 영상 칸은 듣지 않는다. */
  onPickOne?: ((ref: AssetRef) => void) | null;
  /** 이번 실행에서 펼쳐 본 영상의 길이(초). assetKey → 초. 없는 영상은 길이를 적지 않는다(칸을 그리려고 영상을 펼치지 않는다). */
  videoSeconds?: ReadonlyMap<string, number>;
  /** 브라우저 밖의 파일을 이 칸에 놓았을 때(편집 화면이 폴더에 복사만 한다). 없으면 받지 않는다. */
  onDropFiles?(drop: OutsideDrop): void;
  /** 이번에 끌어다 놓아 막 들어온 자료(assetKey): "새 파일"을 붙이고, 새로 생기면 그리로 굴린다. */
  fresh?: ReadonlySet<string>;
  /** 머리 바로 아래, 사진 목록 위에 두는 "짤" 칸(MemePanel). 없으면 두지 않는다. */
  memes?: React.ReactNode;
}): React.JSX.Element {
  const { activity, assets, used, onSelectionChange, clearKey, fresh: freshKeys } = props;
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [filter, setFilter] = useState<AssetFilter>('all');
  const [dropping, setDropping] = useState(false);
  const anchor = useRef<number | null>(null);
  const tiles = useRef<(HTMLElement | null)[]>([]);
  const pane = useRef<HTMLElement>(null);

  // 막 들어온 자료가 생기면 그 칸이 보이게 굴린다(시간대 묶음 어딘가에 끼어든다).
  const seenFresh = useRef<ReadonlySet<string>>(freshKeys ?? new Set());
  useEffect(() => {
    if (!freshKeys) return;
    const added = [...freshKeys].filter((k) => !seenFresh.current.has(k));
    seenFresh.current = freshKeys;
    if (added.length === 0) return;
    const tile = pane.current?.querySelector<HTMLElement>(`[data-asset-key="${CSS.escape(added[0]!)}"]`);
    tile?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [freshKeys, assets]);

  // 브라우저 밖의 파일: 칸 전체가 놓을 곳이다. 목록 자신의 끌기(DRAG_TYPE)는 받지 않는다.
  const takesFiles = props.onDropFiles !== undefined;
  function onPaneDragOver(e: DragEvent) {
    if (!takesFiles || !carriesOutside(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    if (!dropping) setDropping(true);
  }
  function onPaneDragLeave(e: DragEvent) {
    const next = e.relatedTarget as Node | null;
    if (next && e.currentTarget.contains(next)) return;
    setDropping(false);
  }
  function onPaneDrop(e: DragEvent) {
    if (!takesFiles || !carriesOutside(e)) return;
    e.preventDefault();
    e.stopPropagation();
    setDropping(false);
    props.onDropFiles?.(readOutside(e));
  }

  // 다른 폴더로 바꾸거나 고른 사진을 넣으면 고른 것을 비운다.
  useEffect(() => {
    setSelected(new Set());
    anchor.current = null;
  }, [activity, clearKey]);

  const report = useRef(onSelectionChange);
  report.current = onSelectionChange;
  useEffect(() => {
    report.current?.(assets.filter((a) => a.kind === 'photo' && selected.has(keyOf(a))).map((a) => a.ref));
  }, [selected, assets]);

  const photoCount = assets.filter((a) => a.kind === 'photo').length;
  const videoCount = assets.length - photoCount;
  const visible = useMemo(() => filterAssets(assets, filter, used, keyOf), [assets, filter, used]);
  const groups = useMemo(() => groupByTime(visible), [visible]);
  // 화면에 놓인 순서(시간대 묶음 순)의 번호: 범위 고르기와 방향키가 이 순서를 따른다.
  const order = useMemo(() => groups.flatMap((g) => g.assets), [groups]);
  const indexOf = useMemo(() => new Map(order.map((a, i) => [keyOf(a), i])), [order]);

  function choose(index: number, mods: Mods) {
    const asset = order[index];
    if (!asset || asset.kind !== 'photo') return;
    // 사진 바꾸기: 누른 사진 하나를 알리고 고르기는 건드리지 않는다(마우스 누르기와 Enter·Space 모두)
    if (props.onPickOne) {
      props.onPickOne(asset.ref);
      return;
    }
    const key = keyOf(asset);
    setSelected((prev) => {
      if (mods.range && anchor.current !== null) {
        const [from, to] = anchor.current < index ? [anchor.current, index] : [index, anchor.current];
        const next = mods.toggle ? new Set(prev) : new Set<string>();
        for (const a of order.slice(from, to + 1)) if (a.kind === 'photo') next.add(keyOf(a));
        return next;
      }
      if (mods.toggle) {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }
      return new Set([key]);
    });
    if (!mods.range) anchor.current = index;
  }

  function onClick(index: number, e: MouseEvent) {
    choose(index, { toggle: e.ctrlKey || e.metaKey, range: e.shiftKey });
  }

  function onKeyDown(index: number, e: KeyboardEvent) {
    // 영상 칸은 단추가 Enter·Space를 누름으로 바꿔 필름 띠를 연다.
    if ((e.key === ' ' || e.key === 'Enter') && order[index]?.kind !== 'video') {
      e.preventDefault();
      choose(index, { toggle: e.ctrlKey || e.metaKey, range: e.shiftKey });
      return;
    }
    const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (move === undefined) return;
    const target = tiles.current[index + move];
    if (target) {
      e.preventDefault();
      target.focus();
    }
  }

  const picked = () => assets.filter((a) => a.kind === 'photo' && selected.has(keyOf(a)));

  function onDragStart(index: number, e: DragEvent) {
    const asset = order[index]!;
    if (asset.kind === 'video') {
      // 영상은 고른 사진과 섞지 않고 혼자 간다: 놓은 자리에서 필름 띠가 열린다.
      e.dataTransfer.setData(DRAG_TYPE, JSON.stringify([asset.ref]));
      e.dataTransfer.setData(VIDEO_DRAG_TYPE, '1');
      e.dataTransfer.effectAllowed = 'copy';
      return;
    }
    const carried = selected.has(keyOf(asset)) ? picked() : [asset];
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(carried.map((a) => a.ref)));
    e.dataTransfer.effectAllowed = 'copy';
  }

  const selectedCount = selected.size;
  tiles.current.length = order.length;

  return (
    <section
      ref={pane}
      className={`asset-pane${dropping ? ' is-drop-target' : ''}`}
      aria-labelledby="asset-pane-title"
      onDragOver={onPaneDragOver}
      onDragLeave={onPaneDragLeave}
      onDrop={onPaneDrop}
    >
      {dropping && (
        <div className="asset-drop" aria-hidden="true">
          <Icon name="upload" size={22} />
          <p>놓으면 이 폴더에 복사합니다</p>
        </div>
      )}
      <header className="pane-head">
        <div className="pane-head-row">
          <h2 id="asset-pane-title" className="pane-title">자료</h2>
          <p className="pane-note num">
            사진 {photoCount}장{videoCount > 0 ? `, 영상 ${videoCount}개` : ''}
          </p>
        </div>
        <div className="asset-filters" role="group" aria-label="자료 거르기">
          {FILTERS.map((f) => (
            <button key={f.value} type="button" className="chip" aria-pressed={filter === f.value} onClick={() => setFilter(f.value)}>
              {f.name}
            </button>
          ))}
        </div>
      </header>

      {props.memes}

      {assets.length === 0 ? (
        <p className="pane-empty">
          {takesFiles ? '이 폴더에 사진이나 영상이 없습니다. 탐색기에서 사진을 이 칸에 끌어다 놓으면 폴더에 복사됩니다.' : '이 폴더에 사진이나 영상이 없습니다.'}
        </p>
      ) : visible.length === 0 ? (
        <p className="pane-empty">{filter === 'unused' ? '모든 사진을 이야기에 썼습니다.' : filter === 'video' ? '이 폴더에 영상이 없습니다.' : '이 폴더에 사진이 없습니다.'}</p>
      ) : (
        <div className="asset-groups" key={filter}>
          {groups.map((g, gi) => {
            const title = groupTitle(g.startAt);
            const fresh = g.assets.filter((a) => a.kind === 'photo' && !used.has(keyOf(a)));
            return (
              <section key={g.key} className="asset-group" aria-label={title} style={{ animationDelay: `${Math.min(gi, 8) * 30}ms` }}>
                <header className="group-head">
                  <h3 className="group-title num">{title}</h3>
                  <p className="group-note num">{groupNote(g.assets)}</p>
                  <button
                    type="button"
                    className="group-add"
                    aria-label={`${title} 묶음으로 넣기`}
                    disabled={fresh.length === 0 || !props.onInsert}
                    onClick={() => props.onInsert?.(fresh.map((a) => a.ref))}
                  >
                    <Icon name="plus" size={14} />
                    묶음으로 넣기
                  </button>
                </header>
                <ul className="asset-row">
                  {g.assets.map((a) => {
                    const key = keyOf(a);
                    const i = indexOf.get(key)!;
                    if (a.kind === 'video') {
                      const seconds = props.videoSeconds?.get(key);
                      const length = seconds === undefined ? null : clockLabel(seconds);
                      const videoUsed = used.has(key);
                      const videoFresh = freshKeys?.has(key) ?? false;
                      return (
                        <li key={key}>
                          <button
                            ref={(el) => { tiles.current[i] = el; }}
                            type="button"
                            className={`asset asset-video${videoUsed ? ' is-used' : ''}${videoFresh ? ' is-fresh' : ''}`}
                            data-kind="video"
                            data-asset-key={key}
                            aria-label={`${a.name}, 영상${length === null ? '' : `, ${length}`}${videoUsed ? ', 사용됨' : ''}${videoFresh ? ', 새로 넣음' : ''}`}
                            title={a.name}
                            draggable
                            onClick={() => props.onOpenVideo?.(a)}
                            onKeyDown={(e) => onKeyDown(i, e)}
                            onDragStart={(e) => onDragStart(i, e)}
                          >
                            <img
                              src={api.videoPosterUrl(activity, a.ref)}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              draggable={false}
                              onLoad={(e) => {
                                const img = e.currentTarget;
                                // 대표 그림이 오면 칸이 영상의 비율을 따른다(그 전에는 정사각형).
                                if (img.naturalWidth > 0 && img.naturalHeight > 0) img.parentElement!.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`;
                                img.classList.add('is-loaded');
                              }}
                              onError={(e) => e.currentTarget.classList.add('is-broken')}
                            />
                            <span className="asset-video-badge" aria-hidden="true">
                              <Icon name="video" size={14} />
                            </span>
                            {length !== null && <span className="asset-length num" aria-hidden="true">{length}</span>}
                            {videoFresh && <span className="asset-new" aria-hidden="true">새 파일</span>}
                            {videoUsed && (
                              <span className="asset-used">
                                <Icon name="check" size={12} />
                                <span className="sr-only">사용됨</span>
                              </span>
                            )}
                          </button>
                        </li>
                      );
                    }
                    const isSelected = selected.has(key);
                    const isUsed = used.has(key);
                    const isFresh = freshKeys?.has(key) ?? false;
                    return (
                      <li key={key}>
                        <button
                          ref={(el) => { tiles.current[i] = el; }}
                          type="button"
                          className={`asset asset-photo${isUsed ? ' is-used' : ''}${isFresh ? ' is-fresh' : ''}`}
                          data-kind="photo"
                          data-asset-key={key}
                          aria-pressed={isSelected}
                          aria-label={`${a.name}${isUsed ? ', 사용됨' : ''}${isFresh ? ', 새로 넣음' : ''}`}
                          title={a.name}
                          style={{ aspectRatio: a.width > 0 && a.height > 0 ? `${a.width} / ${a.height}` : '1 / 1' }}
                          draggable
                          onClick={(e) => onClick(i, e)}
                          onKeyDown={(e) => onKeyDown(i, e)}
                          onDragStart={(e) => onDragStart(i, e)}
                        >
                          <img
                            src={api.imageUrl(activity, a.ref, THUMB_SIZE)}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            draggable={false}
                            onLoad={(e) => e.currentTarget.classList.add('is-loaded')}
                          />
                          {isFresh && <span className="asset-new" aria-hidden="true">새 파일</span>}
                          {isUsed && (
                            <span className="asset-used">
                              <Icon name="check" size={12} />
                              <span className="sr-only">사용됨</span>
                            </span>
                          )}
                          {isSelected && (
                            <span className="asset-picked" aria-hidden="true">
                              <Icon name="check" size={13} />
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      {selectedCount > 0 && (
        <div className="asset-tray" role="group" aria-label="고른 사진">
          <p className="asset-tray-count num" aria-live="polite">{selectedCount}장 골랐습니다</p>
          <button
            type="button"
            className="btn btn-go asset-tray-add"
            disabled={!props.fillPicked && !props.onInsert}
            onClick={() => {
              const refs = picked().map((a) => a.ref);
              if (props.fillPicked) props.fillPicked.onFill(refs);
              else props.onInsert?.(refs);
            }}
          >
            {props.fillPicked?.label ?? '이야기 끝에 넣기'}
          </button>
          <button type="button" className="icon-btn" aria-label="고른 것 풀기" title="고른 것 풀기" onClick={() => setSelected(new Set())}>
            <Icon name="close" size={16} />
          </button>
        </div>
      )}
    </section>
  );
}
