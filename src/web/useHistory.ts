import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type HistoryView } from './api';

/**
 * 작업 내역을 읽지 못했을 때(옛 서버 등)의 화면 문장.
 * 서버가 이유와 할 일을 말해 주는 거절은 그 문장을 그대로 쓴다:
 * 503 기록 파일이 잠김, 409 기록 파일 자리에 폴더가 있음 또는 더 새 도구의 문서.
 */
export const HISTORY_UNREADABLE = '작업 내역을 읽지 못했습니다';

/** view: 서버가 준 작업 내역(아직 모르면 null). failed: 읽지 못했을 때 보여 줄 문장. reload: 다시 읽는다. */
export type HistoryState = { view: HistoryView | null; failed: string | null; reload(): void };

/** 문서의 rev가 바뀔 때마다(명령, 되돌리기, 다른 창), 그리고 reload를 부르면 작업 내역을 다시 읽는다. 늦게 온 옛 답은 버린다. */
export function useHistory(activity: string, rev: number | null): HistoryState {
  const [state, setState] = useState<{ view: HistoryView | null; failed: string | null }>({ view: null, failed: null });
  const [tries, setTries] = useState(0);

  useEffect(() => {
    if (rev === null) return;
    let alive = true;
    api.history(activity).then(
      (view) => alive && setState({ view, failed: null }),
      (e: unknown) => alive && setState({ view: null, failed: e instanceof ApiError && (e.status === 503 || e.status === 409) ? e.message : HISTORY_UNREADABLE }),
    );
    return () => {
      alive = false;
    };
  }, [activity, rev, tries]);

  const reload = useCallback(() => {
    setState((s) => ({ ...s, failed: null }));
    setTries((n) => n + 1);
  }, []);

  return { ...state, reload };
}
