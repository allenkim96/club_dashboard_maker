// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { App } from '../../src/web/App';
import { api } from '../../src/web/api';
import { DRAG_TYPE } from '../../src/web/AssetPane';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** jsdom에는 DragEvent가 없다: 취소할 수 있는 이벤트에 dataTransfer를 붙여 보낸다. */
function drag(type: 'dragover' | 'drop', types: string[], target: EventTarget = document.body) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  const dataTransfer = { types, dropEffect: 'copy', getData: () => '' };
  Object.defineProperty(e, 'dataTransfer', { value: dataTransfer });
  target.dispatchEvent(e);
  return { prevented: e.defaultPrevented, dropEffect: dataTransfer.dropEffect };
}

describe('files dragged in from Explorer', () => {
  test('are refused anywhere on the page so the tab does not navigate away', () => {
    vi.spyOn(api, 'config').mockReturnValue(new Promise(() => {}));
    render(<App />);
    const over = drag('dragover', ['Files']);
    expect(over.prevented).toBe(true);
    expect(over.dropEffect).toBe('none');
    expect(drag('drop', ['Files']).prevented).toBe(true);
    // 글 조각이나 주소를 끌어 와도 같다
    expect(drag('drop', ['text/uri-list']).prevented).toBe(true);
  });

  test('the tool\'s own photo drags are left to the drop targets', () => {
    vi.spyOn(api, 'config').mockReturnValue(new Promise(() => {}));
    render(<App />);
    expect(drag('dragover', [DRAG_TYPE]).prevented).toBe(false);
  });

  test('the guard goes away with the page', () => {
    vi.spyOn(api, 'config').mockReturnValue(new Promise(() => {}));
    const { unmount } = render(<App />);
    unmount();
    expect(drag('drop', ['Files']).prevented).toBe(false);
  });
});
