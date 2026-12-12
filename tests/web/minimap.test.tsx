// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Story } from '../../src/core/types';
import type { RenderCtx } from '../../src/render/StoryView';
import { Minimap, miniScroll, miniTicks, StageMinimap } from '../../src/web/Minimap';

afterEach(cleanup);

const story: Story = { version: 1, rev: 1, title: 't', width: 1200, exports: [], blocks: [{ id: 't1', type: 'text', paragraphs: ['글'] }] };
const ctx: RenderCtx = { assets: new Map(), urlFor: () => '/x', logoUrl: null };
const frame = () => document.querySelector('.minimap-frame') as HTMLElement;

describe('Minimap', () => {
  test('miniTicks: 2,400 → 1,000 and 2,000', () => {
    expect(miniTicks(2400)).toEqual([{ y: 1000, label: '1,000' }, { y: 2000, label: '2,000' }]);
    expect(miniTicks(999)).toEqual([]);
  });

  test('shows the total as "4,870px"', () => {
    render(<Minimap story={story} ctx={ctx} total={4870} view={{ top: 0, height: 900 }} onJump={vi.fn()} />);
    expect(screen.getByText('4,870px')).toBeTruthy();
    expect(screen.getByLabelText('전체 보기')).toBeTruthy();
  });

  test('the view frame sits at view.top and view.height scaled to the minimap', () => {
    render(<Minimap story={story} ctx={ctx} total={4800} view={{ top: 1200, height: 600 }} onJump={vi.fn()} />);
    // 56 / 1200: 1200px → 56px, 600px → 28px
    expect(parseFloat(frame().style.top)).toBeCloseTo(56, 3);
    expect(parseFloat(frame().style.height)).toBeCloseTo(28, 3);
  });

  test('the frame never leaves the picture', () => {
    render(<Minimap story={story} ctx={ctx} total={1200} view={{ top: -300, height: 6000 }} onJump={vi.fn()} />);
    expect(parseFloat(frame().style.top)).toBe(0);
    expect(parseFloat(frame().style.height)).toBeCloseTo(56, 3);
  });

  test('pressing the minimap jumps to that image y', () => {
    const onJump = vi.fn();
    render(<Minimap story={story} ctx={ctx} total={4800} view={{ top: 0, height: 600 }} onJump={onJump} />);
    const map = document.querySelector('.minimap-map') as HTMLElement;
    map.getBoundingClientRect = () => ({ left: 0, top: 100, right: 56, bottom: 324, width: 56, height: 224, x: 0, y: 100, toJSON: () => ({}) }) as DOMRect;
    fireEvent.pointerDown(map, { button: 0, pointerId: 1, clientY: 156 });
    expect(onJump.mock.calls[0]![0]).toBeCloseTo(1200, 3);
    fireEvent.pointerMove(map, { pointerId: 1, clientY: 5000 });
    expect(onJump).toHaveBeenLastCalledWith(4800); // 끝을 넘지 않는다
  });

  test('a story taller than the minimap scrolls with the view', () => {
    // 미니맵 3,000px, 칸 600px: 틀(2,900부터 100)이 맨 끝이면 끝까지 굴린다
    expect(miniScroll(3000, 2900, 100, 600)).toBe(2400);
    expect(miniScroll(3000, 1000, 100, 600)).toBe(750);
    expect(miniScroll(3000, 0, 100, 600)).toBe(0);
    expect(miniScroll(400, 100, 100, 600)).toBe(0); // 칸보다 짧으면 굴리지 않는다
  });

  test('StageMinimap follows the stage scroll by itself', () => {
    const stage = document.createElement('main');
    Object.defineProperty(stage, 'clientHeight', { value: 480, configurable: true });
    document.body.append(stage);
    render(<StageMinimap story={story} ctx={ctx} total={4800} stage={{ current: stage }} zoom={0.5} pad={32} onJump={vi.fn()} />);
    const frame = () => document.querySelector('.minimap-frame') as HTMLElement;
    const k = 56 / 1200;
    expect(frame().style.top).toBe('0px');
    expect(parseFloat(frame().style.height)).toBeCloseTo((480 / 0.5 - 64) * k, 3); // 위 여백 32px(이미지 64px)만큼은 종이 밖
    stage.scrollTop = 632;
    fireEvent.scroll(stage);
    expect(frame().style.top).toBe(`${1200 * k}px`);
    expect(parseFloat(frame().style.height)).toBeCloseTo(960 * k, 3);
    stage.remove();
  });
  test('the minimap shows the pieces and counts 이미지 2장, 움짤 1개', () => {
    const gif = {
      id: 'g1', type: 'gif' as const, video: { root: 'activity' as const, path: 'v.mp4' }, from: 0, to: 29, speed: 1 as const,
      src: { root: 'activity' as const, path: '등록/_도구/움짤/v.gif' }, width: 360, height: 640, bytes: 1000,
    };
    const split: Story = { ...story, blocks: [{ id: 't1', type: 'text', paragraphs: ['위'] }, gif, { id: 't2', type: 'text', paragraphs: ['아래'] }] };
    const gifCtx: RenderCtx = {
      ...ctx,
      assets: new Map([['activity:등록/_도구/움짤/v.gif', { ref: gif.src, aliases: [], kind: 'gif', name: 'v.gif', bytes: 1000, width: 360, height: 640, takenAt: null, topLuma: null }]]),
      gifUrl: () => '/full-size.gif',
    };
    const pieces = [
      { kind: 'image' as const, number: 1, blockIds: ['t1'], top: 0, height: 100 },
      { kind: 'gif' as const, number: 2, blockIds: ['g1'], top: 162, height: 664 },
      { kind: 'image' as const, number: 3, blockIds: ['t2'], top: 888, height: 100 },
    ];
    render(<Minimap story={split} ctx={gifCtx} total={988} view={{ top: 0, height: 600 }} onJump={vi.fn()} pieces={pieces} gap={62} />);
    const k = 56 / 1200;
    // 조각 번호는 미니맵 칸에서 읽을 크기로 들어가지 않는다: 그리지 않고 틈, 움짤 띠, 개수 줄만 둔다
    expect(document.querySelectorAll('.minimap-piece')).toHaveLength(0);
    void k;
    // 조각 사이에 틈: 미니맵 그림도 편집 화면과 같은 틈으로 그린다
    const picture = document.querySelector('.minimap-picture') as HTMLElement;
    expect(picture.classList.contains('pieces')).toBe(true);
    expect(picture.style.getPropertyValue('--split-gap')).toBe('62px');
    // 움짤은 진짜 파일을 받지 않고 띠로만 그린다
    expect(document.querySelector('.minimap img')).toBeNull();
    expect(document.querySelector('.minimap section[data-block-id="g1"] .gif-still')).not.toBeNull();
    // 좁은 칸에서는 쉼표 뒤에서 두 줄로 나뉜다
    expect(document.querySelector('.minimap-total')!.textContent).toBe('이미지 2장, 움짤 1개');
    expect([...document.querySelectorAll('.minimap-count')].map((x) => x.textContent)).toEqual(['이미지 2장,', '움짤 1개']);
    expect(screen.queryByText('988px')).toBeNull();
  });

  test('without gifs the minimap keeps the total height and draws no pieces', () => {
    render(<Minimap story={story} ctx={ctx} total={4870} view={{ top: 0, height: 900 }} onJump={vi.fn()} pieces={[{ kind: 'image', number: 1, blockIds: ['t1'], top: 0, height: 4870 }]} gap={62} />);
    expect(screen.getByText('4,870px')).toBeTruthy();
    expect(document.querySelectorAll('.minimap-piece')).toHaveLength(0);
    expect((document.querySelector('.minimap-picture') as HTMLElement).classList.contains('pieces')).toBe(false);
  });
});
