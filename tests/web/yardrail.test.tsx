// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { railTicks, YardRail } from '../../src/web/YardRail';

afterEach(cleanup);

describe('YardRail', () => {
  test('railTicks: 1240 → ticks at 0,500,1000 with labels "0", null, "1,000"', () => {
    expect(railTicks(1240)).toEqual([
      { y: 0, label: '0' },
      { y: 500, label: null },
      { y: 1000, label: '1,000' },
    ]);
    // 끝이 눈금에 딱 맞으면 그 눈금도 그린다. 천 단위마다 쉼표를 붙인다.
    expect(railTicks(12000).filter((t) => t.label !== null).map((t) => t.label).slice(-2)).toEqual(['11,000', '12,000']);
    expect(railTicks(0)).toEqual([{ y: 0, label: '0' }]);
  });

  test('rail shows total as "전체 1,240px" and one handle per block', () => {
    const { container } = render(<YardRail blockTops={[0, 400, 900]} totalHeight={1240} scale={0.5} selectedIndex={1} />);
    expect(screen.getByText('전체 1,240px')).toBeTruthy();
    const handles = screen.getAllByRole('button', { name: /끌어서 순서 바꾸기/ });
    expect(handles).toHaveLength(3);
    // 손잡이는 이미지 픽셀 × 축소 비율 자리에 선다.
    expect(handles.map((h) => h.style.top)).toEqual(['0px', '200px', '450px']);
    expect(handles[1]!.getAttribute('aria-pressed')).toBe('true');
    expect(handles[0]!.getAttribute('aria-pressed')).toBe('false');
    // 숫자는 1000마다만: '0'과 '1,000'
    const numbers = [...container.querySelectorAll('.rail-number')].map((n) => n.textContent);
    expect(numbers).toEqual(['0', '1,000']);
    expect(container.querySelectorAll('.rail-tick')).toHaveLength(3);
  });

  test('a drag whose trailing click never comes does not swallow the next click', () => {
    const onSelect = vi.fn();
    const onMove = vi.fn();
    render(<YardRail blockTops={[0, 400, 900]} totalHeight={1240} scale={1} selectedIndex={null} onSelect={onSelect} onMove={onMove} />);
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

  test('the logo position is marked with the flagpole', () => {
    const { container } = render(<YardRail blockTops={[0]} totalHeight={900} scale={1} selectedIndex={null} logoTop={600} />);
    const flag = container.querySelector('.rail-flag') as HTMLElement;
    expect(flag).toBeTruthy();
    expect(flag.style.top).toBe('600px');
    expect(screen.getAllByRole('button', { name: /끌어서 순서 바꾸기/ })).toHaveLength(1);
  });
});
