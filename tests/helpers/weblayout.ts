import { fireEvent, render } from '@testing-library/react';
import { createElement, type ComponentProps } from 'react';
import { vi, type Mock } from 'vitest';
import { indexAssets } from '../../src/core/assetIndex';
import type { Command } from '../../src/core/commands';
import type { AssetInfo } from '../../src/core/library';
import type { Story } from '../../src/core/types';
import type { RenderCtx } from '../../src/render/StoryView';
import { StoryPane, type Selection } from '../../src/web/StoryPane';

/**
 * jsdom은 배치를 하지 않는다: 인라인 style의 left/top/width/height를 offset 값으로 돌려준다.
 * 종이 위 칸과 편집 장치의 자리가 그려진 값 그대로 재진다. 되돌리는 함수를 돌려준다.
 */
export function fakeLayout(): () => void {
  const map = { offsetLeft: 'left', offsetTop: 'top', offsetWidth: 'width', offsetHeight: 'height' } as const;
  const saved = Object.keys(map).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
  for (const [k, css] of Object.entries(map)) {
    Object.defineProperty(HTMLElement.prototype, k, {
      configurable: true,
      get(this: HTMLElement) {
        const v = this.style[css as 'left'];
        return v.endsWith('px') ? parseFloat(v) : 0;
      },
    });
  }
  return () => {
    for (const [k, d] of saved) if (d) Object.defineProperty(HTMLElement.prototype, k, d);
  };
}

/** 활동 폴더의 사진 하나(이름이 곧 경로). */
export function photoAsset(name: string, w: number, h: number): AssetInfo {
  return { ref: { root: 'activity', path: name }, aliases: [], kind: 'photo', name, bytes: 10, width: w, height: h, takenAt: null, topLuma: 0.5 };
}

/** RenderCtx.assets는 indexAssets(assets)(src/core/assetIndex.ts)로 만든다: 편집 화면(App.tsx)이 StoryView에 주는 표처럼 별칭 경로(aliases)도 그 자료를 찾는다 */
export function ctxOf(assets: AssetInfo[]): RenderCtx {
  return { assets: indexAssets(assets), urlFor: (r) => `/img/${encodeURIComponent(r.path)}`, logoUrl: null };
}

type PaneProps = ComponentProps<typeof StoryPane>;

/**
 * StoryPane을 그린다. run과 onSelect는 기록만 하는 가짜다(run은 성공으로 끝나고 문서를 바꾸지 않는다).
 * show(story, selected?)는 다른 문서(와 고른 것)로 다시 그린다: 서버가 답한 뒤나 바깥이 고른 것을 바꾼 뒤의 모습.
 * selected를 주지 않으면 지난번 것을 그대로 둔다. over는 StoryPane의 다른 속성(예: { scale: 0.25 }).
 */
export function renderPane(story: Story, selected: Selection, ctx: RenderCtx, over: Partial<PaneProps> = {}): {
  run: Mock<(cmd: Command) => Promise<unknown>>;
  onSelect: Mock<(s: Selection) => void>;
  show(story: Story, selected?: Selection): void;
} {
  const run = vi.fn(async (_cmd: Command): Promise<unknown> => undefined);
  const onSelect = vi.fn((_s: Selection) => {});
  let now = { story, selected };
  const pane = () => createElement(StoryPane, { story: now.story, ctx, selected: now.selected, onSelect, run, ...over });
  const view = render(pane());
  return {
    run,
    onSelect,
    show(next, sel) {
      now = { story: next, selected: sel === undefined ? now.selected : sel };
      view.rerender(pane());
    },
  };
}

export const fig = (itemId: string) => document.querySelector(`figure[data-item-id="${itemId}"]`) as HTMLElement;

/** pointerdown → 점마다 pointermove → (up !== false면) pointerup, 그리고 브라우저처럼 같은 요소에 click. 좌표는 화면 px.
 *  사진 고르기는 지금처럼 click(StoryPane의 onPaperClick)이 한다 */
export function pull(
  el: Element,
  from: [number, number],
  via: [number, number][],
  opts: { up?: boolean; altKey?: boolean; shiftKey?: boolean; pointerId?: number } = {},
): void {
  const keys = { altKey: opts.altKey ?? false, shiftKey: opts.shiftKey ?? false };
  const pointer = { ...keys, pointerId: opts.pointerId ?? 1, pointerType: 'mouse', isPrimary: true };
  fireEvent.pointerDown(el, { ...pointer, button: 0, buttons: 1, clientX: from[0], clientY: from[1] });
  for (const [x, y] of via) fireEvent.pointerMove(el, { ...pointer, button: -1, buttons: 1, clientX: x, clientY: y });
  if (opts.up === false) return;
  const [x, y] = via.length > 0 ? via[via.length - 1]! : from;
  fireEvent.pointerUp(el, { ...pointer, button: 0, buttons: 0, clientX: x, clientY: y });
  fireEvent.click(el, { ...keys, button: 0, clientX: x, clientY: y });
}
