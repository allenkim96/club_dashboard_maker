// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Story } from '../../src/core/types';
import type { RenderCtx } from '../../src/render/StoryView';
import { Minimap, miniScroll, miniTicks } from '../../src/web/Minimap';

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
});
