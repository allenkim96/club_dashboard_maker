// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { BlockHandles, nearestBoundary } from '../../src/web/BlockHandles';

afterEach(cleanup);

describe('BlockHandles', () => {
  test('one handle per block named "n번째 블록, 끌어서 순서 바꾸기"', () => {
    render(<BlockHandles blockTops={[0, 400, 900]} end={1240} scale={0.5} selectedIndex={1} hoverIndex={0} />);
    const handles = screen.getAllByRole('button', { name: /번째 블록, 끌어서 순서 바꾸기$/ });
    expect(handles.map((h) => h.getAttribute('aria-label'))).toEqual(['1번째 블록, 끌어서 순서 바꾸기', '2번째 블록, 끌어서 순서 바꾸기', '3번째 블록, 끌어서 순서 바꾸기']);
    // 손잡이는 이미지 픽셀 × 축소 비율 자리에 선다.
    expect(handles.map((h) => h.style.top)).toEqual(['0px', '200px', '450px']);
    expect(handles.map((h) => h.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
    // 가리킨 블록과 고른 블록의 손잡이만 드러난다.
    expect(handles.map((h) => h.classList.contains('is-shown'))).toEqual([true, true, false]);
  });

  test('a drag whose trailing click never comes does not swallow the next click', () => {
    const onSelect = vi.fn();
    const onMove = vi.fn();
    render(<BlockHandles blockTops={[0, 400, 900]} end={1240} scale={1} selectedIndex={null} hoverIndex={null} onSelect={onSelect} onMove={onMove} />);
    const handle = screen.getAllByRole('button', { name: /끌어서 순서 바꾸기/ })[0]!;
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientY: 0 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 950 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 950 });
    expect(onMove).toHaveBeenCalledWith(0, 1);
    // 브라우저가 끈 뒤의 click을 보내지 않았다. 다음 누르기는 고르기여야 한다.
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientY: 0 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 0 });
    fireEvent.click(handle);
    expect(onSelect).toHaveBeenCalledWith(0);
  });

  test('dragging reports the boundary it would land on and clears it at the end', () => {
    const onDragTarget = vi.fn();
    render(<BlockHandles blockTops={[0, 400, 900]} end={1240} scale={1} selectedIndex={null} hoverIndex={null} onDragTarget={onDragTarget} />);
    const handle = screen.getAllByRole('button', { name: /끌어서 순서 바꾸기/ })[2]!;
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientY: 900 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 30 });
    expect(onDragTarget).toHaveBeenLastCalledWith(0);
    fireEvent.pointerCancel(handle, { pointerId: 1 });
    expect(onDragTarget).toHaveBeenLastCalledWith(null);
  });

  test('nearestBoundary picks the closest block edge, the end included', () => {
    expect(nearestBoundary(380, [0, 400, 900], 1240)).toBe(1);
    expect(nearestBoundary(1200, [0, 400, 900], 1240)).toBe(3);
  });
});
