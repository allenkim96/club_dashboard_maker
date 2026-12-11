import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, explain, type ConfigView, type DirListing } from './api';

type Step = 'folder' | 'members' | 'logo';
const STEPS: { id: Step; label: string }[] = [
  { id: 'folder', label: '동호회 폴더' },
  { id: 'members', label: '회원 이름' },
  { id: 'logo', label: '로고' },
];

const baseName = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;
const parseMembers = (text: string) => [...new Set(text.split(/\r?\n/).map((m) => m.trim()).filter((m) => m !== ''))];

/**
 * 처음 설정(spec 4.8). 동호회 폴더 → 회원 이름 → 로고. 폴더만 건너뛸 수 없다.
 * 나중에 머리줄의 "설정"으로 다시 열면 지금 값을 보여 준다.
 */
export function Setup(props: {
  config: ConfigView;
  firstRun: boolean;
  onChange(config: ConfigView): void;
  onClose(): void;
}): React.JSX.Element {
  const { config, firstRun, onChange, onClose } = props;
  const hasFolder = config.clubRoot !== null && config.club !== null;
  const [step, setStep] = useState<Step>(hasFolder && !firstRun ? 'members' : 'folder');
  const [logoVersion, setLogoVersion] = useState(() => Date.now());
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus();
  }, [step]);

  const next = (s: Step) => (firstRun ? setStep(s) : undefined);
  const club = config.club;

  return (
    <div className="setup">
      <header className="setup-head">
        <h1 className="display setup-title">{firstRun ? '처음 설정' : '설정'}</h1>
        {!firstRun && (
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            닫기
          </button>
        )}
      </header>
      <div className="setup-body">
        <nav aria-label="설정 단계">
          <ol className="tee-steps">
            {STEPS.map((s, i) => {
              const current = s.id === step;
              const reachable = s.id === 'folder' || hasFolder;
              const summary =
                s.id === 'folder'
                  ? hasFolder ? baseName(config.clubRoot!) : '아직 고르지 않음'
                  : s.id === 'members'
                    ? club && club.members.length > 0 ? `${club.members.length}명` : '없음'
                    : club?.logo ? '등록함' : '없음';
              return (
                <li key={s.id} className={current ? 'tee-step is-current' : 'tee-step'}>
                  <button
                    type="button"
                    className="tee-step-btn"
                    aria-current={current ? 'step' : undefined}
                    disabled={!reachable}
                    onClick={() => setStep(s.id)}
                  >
                    <span className="tee-dot" aria-hidden="true" />
                    <span className="tee-step-label">
                      <span className="num">{i + 1}</span> {s.label}
                    </span>
                    <span className="tee-step-value">{summary}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
        <main className="setup-main">
          {step === 'folder' && (
            <FolderStep
              headingRef={heading}
              current={hasFolder ? config.clubRoot : null}
              onPicked={(c) => {
                onChange(c);
                next('members');
              }}
            />
          )}
          {step === 'members' && club && (
            <MembersStep
              headingRef={heading}
              members={club.members}
              firstRun={firstRun}
              onSaved={(members) => {
                onChange({ ...config, club: { ...club, members } });
                next('logo');
              }}
              onSkip={() => setStep('logo')}
            />
          )}
          {step === 'logo' && club && (
            <LogoStep
              headingRef={heading}
              hasLogo={club.logo !== null}
              logoVersion={logoVersion}
              firstRun={firstRun}
              onUploaded={(c) => {
                setLogoVersion(Date.now());
                onChange({ ...config, club: c });
              }}
              onDone={onClose}
            />
          )}
        </main>
      </div>
    </div>
  );
}

type HeadingRef = React.RefObject<HTMLHeadingElement | null>;

function StepHeading(props: { headingRef: HeadingRef; children: string }): React.JSX.Element {
  return (
    <h2 ref={props.headingRef} tabIndex={-1} className="step-title">
      {props.children}
    </h2>
  );
}

function ErrorLine(props: { text: string | null }): React.JSX.Element | null {
  return props.text ? <p className="error-line" role="alert">{props.text}</p> : null;
}

function FolderStep(props: { headingRef: HeadingRef; current: string | null; onPicked(c: ConfigView): void }): React.JSX.Element {
  const [listing, setListing] = useState<DirListing | null>(null);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function open(p: string) {
    setError(null);
    try {
      const l = await api.dirs(p);
      setListing(l);
      setTyped(l.path);
    } catch (e) {
      setError(explain(e, '다른 폴더를 고르세요'));
    }
  }

  useEffect(() => {
    void open(props.current ?? ''); // 처음 한 번만 연다
  }, []);

  async function pick() {
    if (!listing || listing.path === '') return;
    setBusy(true);
    setError(null);
    try {
      props.onPicked(await api.setClubRoot(listing.path));
    } catch (e) {
      setError(explain(e, '다른 폴더를 고르세요'));
    } finally {
      setBusy(false);
    }
  }

  function onGo(e: FormEvent) {
    e.preventDefault();
    if (typed.trim() !== '') void open(typed.trim());
  }

  const atDrives = listing !== null && listing.path === '';
  const chosen = listing !== null && props.current !== null && listing.path === props.current;

  return (
    <section className="step">
      <StepHeading headingRef={props.headingRef}>동호회 폴더</StepHeading>
      <p className="step-lead">활동 폴더들이 들어 있는 동호회 폴더를 열고 "이 폴더로 정하기"를 누르세요.</p>

      <form className="path-row" onSubmit={onGo}>
        <label className="sr-only" htmlFor="folder-path">폴더 경로</label>
        <input
          id="folder-path"
          className="input path-input"
          value={typed}
          placeholder="경로를 붙여 넣고 Enter"
          onChange={(e) => setTyped(e.target.value)}
          spellCheck={false}
        />
        <button type="submit" className="btn btn-quiet">열기</button>
      </form>

      <div className="folder-list" role="group" aria-label={atDrives ? '드라이브' : `${listing?.path ?? ''} 안의 폴더`}>
        {listing === null ? (
          <p className="folder-empty">폴더를 읽는 중입니다.</p>
        ) : (
          <ul>
            {listing.parent !== null && (
              <li>
                <button type="button" className="folder-row folder-up" onClick={() => void open(listing.parent!)}>
                  {listing.parent === '' ? '드라이브 목록으로' : '한 단계 위로'}
                </button>
              </li>
            )}
            {listing.dirs.map((d) => {
              const sep = listing.path.includes('\\') ? '\\' : '/';
              const target = atDrives ? d : `${listing.path.replace(/[\\/]+$/, '')}${sep}${d}`;
              return (
                <li key={d}>
                  <button type="button" className="folder-row" onClick={() => void open(target)}>
                    <span className="folder-icon" aria-hidden="true" />
                    {d}
                  </button>
                </li>
              );
            })}
            {listing.dirs.length === 0 && <li className="folder-empty">안에 폴더가 없습니다.</li>}
          </ul>
        )}
      </div>

      <ErrorLine text={error} />
      <div className="step-actions">
        <button type="button" className="btn btn-primary" disabled={!listing || atDrives || busy} onClick={() => void pick()}>
          이 폴더로 정하기
        </button>
        {chosen && <span className="step-done">지금 정해 둔 폴더입니다.</span>}
      </div>
    </section>
  );
}

function MembersStep(props: {
  headingRef: HeadingRef; members: string[]; firstRun: boolean; onSaved(m: string[]): void; onSkip(): void;
}): React.JSX.Element {
  const [text, setText] = useState(props.members.join('\n'));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const count = parseMembers(text).length;

  async function save() {
    setError(null);
    try {
      const club = await api.setMembers(parseMembers(text));
      setText(club.members.join('\n'));
      setSaved(true);
      props.onSaved(club.members);
    } catch (e) {
      setError(explain(e, '잠시 뒤 다시 저장하세요'));
    }
  }

  return (
    <section className="step">
      <StepHeading headingRef={props.headingRef}>회원 이름</StepHeading>
      <p className="step-lead">한 줄에 한 명씩 적습니다. 사진에 이름을 붙일 때 이 목록에서 고릅니다.</p>
      <label className="sr-only" htmlFor="members">회원 이름 목록</label>
      <textarea
        id="members"
        className="input members-input"
        rows={10}
        value={text}
        placeholder={'Theo\nEaton\n김민수'}
        onChange={(e) => {
          setText(e.target.value);
          setSaved(false);
        }}
      />
      <p className="step-note num">{count}명</p>
      <ErrorLine text={error} />
      <div className="step-actions">
        <button type="button" className="btn btn-primary" onClick={() => void save()}>
          {props.firstRun ? '저장하고 다음' : '저장'}
        </button>
        {props.firstRun && (
          <button type="button" className="btn btn-quiet" onClick={props.onSkip}>건너뛰기</button>
        )}
        {saved && !props.firstRun && <span className="step-done" role="status">저장했습니다.</span>}
      </div>
    </section>
  );
}

function LogoStep(props: {
  headingRef: HeadingRef; hasLogo: boolean; logoVersion: number; firstRun: boolean;
  onUploaded(c: NonNullable<ConfigView['club']>): void; onDone(): void;
}): React.JSX.Element {
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function upload(file: File | undefined) {
    if (!file) return;
    setError(null);
    try {
      props.onUploaded(await api.uploadLogo(file));
      setDone(true);
    } catch (e) {
      setError(explain(e, 'PNG나 JPG 이미지를 고르세요'));
    } finally {
      if (input.current) input.current.value = '';
    }
  }

  return (
    <section className="step">
      <StepHeading headingRef={props.headingRef}>로고</StepHeading>
      <p className="step-lead">긴 이미지의 맨 끝에 붙습니다. 배경이 투명한 PNG가 가장 잘 어울립니다.</p>
      <div className="logo-box">
        {props.hasLogo ? (
          <img className="logo-preview" src={api.logoUrl(props.logoVersion)} alt="지금 등록된 로고" />
        ) : (
          <span className="logo-none">등록된 로고가 없습니다.</span>
        )}
      </div>
      <ErrorLine text={error} />
      <div className="step-actions">
        <label className="btn btn-quiet file-btn">
          {props.hasLogo ? '다른 이미지로 바꾸기' : '로고 이미지 고르기'}
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            className="sr-only"
            onChange={(e) => void upload(e.target.files?.[0])}
          />
        </label>
        <button type="button" className="btn btn-primary" onClick={props.onDone}>
          {props.firstRun ? '마치기' : '닫기'}
        </button>
        {done && <span className="step-done" role="status">로고를 등록했습니다.</span>}
      </div>
    </section>
  );
}
