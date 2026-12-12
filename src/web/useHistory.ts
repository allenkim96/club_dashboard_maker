import { useEffect, useState } from 'react';
import { api, type HistoryView } from './api';

/** view: 서버가 준 작업 내역(아직 모르면 null). failed: 읽지 못했다(옛 서버 등). */
export type HistoryState = { view: HistoryView | null; failed: boolean };

/** 문서의 rev가 바뀔 때마다(명령, 되돌리기, 다른 창) 작업 내역을 다시 읽는다. 늦게 온 옛 답은 버린다. */
export function useHistory(activity: string, rev: number | null): HistoryState {
  const [state, setState] = useState<HistoryState>({ view: null, failed: false });

  useEffect(() => {
    if (rev === null) return;
    let alive = true;
    api.history(activity).then(
      (view) => alive && setState({ view, failed: false }),
      () => alive && setState({ view: null, failed: true }),
    );
    return () => {
      alive = false;
    };
  }, [activity, rev]);

  return state;
}
