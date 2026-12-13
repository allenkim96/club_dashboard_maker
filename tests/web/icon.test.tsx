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

const KINDS = ['auto', 'row', 'column', 'bigTop', 'grid', 'half', 'bigSide', 'bigCenter', 'justified', 'masonry', 'grid3', 'inset', 'panorama', 'circles'] as const;

test('every layout kind has an icon', () => {
  for (const k of KINDS) {
    const { container } = render(<Icon name={`layout-${k}`} />);
    expect(container.querySelector('svg')!.childElementCount).toBeGreaterThan(0);
  }
});

test('no two layout icons draw the same shape', () => {
  const drawn = KINDS.map((k) => render(<Icon name={`layout-${k}`} />).container.querySelector('svg')!.innerHTML);
  expect(new Set(drawn).size).toBe(KINDS.length);
});

test('the inset icon fills its small photo so it reads as a photo on top', () => {
  const { container } = render(<Icon name="layout-inset" />);
  const filled = [...container.querySelectorAll('rect')].filter((r) => r.getAttribute('fill') === 'currentColor');
  expect(filled).toHaveLength(1);
});
