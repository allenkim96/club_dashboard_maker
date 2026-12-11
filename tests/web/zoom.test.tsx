// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fitZoom, useZoom } from '../../src/web/useZoom';
import { ZoomBar } from '../../src/web/ZoomBar';

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe('zoom', () => {
  test('fitZoom makes the paper half the stage: 1064 wide stage, 1200 story → 0.45', () => {
    expect(fitZoom(1064, 1200)).toBe(0.45);
  });

  test('fitZoom stays within 25% and 100%, and is 100% before the stage is measured', () => {
    expect(fitZoom(200, 1200)).toBe(0.25);
    expect(fitZoom(4000, 1200)).toBe(1);
    expect(fitZoom(0, 1200)).toBe(1);
  });

  test('zoom is remembered per activity', () => {
    const a = renderHook(() => useZoom('활동 A', 1064, 1200));
    expect(a.result.current.zoom).toBe(0.45);
    act(() => a.result.current.set(0.7));
    expect(a.result.current.zoom).toBe(0.7);
    a.unmount();
    expect(renderHook(() => useZoom('활동 A', 1064, 1200)).result.current.zoom).toBe(0.7);
    expect(renderHook(() => useZoom('활동 B', 1064, 1200)).result.current.zoom).toBe(0.45);
  });

  test('Ctrl+wheel and Ctrl+plus change the zoom by one step; Ctrl+0 fits', () => {
    const { result } = renderHook(() => useZoom('활동 A', 1064, 1200));
    act(() => { fireEvent.keyDown(document, { key: '=', ctrlKey: true }); });
    expect(result.current.zoom).toBe(0.5);
    act(() => { fireEvent.wheel(document, { deltaY: 100, ctrlKey: true }); });
    act(() => { fireEvent.wheel(document, { deltaY: 100, ctrlKey: true }); });
    expect(result.current.zoom).toBe(0.4);
    act(() => { fireEvent.wheel(document, { deltaY: 100 }); }); // Ctrl 없이는 그냥 굴리기
    expect(result.current.zoom).toBe(0.4);
    act(() => { fireEvent.keyDown(document, { key: '0', ctrlKey: true }); });
    expect(result.current.zoom).toBe(0.45);
  });

  test('zoom never leaves 25%..100%', () => {
    const { result } = renderHook(() => useZoom('활동 A', 1064, 1200));
    act(() => result.current.set(3));
    expect(result.current.zoom).toBe(1);
    act(() => result.current.set(0.01));
    expect(result.current.zoom).toBe(0.25);
  });

  test('ZoomBar shows the percent and its three named buttons', () => {
    const onIn = vi.fn();
    render(<ZoomBar zoom={0.45} onIn={onIn} onOut={vi.fn()} onFit={vi.fn()} />);
    expect(screen.getByText('45%')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '확대' }));
    expect(onIn).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '축소' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '폭에 맞추기' })).toBeTruthy();
  });
});
