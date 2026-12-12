import { useCallback, useEffect, useRef, useState } from 'react';
import type { Command } from '../core/commands';
import type { Story } from '../core/types';
import { api, explain, type JumpTo } from './api';

const RETRY = '잠시 뒤 다시 해 보세요';

/**
 * 서버가 돌려준 문서가 유일한 상태다. 명령은 서버에 보내고 그 답으로 바꾼다.
 * onRev로 바깥 변경(다른 창, 다음 단계의 Claude)을 받아 다시 읽는다.
 * 실패하면 error에 한 문장을 두고 문서는 그대로 둔다.
 */
export function useStory(activity: string): {
  story: Story | null;
  /** 서버가 받았으면 true, 실패했으면(error에 문장) false */
  run(cmd: Command): Promise<boolean>;
  undo(): void;
  redo(): void;
  /** 작업 내역에서 고른 단계로 한 번에 간다. */
  jump(to: JumpTo): void;
  /** 다른 곳(버전 되돌리기, 작업 파일 불러오기)에서 서버가 돌려준 문서를 받아들인다. */
  adopt(next: Story): void;
  error: string | null;
  /** 보낸 명령이 답을 기다리는 중 */
  busy: boolean;
} {
  const [story, setStory] = useState<Story | null>(null);
  const [error, setError] = useState<string | null>(null);
  const current = useRef<Story | null>(null);
  const alive = useRef(true);
  const [out, setOut] = useState(0);

  // rev는 늘기만 하므로, 늦게 도착한 옛 답은 버린다.
  const accept = useCallback((next: Story) => {
    if (!alive.current) return;
    if (current.current && next.rev < current.current.rev) return;
    current.current = next;
    setStory(next);
    setError(null);
  }, []);

  const fail = useCallback((e: unknown) => {
    if (alive.current) setError(explain(e, RETRY));
  }, []);

  useEffect(() => {
    alive.current = true;
    current.current = null;
    setStory(null);
    setError(null);
    setOut(0);
    const load = () => api.story(activity).then(accept, (e: unknown) => {
      if (alive.current) setError(explain(e, current.current ? RETRY : '폴더가 옮겨졌다면 새 자리에서 다시 여세요'));
    });
    void load();
    const stop = api.onRev(activity, (rev) => {
      if (rev !== current.current?.rev) void load();
    });
    return () => {
      alive.current = false;
      stop();
    };
  }, [activity, accept]);

  const run = useCallback(async (cmd: Command): Promise<boolean> => {
    setOut((n) => n + 1);
    try {
      accept(await api.command(activity, cmd));
      return true;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      if (alive.current) setOut((n) => n - 1);
    }
  }, [activity, accept, fail]);

  const step = useCallback((kind: 'undo' | 'redo') => {
    api[kind](activity).then((s) => {
      if (s) accept(s); // 되돌릴 것이 없으면(204) 아무것도 바꾸지 않는다
    }, fail);
  }, [activity, accept, fail]);

  const undo = useCallback(() => step('undo'), [step]);
  const redo = useCallback(() => step('redo'), [step]);
  const jump = useCallback((to: JumpTo) => {
    api.jump(activity, to).then(accept, fail);
  }, [activity, accept, fail]);

  return { story, run, undo, redo, jump, adopt: accept, error, busy: out > 0 };
}
