// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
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

  test('the logo position is marked with the flagpole', () => {
    const { container } = render(<YardRail blockTops={[0]} totalHeight={900} scale={1} selectedIndex={null} logoTop={600} />);
    const flag = container.querySelector('.rail-flag') as HTMLElement;
    expect(flag).toBeTruthy();
    expect(flag.style.top).toBe('600px');
    expect(screen.getAllByRole('button', { name: /끌어서 순서 바꾸기/ })).toHaveLength(1);
  });
});
