import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { flatten, openImage, paint, selectBox, type Box, type Mark } from '../services/imageReview';
import { NativeDialog, NativeDialogActions, NativeDialogContent, NativeDialogTitle } from './NativeDialog';
import { BannerAlert, useCompactLayout } from './StartupPrimitives';

interface Props {
  files: File[];
  mixed: boolean;
  otherFiles: string[];
  disabled?: boolean;
  remaining: number;
  limit: number;
  cancel: () => void;
  approve: (files: File[]) => void;
}

const blank: Box = { left: 0, top: 0, width: 0, height: 0 };

export function ImageReview(props: Props) {
  const [done, setDone] = useState<File[]>([]);
  const index = done.length;
  const compact = useCompactLayout();
  return <NativeDialog open fullScreen={compact} fullWidth maxWidth="md" aria-labelledby="wf-image-title" onClose={props.cancel}>
    <NativeDialogTitle id="wf-image-title">Review image {index + 1} of {props.files.length}</NativeDialogTitle>
    <ImageEditor key={index} {...props} index={index} used={done.reduce((sum, file) => sum + file.size, 0)}
      finish={file => {
        const next = [...done, file];
        if (next.length === props.files.length) props.approve(next);
        else setDone(next);
      }} />
  </NativeDialog>;
}

function ImageEditor({ files, index, used, disabled, remaining, limit, mixed, otherFiles, cancel, finish }: Props & {
  index: number; used: number; finish: (file: File) => void;
}) {
  const file = files[index];
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ id: number; start: number[] } | null>(null);
  const mouse = useRef<AbortController | null>(null);
  const alive = useRef(false);
  const [image, setImage] = useState<ImageBitmap>();
  const [marks, setMarks] = useState<Mark[]>([]);
  const [box, setBox] = useState<Box>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const crop = marks.filter(item => item.crop).slice(-1)[0]?.box;
  const area = crop ?? { ...blank, width: image?.width ?? 0, height: image?.height ?? 0 };
  const selected = box && box.width > 0 && box.height > 0 && box.left >= 0 && box.top >= 0
    && box.left + box.width <= area.width && box.top + box.height <= area.height && Object.values(box).every(Number.isInteger);
  const last = index + 1 === files.length;
  const unavailable = saving || !image || disabled;
  const failure = 'This image could not be read. Choose a smaller JPG, PNG or WebP image up to 40 megapixels.';

  useEffect(() => {
    let ended = false;
    alive.current = true;
    let bitmap: ImageBitmap | undefined;
    void openImage(file).then(source => {
      if (ended) { source.close(); return; }
      bitmap = source;
      setImage(source);
    }, () => { if (!ended) setError(failure); });
    return () => { ended = true; alive.current = false; mouse.current?.abort(); bitmap?.close(); };
  }, [file]);

  useEffect(() => {
    if (!image || !canvas.current) return;
    const view = crop ?? { ...blank, width: image.width, height: image.height };
    try {
      paint(canvas.current, image, view, marks, Math.min(1, 1400 / view.width, 960 / view.height));
    } catch {
      queueMicrotask(() => { if (alive.current) { setError(failure); setImage(undefined); } });
    }
  }, [image, marks, crop]);

  const change = (next: Mark[]) => {
    setBox(undefined);
    setError('');
    setMarks(next);
  };
  const mark = (crop: boolean) => {
    if (box && selected) change([...marks, { crop, box: { ...box, left: area.left + box.left, top: area.top + box.top } }]);
  };
  const position = (event: { clientX: number; clientY: number }) => {
    const rect = canvas.current!.getBoundingClientRect();
    return [
      Math.min(area.width, Math.max(0, (event.clientX - rect.left) * area.width / rect.width)),
      Math.min(area.height, Math.max(0, (event.clientY - rect.top) * area.height / rect.height)),
    ];
  };
  const draw = (event: PointerEvent<HTMLCanvasElement>) => {
    if (drag.current?.id === event.pointerId) setBox(selectBox(drag.current.start, position(event)));
  };
  // Touch-capable Firefox can dispatch a mouse drag without pointer events.
  const startMouse = (event: React.MouseEvent<HTMLCanvasElement>) => {
    if (unavailable || drag.current || event.button !== 0) return;
    event.preventDefault();
    const start = position(event);
    setBox(blank);
    mouse.current?.abort();
    const controller = mouse.current = new AbortController();
    const { signal } = controller;
    const move = (e: MouseEvent) => { if (canvas.current) setBox(selectBox(start, position(e))); };
    window.addEventListener('mousemove', move, { signal });
    window.addEventListener('mouseup', e => { move(e); controller.abort(); }, { signal });
    window.addEventListener('blur', () => controller.abort(), { signal });
  };
  const approve = async () => {
    if (!image || unavailable || box || drag.current) return;
    setSaving(true);
    try {
      const result = await flatten(image, area, marks, index);
      if (!alive.current) return;
      if (result.size > limit || result.size + used > remaining) {
        setError('The reviewed PNG exceeds the file or combined image limit. Crop it further or choose fewer images.');
      } else finish(result);
    } catch {
      if (alive.current) setError('Could not prepare the PNG. Crop and try again. Nothing was uploaded.');
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  return <>
    <NativeDialogContent dividers>
      <div className="wf-stack">
        <p className="wf-note">Drag over an area or enter pixels below. Crop to keep it or cover it to hide private details.
          Each image uploads as a flattened PNG. Its original filename and metadata stay here.</p>
        {!mixed && otherFiles.length > 0 && <p className="wf-note" style={{ overflowWrap: 'anywhere' }}>
          This also uploads the following files unchanged. {otherFiles.join(', ')}
        </p>}
        {error && <BannerAlert severity="error" role="alert">{error}</BannerAlert>}
        {!image && !error && <span role="status">Opening image locally…</span>}
        {image && <>
          <div className="wf-detail" role="status" style={{ overflowWrap: 'anywhere' }}>
            {file.name} · {area.width} × {area.height} px · {marks.filter(m => !m.crop).length} covered
          </div>
          <div style={{ position: 'relative', alignSelf: 'center', maxWidth: '100%', outline: '1px solid var(--wf-border)' }}>
            <canvas ref={canvas} aria-label="Image preview" role="img"
              style={{ display: 'block', maxWidth: '100%', maxHeight: '40dvh', touchAction: 'none', cursor: 'crosshair' }}
              onMouseDown={startMouse} onPointerDown={e => {
                if (unavailable || e.button !== 0 || drag.current) return;
                e.preventDefault();
                mouse.current?.abort();
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = { id: e.pointerId, start: position(e) };
                setBox(blank);
              }}
              onPointerMove={draw} onPointerUp={e => {
                if (e.pointerId !== drag.current?.id) return;
                draw(e);
                drag.current = null;
              }} onLostPointerCapture={() => { drag.current = null; }} />
            {selected && box && <div aria-hidden style={{
              position: 'absolute', pointerEvents: 'none', border: '2px dashed #fff', background: 'rgba(15,108,189,.2)',
              outline: '2px solid #0f6cbd', left: 100 * box.left / area.width + '%', top: 100 * box.top / area.height + '%',
              width: 100 * box.width / area.width + '%', height: 100 * box.height / area.height + '%',
            }} />}
          </div>
          <div className="wf-row" role="group" aria-label="Selection in pixels">
            {(['left','top','width','height'] as const).map(key => (
              <label key={key} className="wf-field-label" style={{ flex: 1, minWidth: 50 }}>
                {key[0].toUpperCase() + key.slice(1)}
                <input className="wf-field-control" style={{ padding: 6 }} type="number" inputMode="numeric"
                  max={key === 'left' || key === 'width' ? area.width : area.height}
                  min={key === 'left' || key === 'top' ? 0 : 1} value={box?.[key] ?? ''} disabled={unavailable}
                  onChange={e => setBox({ ...(box ?? blank), [key]: Number(e.target.value) })} />
              </label>
            ))}
          </div>
          <div className="wf-row">
            <button type="button" className="wf-btn wf-btn-outlined wf-btn-sm" disabled={!selected || unavailable} onClick={() => mark(true)}>Crop</button>
            <button type="button" className="wf-btn wf-btn-outlined wf-btn-sm" disabled={!selected || unavailable} onClick={() => mark(false)}>Cover area</button>
            <button type="button" className="wf-btn wf-btn-sm" disabled={!marks.length || unavailable} onClick={() => change(marks.slice(0,-1))}>Undo</button>
            {box && <button type="button" className="wf-btn wf-btn-sm" onClick={() => setBox(undefined)}>Clear selection</button>}
          </div>
          {box && <span className="wf-note" role="status">{selected ? 'Apply or clear this selection to continue.' : 'Choose a rectangle within the image.'}</span>}
          {(mixed || files.length > 1) && <p className="wf-note">
            {mixed ? 'Review the remaining files before uploading the selection.' : 'All images upload together after the last review.'}
          </p>}
        </>}
      </div>
    </NativeDialogContent>
    <NativeDialogActions>
      <button type="button" className="wf-btn" onClick={cancel}>Cancel review</button>
      <button type="button" className="wf-btn wf-btn-contained" disabled={!!unavailable || !!box} onClick={() => { void approve(); }}>
        {saving ? 'Preparing PNG…' : !last ? 'Next image' : mixed ? 'Continue to files' : otherFiles.length
          ? 'Upload selected files' : files.length > 1 ? 'Upload reviewed images' : 'Upload reviewed image'}
      </button>
    </NativeDialogActions>
  </>;
}
