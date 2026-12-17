import fs from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { MIN_CROP } from '../../extension/lib/crop.js';
import { extensionIdFromKey, EXTENSION_ID } from '../../src/server/extension';

const dir = new URL('../../extension/', import.meta.url);
const read = (name: string) => fs.readFile(new URL(name, dir), 'utf8');

describe('extension/manifest.json', () => {
  test('asks for exactly the permissions it needs and nothing more', async () => {
    const m = JSON.parse(await read('manifest.json'));
    expect(m.manifest_version).toBe(3);
    expect(m.name).toBe('동호회 글 도구: 짤 보내기');
    expect(m.version).toBe('0.1.0');
    expect(m.permissions).toEqual(['activeTab', 'scripting', 'storage']);
    expect(m.host_permissions).toEqual(['http://127.0.0.1/*', 'http://localhost/*']);
    expect(m.background).toEqual({ service_worker: 'background.js', type: 'module' });
    expect(m.action).toEqual({ default_title: '짤 끌어서 도구로 보내기' });
    expect(m.commands).toEqual({ capture: { suggested_key: { default: 'Alt+Shift+X' }, description: '짤 끌어서 도구로 보내기' } });
    expect(m.options_page).toBe('options.html');
    // key는 Task 6의 것 그대로: 서버가 받는 확장 ID가 여기서 나온다.
    expect(typeof m.key).toBe('string');
    expect(extensionIdFromKey(m.key)).toBe(EXTENSION_ID);
    // 페이지마다 끼어드는 스크립트, 바깥에 여는 자원, 더 넓은 권한은 없다.
    expect(Object.keys(m).sort()).toEqual(
      ['action', 'background', 'commands', 'host_permissions', 'key', 'manifest_version', 'name', 'options_page', 'permissions', 'version'].sort(),
    );
  });

  test('the files it names are there, and the overlay uses the same smallest drag as the crop', async () => {
    for (const name of ['background.js', 'overlay.js', 'options.html', 'options.js', 'lib/crop.js', 'lib/term.js', 'lib/tool.js']) {
      await expect(read(name), name).resolves.toBeTruthy();
    }
    // overlay.js는 모듈이 아니라서(executeScript의 files) lib/crop.js를 가져오지 못한다: 같은 값을 적어 둔다.
    expect(/const MIN_CROP = (\d+);/.exec(await read('overlay.js'))?.[1]).toBe(String(MIN_CROP));
    expect(await read('options.html')).toContain('<script type="module" src="options.js"></script>');
  });
});
