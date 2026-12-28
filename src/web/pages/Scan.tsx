import { useEffect, useRef, useState } from 'react';
import { SUBJECT_IDS } from '../../shared/types.ts';
import type { OcrResult, SubjectId } from '../../shared/types.ts';
import { api, humanError } from '../lib/api.ts';
import { navigate, useLoc } from '../lib/router.tsx';
import { useStore } from '../lib/store.ts';
import { draft } from '../store/results.ts';
import { session } from '../store/session.ts';
import { getSetting, resolveProvider } from '../store/settings.ts';
import { Icon } from '../ui/Icon.tsx';
import { Button, DotLoader, Group, Label, Notice, Page, SelectBox, TextArea, TextField, cx } from '../ui/kit.tsx';
import { SubjectChips } from './Solve.tsx';

const MAX_SIDE = 1800;
const GRADES = [{ value: '', label: 'Не указан' }, ...Array.from({ length: 11 }, (_, i) => ({ value: String(i + 1), label: `${i + 1} класс` }))];
const CONF: Record<OcrResult['confidence'], string> = { low: 'низкая', medium: 'средняя', high: 'высокая' };

async function decode(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; done: () => void }> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    return { source: bmp, width: bmp.width, height: bmp.height, done: () => bmp.close() };
  } catch {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((ok, fail) => {
      img.onload = () => ok();
      img.onerror = () => fail(new Error('decode'));
      img.src = url;
    });
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, done: () => URL.revokeObjectURL(url) };
  }
}

/** Shrinks the photo and turns it into JPEG: phones give HEIC or 12 MP files that the server would refuse. */
async function prepare(file: File): Promise<string> {
  const img = await decode(file);
  try {
    const k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * k));
    const h = Math.max(1, Math.round(img.height * k));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img.source, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.86));
    if (!blob) throw new Error('blob');
    const url = await new Promise<string>((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result));
      r.onerror = () => rej(new Error('read'));
      r.readAsDataURL(blob);
    });
    return url.slice(url.indexOf(',') + 1);
  } finally {
    img.done();
  }
}

export function ScanPage() {
  const loc = useLoc();
  const config = useStore(session, (s) => s.config);
  const textbookId = loc.query.get('textbook');
  // the textbook page passes what it already knows: the photo only has to add the condition
  const asked = { number: loc.query.get('number'), subject: SUBJECT_IDS.find((id) => id === loc.query.get('subject')), grade: loc.query.get('grade') };
  const cam = useRef<HTMLInputElement>(null);
  const lib = useRef<HTMLInputElement>(null);
  const ctl = useRef<AbortController | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState<'prep' | 'ocr' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocr, setOcr] = useState<OcrResult | null>(null);
  const [text, setText] = useState('');
  const [subject, setSubject] = useState<SubjectId>(asked.subject ?? 'math');
  const [grade, setGrade] = useState(asked.grade ?? '');
  const [number, setNumber] = useState(asked.number ?? '');
  const available = !config || config.ocrEngines.tesseract || config.ocrEngines.vision;

  useEffect(() => () => {
    ctl.current?.abort();
  }, []);
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  const onFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    ctl.current?.abort();
    const c = new AbortController();
    ctl.current = c;
    setError(null);
    setOcr(null);
    setPreview(URL.createObjectURL(file));
    setBusy('prep');
    try {
      const image = await prepare(file);
      if (config && image.length * 0.75 > config.limits.maxImageBytes) throw new Error('size');
      setBusy('ocr');
      const prov = resolveProvider(config, String(getSetting('ai.provider')));
      const res = await api.ocr({ image, mime: 'image/jpeg', engine: 'auto', provider: prov?.capabilities.vision ? prov.id : null }, c.signal);
      setOcr(res);
      setText(res.text);
      if (res.subject && !asked.subject) setSubject(res.subject);
      if (res.grade && !asked.grade) setGrade(String(res.grade));
      if (res.exerciseNumber && !asked.number) setNumber(res.exerciseNumber);
    } catch (e) {
      if (c.signal.aborted) return;
      const m = (e as Error).message;
      setError(m === 'size' ? 'Снимок слишком большой даже после сжатия: приблизьте камеру к одному заданию.' : m === 'decode' || m === 'canvas' || m === 'blob' ? 'Не удалось открыть изображение. Сделайте снимок в формате JPEG или PNG.' : humanError(e));
    } finally {
      if (!c.signal.aborted) setBusy(null);
    }
  };

  const reset = (): void => {
    ctl.current?.abort();
    setPreview(null);
    setOcr(null);
    setError(null);
    setBusy(null);
    setText('');
  };

  const solve = (): void => {
    draft.set({ text: text.trim(), subject, grade: grade ? Number(grade) : null, exerciseNumber: number.trim() || null, textbookId, origin: 'ocr' });
    navigate('/solve');
  };

  const pickers = (
    <>
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
      <input ref={lib} type="file" accept="image/*" hidden onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
    </>
  );

  return (
    <Page title="Фото задания" back>
      {pickers}
      {!available ? <Notice kind="warn">На сервере не настроено распознавание фото. Введите текст вручную.</Notice> : null}

      {!preview ? (
        <>
          <div className="viewfinder" aria-hidden="true"><i /><i /><i /><i /><Icon name="scan" size={44} strokeWidth={1.2} /></div>
          <div className="stack">
            <Button size="lg" full icon="camera" disabled={!available} onClick={() => cam.current?.click()}>Сделать снимок</Button>
            <Button size="lg" full variant="glass" icon="image" disabled={!available} onClick={() => lib.current?.click()}>Выбрать из галереи</Button>
            <Button full variant="ghost" icon="type" onClick={() => navigate('/solve')}>Ввести текст вручную</Button>
          </div>
          <Group className="tips">
            <div className="row"><span className="row-main"><span className="row-title">Как снимать</span><span className="row-sub">Одно задание в кадре, ровный свет, без бликов и тени от руки. Формулы распознаются хуже обычного текста, поэтому текст можно будет поправить.</span></span></div>
          </Group>
        </>
      ) : (
        <>
          <div className={cx('shot', busy && 'scanning')}><img src={preview} alt="Снимок задания" /></div>
          {busy ? <div className="solving"><DotLoader text={busy === 'prep' ? 'Готовлю снимок…' : 'Распознаю текст…'} /><Button variant="ghost" onClick={reset}>Отмена</Button></div> : null}
          {error ? <Notice kind="error">{error}</Notice> : null}
          {ocr ? (
            <>
              <div className="chips-static">
                <span className="tag">{ocr.provider === 'tesseract' ? 'Tesseract' : ocr.provider}</span>
                <span className={`tag ${ocr.confidence === 'high' ? 'ok' : ocr.confidence === 'low' ? 'warn' : ''}`}>уверенность: {CONF[ocr.confidence]}</span>
                {ocr.hasFormulas ? <span className="tag warn">есть формулы</span> : null}
              </div>
              {ocr.warnings.map((w, i) => <Notice key={i} kind="warn">{w}</Notice>)}
              <TextArea label="Распознанный текст (можно править)" rows={6} value={text} maxLength={config?.limits.maxTextChars ?? 4000} onChange={(e) => setText(e.target.value)} hint="Проверьте цифры, знаки и степени: ошибки распознавания дают неверный ответ." />
              <section>
                <Label>Что определили (по тексту, может быть неточно)</Label>
                <SubjectChips value={subject} onChange={setSubject} />
              </section>
              <div className="two">
                <div className="field"><label>Класс</label><SelectBox label="Класс" options={GRADES} value={grade} onChange={setGrade} /></div>
                <TextField label="Номер" placeholder="123" maxLength={24} value={number} onChange={(e) => setNumber(e.target.value)} />
              </div>
              {ocr.textbookHint ? <p className="hint">В тексте похоже на учебник: «{ocr.textbookHint}». Выберите его на экране решения, если это он.</p> : null}
              <div className="row-btns">
                <Button variant="glass" icon="camera" onClick={reset}>Переснять</Button>
                <Button icon="sparkles" disabled={text.trim().length < 2} onClick={solve}>Решить</Button>
              </div>
            </>
          ) : null}
          {error && !busy ? <Button variant="glass" full icon="refresh" onClick={reset}>Попробовать ещё раз</Button> : null}
        </>
      )}
    </Page>
  );
}
