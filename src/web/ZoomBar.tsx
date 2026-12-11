import { Icon } from './Icon';
import { ZOOM } from './useZoom';

/** 작업 면 아래의 배율 띠: 축소, 지금 배율, 확대, 폭에 맞추기. */
export function ZoomBar(props: { zoom: number; onIn(): void; onOut(): void; onFit(): void }): React.JSX.Element {
  const percent = Math.round(props.zoom * 100);
  return (
    <div className="zoom-bar float" role="group" aria-label="보기 배율">
      <button type="button" className="icon-btn" aria-label="축소" title="축소 (Ctrl+-)" disabled={props.zoom <= ZOOM.min} onClick={props.onOut}>
        <Icon name="minus" size={16} />
      </button>
      <output className="zoom-value num" aria-live="polite" key={percent}>{percent}%</output>
      <button type="button" className="icon-btn" aria-label="확대" title="확대 (Ctrl++)" disabled={props.zoom >= ZOOM.max} onClick={props.onIn}>
        <Icon name="plus" size={16} />
      </button>
      <span className="bar-sep" aria-hidden="true" />
      <button type="button" className="icon-btn" aria-label="폭에 맞추기" title="폭에 맞추기 (Ctrl+0)" onClick={props.onFit}>
        <Icon name="fit" size={16} />
      </button>
    </div>
  );
}
