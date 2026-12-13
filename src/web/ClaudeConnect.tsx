import { useEffect, useRef, useState } from 'react';
import { api, explain, type ClaudeSetup } from './api';
import { Icon } from './Icon';

/** 복사했다는 표시가 머무는 시간. */
const COPIED_MS = 2000;
export const COPY_FAILED = '복사하지 못했습니다. 글자를 골라 놓았으니 Ctrl+C로 복사하세요.';

/** 글 상자 하나와 그 복사 단추. 복사가 막히면 글자를 골라 두어 Ctrl+C로 바로 복사하게 한다. */
function CopyBox(props: { label: string; text: string }): React.JSX.Element {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLPreElement>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  function done() {
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
  }

  async function copy() {
    setFailed(false);
    try {
      if (!navigator.clipboard) throw new Error('no clipboard');
      await navigator.clipboard.writeText(props.text);
      done();
    } catch {
      // 클립보드 권한이 막힌 브라우저: 글자를 골라 옛 복사 명령을 써 보고, 그것도 안 되면 Ctrl+C를 안내한다
      const sel = window.getSelection();
      if (box.current && sel) {
        box.current.focus(); // 초점을 먼저 옮긴다: 고른 뒤에 옮기면 고른 것이 풀릴 수 있다
        sel.selectAllChildren(box.current);
      }
      if (typeof document.execCommand === 'function' && document.execCommand('copy')) done();
      else setFailed(true);
    }
  }

  return (
    <>
      <div className="connect-code">
        <pre ref={box} tabIndex={0} aria-label={props.label}>{props.text}</pre>
        <button
          type="button"
          className={`btn btn-ghost connect-copy${copied ? ' is-done' : ''}`}
          aria-label={copied ? `${props.label} 복사했습니다` : `${props.label} 복사`}
          onClick={() => void copy()}
        >
          <Icon name={copied ? 'check' : 'copy'} size={16} />
          {copied ? '복사했습니다' : '복사'}
        </button>
      </div>
      {failed && <p className="error-line connect-failed">{COPY_FAILED}</p>}
    </>
  );
}

/**
 * 설정의 "Claude와 연결": 이 PC의 도구 폴더 경로가 채워진 등록 내용을 보여 주고 복사하게 한다(README "Claude와 함께 쓰기"와 같은 내용).
 * 저장소 주소가 아니라 이 PC의 경로가 필요하다: Claude는 이 폴더의 bin/mcp.mjs를 실행하고, 그것이 이 도구를 켠다.
 */
export function ClaudeConnect(): React.JSX.Element {
  const [setup, setSetup] = useState<ClaudeSetup | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api.claudeSetup().then(
      (s) => alive && setSetup(s),
      (e: unknown) => alive && setError(explain(e, '도구를 다시 실행하세요')),
    );
    return () => {
      alive = false;
    };
  }, []);

  return (
    <section className="settings-body step connect" aria-labelledby="connect-title">
      <h2 id="connect-title" className="step-title">Claude와 연결</h2>
      <p className="step-lead">
        Claude 앱에 이 도구를 한 번 등록하면, Claude가 사진 폴더를 살펴보고 등록 글 초안을 씁니다. 아래 내용에는 이 PC의 도구 폴더 경로가 이미 들어 있습니다.
      </p>
      {error && <p className="error-line" role="alert">{error}</p>}
      {!setup && !error && <p className="step-note">등록 내용을 읽는 중입니다.</p>}
      {setup && (
        <>
          <div className="connect-way">
            <h3 className="connect-name">Claude 데스크톱 앱</h3>
            <ol className="connect-steps">
              <li>Claude 앱에서 설정 → 개발자 → 설정 편집을 누릅니다.</li>
              <li>
                열린 <span className="connect-file">claude_desktop_config.json</span>에 아래 내용을 넣고 저장합니다. 이미 다른 내용이 있으면{' '}
                <span className="connect-file">"mcpServers"</span> 안에 <span className="connect-file">"club-post-maker"</span> 항목만 더합니다.
              </li>
              <li>앱을 완전히 끄고(알림 영역의 Claude 아이콘에서 종료) 다시 켭니다.</li>
            </ol>
            <CopyBox label="Claude 데스크톱 앱 설정 내용" text={setup.desktopConfig} />
            <p className="step-note">
              node를 찾지 못한다고 나오면 <span className="connect-file">"node"</span> 자리에 이 PC의 node 경로{' '}
              <span className="connect-file">{setup.nodePath}</span>를 적습니다.
            </p>
          </div>
          <div className="connect-way">
            <h3 className="connect-name">Claude Code</h3>
            <ol className="connect-steps">
              <li>터미널에서 아래 명령을 한 번 실행합니다.</li>
              <li>그다음부터 어느 폴더에서 Claude Code를 켜도 이 도구가 연결됩니다.</li>
            </ol>
            <CopyBox label="Claude Code 명령" text={setup.claudeCode} />
          </div>
          <p className="step-note">
            등록한 뒤 Claude에게 "○○ 폴더로 등록 초안 만들어 줘"라고 말합니다. Claude에게는 크기를 줄인 사진만 가고, 원본은 이 PC 밖으로 나가지 않습니다.
          </p>
        </>
      )}
    </section>
  );
}
