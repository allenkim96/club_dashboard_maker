/** 화면 장치에 쓰는 선 아이콘 한 벌. 24 격자, 굵기 1.7, 색은 글자 색을 따른다. */

const GEAR = 'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z';

const p = (d: string) => <path key={d} d={d} />;
const r = (x: number, y: number, w: number, h: number, rx = 1) => <rect key={`${x}-${y}-${w}`} x={x} y={y} width={w} height={h} rx={rx} />;
/** 칠한 네모: 다른 칸 위에 올라앉은 작은 사진 */
const s = (x: number, y: number, w: number, h: number, rx = 1) => (
  <rect key={`s${x}-${y}-${w}`} x={x} y={y} width={w} height={h} rx={rx} fill="currentColor" stroke="none" />
);
const c = (cx: number, cy: number, radius: number, solid = false) => (
  <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={radius} fill={solid ? 'currentColor' : 'none'} stroke={solid ? 'none' : undefined} />
);

const SHAPES = {
  back: [p('M15 6l-6 6 6 6')],
  image: [r(3, 5, 18, 14, 2), c(8.5, 10, 1.5), p('M21 16l-5-5-8 8')],
  video: [r(3, 6, 13, 12, 2), p('M16 10.5l5-3v9l-5-3')],
  type: [p('M5 7V5h14v2'), p('M12 5v14'), p('M9 19h6')],
  gear: [p(GEAR), c(12, 12, 3)],
  undo: [p('M9 14L4 9l5-5'), p('M4 9h10.5a5.5 5.5 0 0 1 0 11H11')],
  redo: [p('M15 14l5-5-5-5'), p('M20 9H9.5a5.5 5.5 0 0 0 0 11H13')],
  /** 작업 내역: 한 일의 목록 */
  steps: [p('M9 6h11'), p('M9 12h11'), p('M9 18h11'), c(4.5, 6, 1.3, true), c(4.5, 12, 1.3, true), c(4.5, 18, 1.3, true)],
  /** 버전 기록: 거꾸로 도는 시계 */
  history: [p('M3.5 12a8.5 8.5 0 1 0 2.6-6.1'), p('M3 4.5V9h4.5'), p('M12 7.5V12l3 2')],
  /** 작업 파일 */
  file: [p('M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z'), p('M14 3v5h5'), p('M9 13h6'), p('M9 17h4')],
  upload: [p('M12 15V3'), p('M7 8l5-5 5 5'), p('M5 21h14')],
  caret: [p('M7 10l5 5 5-5')],
  download: [p('M12 3v12'), p('M7 10l5 5 5-5'), p('M5 21h14')],
  plus: [p('M12 5v14'), p('M5 12h14')],
  minus: [p('M5 12h14')],
  grip: [c(9, 6, 1.4, true), c(15, 6, 1.4, true), c(9, 12, 1.4, true), c(15, 12, 1.4, true), c(9, 18, 1.4, true), c(15, 18, 1.4, true)],
  trash: [p('M3 6h18'), p('M8 6V4h8v2'), p('M6 6l1 14h10l1-14'), p('M10 11v6'), p('M14 11v6')],
  check: [p('M5 12.5l4.5 4.5L19 7')],
  user: [c(12, 8, 4), p('M4 21a8 8 0 0 1 16 0')],
  title: [r(3, 4, 18, 16, 2), p('M7 9h7'), p('M7 13h4')],
  /** 글 상자: 고른 칸의 네 모서리 안에 여러 줄 글 */
  note: [p('M4 8V4h4'), p('M16 4h4v4'), p('M20 16v4h-4'), p('M8 20H4v-4'), p('M8 9.5h8'), p('M8 12.5h8'), p('M8 15.5h5')],
  fit: [p('M4 9V4h5'), p('M20 9V4h-5'), p('M4 15v5h5'), p('M20 15v5h-5')],
  folder: [p('M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z')],
  copy: [r(9, 9, 11, 11, 2), p('M5 15V5a2 2 0 0 1 2-2h8')],
  close: [p('M6 6l12 12'), p('M18 6L6 18')],
  chevron: [p('M9 6l6 6-6 6')],
  'chevron-left': [p('M15 6l-6 6 6 6')],
  rotate: [p('M20 11a8 8 0 1 0-2.3 6.3'), p('M20 4v7h-7')],
  /** 자르기: 엇갈려 겹친 두 직각(자르는 틀) */
  crop: [p('M6 2v14a2 2 0 0 0 2 2h14'), p('M18 22V8a2 2 0 0 0-2-2H2')],
  play: [p('M8 5.5v13l10.5-6.5z')],
  pause: [p('M9 5v14'), p('M15 5v14')],
  layers: [p('M12 3l9 5-9 5-9-5z'), p('M3 13l9 5 9-5')],
  scissors: [c(6, 6, 3), c(6, 18, 3), p('M20 4L8.12 15.88'), p('M14.47 14.48L20 20'), p('M8.12 8.12L12 12')],
  'layout-auto': [r(3, 4, 18, 16, 1.5), p('M9 15l3-6 3 6'), p('M10 13h4')],
  'layout-row': [r(3, 6, 8, 12), r(13, 6, 8, 12)],
  'layout-column': [r(5, 3, 14, 8), r(5, 13, 14, 8)],
  'layout-bigTop': [r(3, 3, 18, 10), r(3, 15, 8, 6), r(13, 15, 8, 6)],
  'layout-grid': [r(3, 3, 8, 8), r(13, 3, 8, 8), r(3, 13, 8, 8), r(13, 13, 8, 8)],
  'layout-half': [r(3, 3, 9, 18)],
  'layout-bigSide': [r(3, 4, 11, 16), r(16, 4, 5, 7), r(16, 13, 5, 7)],
  'layout-bigCenter': [r(8, 4, 8, 16), r(3, 4, 3, 7), r(3, 13, 3, 7), r(18, 4, 3, 7), r(18, 13, 3, 7)],
  /** 가지런한 줄: 줄마다 높이가 같고 폭이 다르다 */
  'layout-justified': [r(3, 4, 6, 7), r(11, 4, 10, 7), r(3, 13, 11, 7), r(16, 13, 5, 7)],
  /** 벽돌 쌓기: 두 단의 높이가 엇갈린다 */
  'layout-masonry': [r(3, 3, 8, 10), r(3, 15, 8, 6), r(13, 3, 8, 6), r(13, 11, 8, 10)],
  'layout-grid3': [r(3, 6, 5, 5), r(9.5, 6, 5, 5), r(16, 6, 5, 5), r(3, 13, 5, 5), r(9.5, 13, 5, 5), r(16, 13, 5, 5)],
  /** 속 사진: 큰 사진 위에 흰 테두리 작은 사진 */
  'layout-inset': [r(3, 4, 18, 16, 1.5), s(12, 11, 6, 6, 0.8)],
  'layout-panorama': [r(3, 4, 18, 4), r(3, 10, 18, 4), r(3, 16, 18, 4)],
  /** 동그라미 얼굴: 동그라미와 그 아래 이름 줄 */
  'layout-circles': [c(7.5, 9, 3.5), c(16.5, 9, 3.5), p('M5 16.5h5'), p('M14 16.5h5')],
} as const;

export type IconName = keyof typeof SHAPES;

export function Icon(props: { name: IconName; size?: number }): React.JSX.Element {
  const size = props.size ?? 18;
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {SHAPES[props.name]}
    </svg>
  );
}
