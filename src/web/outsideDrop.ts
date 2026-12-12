import type { AssetInfo } from '../core/library';
import { api, ApiError } from './api';

/**
 * 브라우저 밖(탐색기, 카카오톡 PC, 웹 페이지)에서 끌어 온 파일(약속: docs/superpowers/specs/2026-12-12-photo-folder-design.md 2.4절, 7절).
 * 놓으면 먼저 연 폴더에 복사하고, 그다음은 목록의 사진·영상을 같은 곳에 놓았을 때와 똑같이 한다.
 * 목록 끌기(DRAG_TYPE)는 Files나 링크를 싣지 않고, 이 페이지의 그림은 끌 수 없게 해 두었으므로 이 둘이 실려 있으면 밖에서 온 것이다.
 */

type Dragging = { dataTransfer: Pick<DataTransfer, 'types'> & { items?: ArrayLike<Pick<DataTransferItem, 'kind' | 'type'>>; files?: ArrayLike<File> } | null };

export const LINK_ONLY_MESSAGE = '파일이 아니라 링크라서 넣을 수 없습니다. 먼저 내려받아 폴더에 넣어 주세요.';
/** 서버의 415 문장과 같다. 목록에 보이는 종류만 받는다. */
export const KIND_MESSAGE = '사진(jpg·jpeg·png·gif)과 영상(mp4·mov)만 넣을 수 있습니다';
const ACCEPTED = /\.(jpe?g|png|gif|mp4|mov)$/i;
const NAMES_SHOWN = 3;

/** 끄는 동안(내용은 못 읽고 종류만 안다) 밖에서 온 파일이나 링크가 실려 있는가. */
export function carriesOutside(e: Dragging): boolean {
  const types = Array.from(e.dataTransfer?.types ?? []);
  return types.includes('Files') || types.includes('text/uri-list');
}

/** 밖에서 온 것이 모두 영상인가: 영상은 사진 묶음에 더할 수 없어 넣기 자리로 본다(목록의 영상과 같다). */
export function outsideIsVideo(e: Dragging): boolean {
  const items = Array.from(e.dataTransfer?.items ?? []).filter((i) => i.kind === 'file');
  return items.length > 0 && items.every((i) => i.type.startsWith('video/'));
}

/** 놓은 것: 파일(놓은 차례대로). 파일 없이 링크만 왔으면 linkOnly. */
export type OutsideDrop = { files: File[]; linkOnly: boolean };

export function readOutside(e: Dragging): OutsideDrop {
  const files = Array.from(e.dataTransfer?.files ?? []);
  return { files, linkOnly: files.length === 0 };
}

export type Refusal = { name: string; reason: string };

/**
 * 파일을 놓은 차례대로 하나씩 연 폴더에 복사한다(서버가 같은 이름이면 `이름 (2)`로 새로 만든다).
 * 목록에 보이지 않는 종류는 보내지 않는다(서버도 415로 거절한다). 서버에 닿지 못하면 남은 파일은 보내지 않는다.
 * onStep(done, total): 파일 하나를 마칠 때마다.
 */
export async function copyIntoFolder(
  activity: string,
  files: File[],
  onStep?: (done: number, total: number) => void,
): Promise<{ added: AssetInfo[]; refused: Refusal[] }> {
  const added: AssetInfo[] = [];
  const refused: Refusal[] = [];
  let offline: string | null = null;
  for (const [i, f] of files.entries()) {
    if (offline !== null) refused.push({ name: f.name, reason: offline });
    else if (!ACCEPTED.test(f.name)) refused.push({ name: f.name, reason: KIND_MESSAGE });
    else {
      try {
        added.push(await api.addFile(activity, f));
      } catch (e) {
        const reason = e instanceof ApiError ? e.message : '알 수 없는 오류가 발생했습니다';
        if (e instanceof ApiError && e.status === 0) offline = reason;
        refused.push({ name: f.name, reason });
      }
    }
    onStep?.(i + 1, files.length);
  }
  return { added, refused };
}

const sentence = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);

/** 받지 못한 파일을 이름을 대며 알리는 문장. 같은 까닭끼리 묶고, 이름이 많으면 앞의 몇 개만 적는다. 다 받았으면 null. */
export function refusalText(refused: Refusal[]): string | null {
  if (refused.length === 0) return null;
  const byReason = new Map<string, string[]>();
  for (const r of refused) byReason.set(r.reason, [...(byReason.get(r.reason) ?? []), r.name]);
  return [...byReason]
    .map(([reason, names]) => {
      const shown = names.slice(0, NAMES_SHOWN).join(', ');
      const more = names.length > NAMES_SHOWN ? ` 외 ${names.length - NAMES_SHOWN}개` : '';
      return `넣지 못한 파일: ${shown}${more}. ${sentence(reason)}`;
    })
    .join(' ');
}
