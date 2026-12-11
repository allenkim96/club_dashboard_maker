import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import type { AssetInfo } from '../core/library';
import type { AssetRef } from '../core/types';
import { assetKey } from '../render/StoryView';
import { api } from './api';
import { filterAssets, groupByTime, groupNote, groupTitle, type AssetFilter } from './assetGroups';
import { Icon } from './Icon';

/** 사진을 끌 때 dataTransfer에 싣는 형식. 값은 AssetRef[] JSON(목록 순서). */
export const DRAG_TYPE = 'application/x-club-assets';
const THUMB_SIZE = 320;
export const VIDEO_NOTICE = '영상 컷은 다음 단계에서 넣을 수 있습니다';

const FILTERS: { value: AssetFilter; name: string }[] = [
  { value: 'all', name: '전체' },
  { value: 'photo', name: '사진' },
  { value: 'video', name: '영상' },
  { value: 'unused', name: '안 쓴 것' },
];

type Mods = { toggle: boolean; range: boolean };
const keyOf = (a: AssetInfo) => assetKey(a.ref);

/**
 * 자료 칸: 찍은 시간대별 묶음, 거르기, 제 비율의 축소 사진. 여러 장을 골라 끌거나 "이야기 끝에 넣기"로 넣는다.
 */
export function AssetPane(props: {
  activity: string;
  assets: AssetInfo[];
  used: Set<string>;
  /** 고른 사진이 바뀔 때마다 목록 순서대로 알려 준다(마우스 없이 넣기에 쓴다). */
  onSelectionChange?(refs: AssetRef[]): void;
  /** 바뀔 때마다 고른 것을 비운다(고른 사진을 이야기에 넣은 뒤). */
  clearKey?: number;
  /** "묶음으로 넣기", "이야기 끝에 넣기": 이 사진들을 이야기 끝에 넣는다. */
  onInsert?(refs: AssetRef[]): void;
}): React.JSX.Element {
  const { activity, assets, used, onSelectionChange, clearKey } = props;
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [filter, setFilter] = useState<AssetFilter>('all');
  const [notice, setNotice] = useState<string | null>(null);
  const anchor = useRef<number | null>(null);
  const tiles = useRef<(HTMLElement | null)[]>([]);

  // 다른 활동으로 바꾸거나 고른 사진을 넣으면 고른 것을 비운다.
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
    const key = keyOf(asset);
    setNotice(null);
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
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (order[index]?.kind === 'video') setNotice(VIDEO_NOTICE);
      else choose(index, { toggle: e.ctrlKey || e.metaKey, range: e.shiftKey });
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
    const carried = selected.has(keyOf(asset)) ? picked() : [asset];
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(carried.map((a) => a.ref)));
    e.dataTransfer.effectAllowed = 'copy';
  }

  const selectedCount = selected.size;
  tiles.current.length = order.length;

  return (
    <section className="asset-pane" aria-labelledby="asset-pane-title">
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

      {assets.length === 0 ? (
        <p className="pane-empty">이 활동 폴더에 사진이나 영상이 없습니다.</p>
      ) : visible.length === 0 ? (
        <p className="pane-empty">{filter === 'unused' ? '모든 사진을 이야기에 썼습니다.' : filter === 'video' ? '이 활동 폴더에 영상이 없습니다.' : '이 활동 폴더에 사진이 없습니다.'}</p>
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
                      return (
                        <li key={key}>
                          <div
                            ref={(el) => { tiles.current[i] = el; }}
                            className="asset asset-video"
                            data-kind="video"
                            role="button"
                            tabIndex={0}
                            aria-label={`${a.name}, 영상`}
                            title={a.name}
                            onClick={() => setNotice(VIDEO_NOTICE)}
                            onKeyDown={(e) => onKeyDown(i, e)}
                          >
                            <Icon name="video" size={22} />
                            <span className="asset-name">{a.name}</span>
                          </div>
                        </li>
                      );
                    }
                    const isSelected = selected.has(key);
                    const isUsed = used.has(key);
                    return (
                      <li key={key}>
                        <button
                          ref={(el) => { tiles.current[i] = el; }}
                          type="button"
                          className={`asset asset-photo${isUsed ? ' is-used' : ''}`}
                          data-kind="photo"
                          data-asset-key={key}
                          aria-pressed={isSelected}
                          aria-label={`${a.name}${isUsed ? ', 사용됨' : ''}`}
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

      {notice !== null && selectedCount === 0 && <p className="asset-notice" role="status">{notice}</p>}
      {selectedCount > 0 && (
        <div className="asset-tray" role="group" aria-label="고른 사진">
          <p className="asset-tray-count num" aria-live="polite">{selectedCount}장 골랐습니다</p>
          <button type="button" className="btn btn-go asset-tray-add" disabled={!props.onInsert} onClick={() => props.onInsert?.(picked().map((a) => a.ref))}>
            이야기 끝에 넣기
          </button>
          <button type="button" className="icon-btn" aria-label="고른 것 풀기" title="고른 것 풀기" onClick={() => setSelected(new Set())}>
            <Icon name="close" size={16} />
          </button>
        </div>
      )}
    </section>
  );
}
