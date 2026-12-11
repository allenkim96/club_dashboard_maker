// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { Icon } from '../../src/web/Icon';

afterEach(cleanup);

test('Icon draws an aria-hidden svg of the asked size', () => {
  const { container } = render(<Icon name="trash" size={20} />);
  const svg = container.querySelector('svg')!;
  expect(svg.getAttribute('aria-hidden')).toBe('true');
  expect(svg.getAttribute('width')).toBe('20');
});

test('every layout kind has an icon', () => {
  for (const k of ['auto', 'row', 'column', 'bigTop', 'grid', 'half'] as const) {
    const { container } = render(<Icon name={`layout-${k}`} />);
    expect(container.querySelector('svg')!.childElementCount).toBeGreaterThan(0);
  }
});
