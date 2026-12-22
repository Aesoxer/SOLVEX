import { useEffect, useRef, useState } from 'react';
import { SUBJECTS } from '../../shared/subjects.ts';
import { SUBJECT_IDS } from '../../shared/types.ts';
import type { ExerciseMatch, SubjectId, TaskOrigin, Textbook } from '../../shared/types.ts';
import { api, humanError } from '../lib/api.ts';
import { rememberBooks, useBooks } from '../lib/books.ts';
import { authorsLine, textbookMeta } from '../lib/format.ts';
import { useAsync, useDebounced } from '../lib/hooks.ts';
import { navigate, useLoc } from '../lib/router.tsx';
import { mine, scopeGuard } from '../lib/scope.ts';
import { useStore } from '../lib/store.ts';
import { addHistory, countSolved } from '../store/local.ts';
import { rememberResult, takeDraft } from '../store/results.ts';
import { session } from '../store/session.ts';
import { aiPrefs, env, getSetting, isOn, resolveProvider, useSetting } from '../store/settings.ts';
import { toast } from '../store/toast.ts';
import { Cover } from '../ui/Cover.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Button, DotLoader, Empty, Group, Label, Notice, Page, Row, SelectBox, Segmented, Sheet, TextArea, TextField } from '../ui/kit.tsx';
import { MatchList } from './Book.tsx';

const LAST_SUBJECT = 'solvex.lastSubject';
const isSubject = (v: string | null | undefined): v is SubjectId => !!v && (SUBJECT_IDS as readonly string[]).includes(v);
const GRADES = [{ value: '', label: 'Не указан' }, ...Array.from({ length: 11 }, (_, i) => ({ value: String(i + 1), label: `${i + 1} класс` }))];

export function SubjectChips({ value, onChange }: { value: SubjectId; onChange: (s: SubjectId) => void }) {
  return (
    <div className="hscroll" role="group" aria-label="Предмет">
      {SUBJECTS.map((s) => (
        <button key={s.id} type="button" className="chip" aria-pressed={value === s.id} onClick={() => onChange(s.id)}>{s.name}</button>
      ))}
    </div>
  );
}

export function BookPicker({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (b: Textbook | null) => void }) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 250);
  const res = useAsync((s) => (open ? api.catalog({ q: dq, pageSize: 12 }, s) : Promise.resolve(null)), [dq, open]);
  useEffect(() => {
    if (res.data) rememberBooks(res.data.items);
  }, [res.data]);
  return (
    <Sheet open={open} onClose={onClose} title="Учебник">
      <div className="searchbox">
        <Icon name="search" size={18} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Название, автор, издательство" aria-label="Поиск учебника" autoComplete="off" autoCorrect="off" spellCheck={false} />
      </div>
      <Group>
        <Row icon="close" title="Без учебника" sub="Решить задание без привязки" onClick={() => onPick(null)} />
        {(res.data?.items ?? []).map((b) => (
          <Row key={b.id} lead={<Cover book={b} />} title={b.title} sub={<>{authorsLine(b)}<br />{textbookMeta(b)}</>} onClick={() => onPick(b)} />
        ))}
      </Group>
      {res.data && res.data.items.length === 0 ? <p className="hint">Ничего не найдено.</p> : null}
    </Sheet>
  );
}

export function SolvePage() {
  const loc = useLoc();
  const config = useStore(session, (s) => s.config);
  const usage = useStore(session, (s) => s.usage);
  const loggedIn = useStore(env, (e) => e.loggedIn);
  const defMode = useSetting<string>('search.defaultMode');
  const defGrade = useSetting<string>('study.grade');
  const q = loc.query;

  const [d] = useState(() => takeDraft());
  const [mode, setMode] = useState<'text' | 'number' | 'photo'>(() => {
    const m = q.get('mode') ?? (d ? 'text' : defMode);
    return m === 'number' ? 'number' : m === 'photo' ? 'photo' : 'text';
  });
  const [text, setText] = useState(d?.text ?? q.get('text') ?? '');
  const [subject, setSubject] = useState<SubjectId>(() => d?.subject ?? (isSubject(q.get('subject')) ? (q.get('subject') as SubjectId) : isSubject(mine.get(LAST_SUBJECT)) ? (mine.get(LAST_SUBJECT) as SubjectId) : 'math'));
  const [grade, setGrade] = useState<string>(() => (d?.grade ? String(d.grade) : (q.get('grade') ?? defGrade ?? '')));
  const [textbookId, setTextbookId] = useState<string | null>(d?.textbookId ?? q.get('textbook'));
  const [number, setNumber] = useState(d?.exerciseNumber ?? q.get('number') ?? '');
  const [origin, setOrigin] = useState<TaskOrigin>(d?.origin ?? 'manual');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const [look, setLook] = useState<ExerciseMatch[] | null>(null);
  const [looking, setLooking] = useState(false);
  const ctl = useRef<AbortController | null>(null);
  const book = useBooks(textbookId ? [textbookId] : [])[0];
  const max = config?.limits.maxTextChars ?? 4000;

  useEffect(() => () => ctl.current?.abort(), []);

  const pickBook = (b: Textbook | null): void => {
    setPicker(false);
    setLook(null);
    setTextbookId(b?.id ?? null);
    if (b) {
      rememberBooks([b]);
      setSubject(b.subject);
      if (b.grades.length === 1) setGrade(String(b.grades[0]));
    }
  };

  const find = async (): Promise<void> => {
    if (!textbookId || !number.trim()) return;
    setLooking(true);
    setError(null);
    try {
      setLook((await api.lookup(textbookId, number.trim())).matches);
    } catch (e) {
      setError(humanError(e));
    } finally {
      setLooking(false);
    }
  };

  const useMatch = (m: ExerciseMatch): void => {
    setText(m.text);
    setOrigin(m.match === 'exact' ? 'catalog' : 'manual');
    if (m.match === 'exact') setNumber(m.number);
    setMode('text');
    toast(m.match === 'exact' ? 'Условие подставлено из базы' : 'Похожее задание подставлено как основа: проверьте условие');
  };

  const paste = async (): Promise<void> => {
    try {
      const t = await navigator.clipboard.readText();
      if (t) {
        setText(t.slice(0, max));
        setOrigin('manual');
      } else toast('Буфер обмена пуст', 'info');
    } catch {
      toast('Браузер не дал доступ к буферу: вставьте текст долгим нажатием', 'info');
    }
  };

  const submit = async (): Promise<void> => {
    const t = text.trim();
    if (t.length < 2) {
      setError(mode === 'number' ? 'Условия пока нет: найдите его в базе или введите вручную.' : 'Введите условие задания.');
      return;
    }
    setError(null);
    setBusy(true);
    const c = new AbortController();
    ctl.current = c;
    const same = scopeGuard();
    try {
      const provider = resolveProvider(config, String(getSetting('ai.provider')));
      const save = loggedIn && getSetting('privacy.saveHistory') === true && getSetting('privacy.syncHistory') === true;
      const res = await api.solve(
        { text: t, subject, grade: grade ? Number(grade) : null, textbookId, exerciseNumber: number.trim() || null, origin, taskType: 'auto', prefs: aiPrefs(provider), contribute: isOn('privacy.contribute') && !!textbookId && !!number.trim(), ...(save ? { save: true } : {}) },
        c.signal,
      );
      session.set((s) => ({ ...s, usage: res.usage }));
      rememberResult(res.result);
      // if somebody else became the signed-in person while the answer was on its way, it is not written into their history
      if (same()) {
        addHistory(res.result, { saved: res.saved });
        countSolved();
        mine.set(LAST_SUBJECT, subject);
      }
      navigate(`/result/${res.result.id}`);
    } catch (e) {
      if (!c.signal.aborted) setError(humanError(e));
    } finally {
      setBusy(false);
    }
  };

  const limitText = usage && usage.limit > 0 ? `Сегодня решено с ИИ: ${usage.used} из ${usage.limit}` : null;

  return (
    <Page title="Решить" back>
      <Segmented label="Способ ввода" value={mode} onChange={(v) => setMode(v as typeof mode)} options={[{ value: 'text', label: 'Текст' }, { value: 'number', label: 'Номер' }, { value: 'photo', label: 'Фото' }]} />

      {mode === 'photo' ? (
        <Empty icon="camera" title="Сфотографируйте задание" text="Снимок распознаётся на сервере, текст можно поправить перед решением." action={<Button size="lg" icon="camera" onClick={() => navigate(`/scan${textbookId ? `?textbook=${encodeURIComponent(textbookId)}` : ''}`)}>Открыть камеру</Button>} />
      ) : (
        <>
          <section>
            <Label>Предмет</Label>
            <SubjectChips value={subject} onChange={setSubject} />
          </section>

          <Group>
            <Row icon="book" title="Учебник" value={book ? <span className="clamp-1">{book.title}</span> : textbookId ? '…' : 'не выбран'} onClick={() => setPicker(true)} chevron />
            <div className="row">
              <span className="row-title">Класс</span>
              <SelectBox label="Класс" options={GRADES} value={grade} onChange={setGrade} />
            </div>
          </Group>

          {mode === 'number' || textbookId ? (
            <form className="numform" onSubmit={(e) => { e.preventDefault(); if (mode === 'number') void find(); }}>
              <TextField aria-label="Номер упражнения" label="Номер упражнения" placeholder="123 или 4.15" maxLength={24} value={number} onChange={(e) => { setNumber(e.target.value); setLook(null); }} />
              {mode === 'number' ? <Button type="submit" size="lg" icon="search" loading={looking} disabled={!textbookId || !number.trim()}>Найти</Button> : null}
            </form>
          ) : null}
          {mode === 'number' && !textbookId ? <Notice kind="info">Для поиска по номеру выберите учебник.</Notice> : null}
          {mode === 'number' && look && look.length > 0 ? <MatchList matches={look} onUse={useMatch} /> : null}
          {mode === 'number' && look && look.length === 0 ? <Notice kind="warn">Задания №{number.trim()} из этого учебника в базе нет. Введите условие вручную: так вы поможете и другим.</Notice> : null}

          <div className="field-wrap">
            <TextArea label="Условие" placeholder="Например: Решите уравнение 2x + 6 = 14" rows={6} value={text} maxLength={max} onChange={(e) => { setText(e.target.value); if (origin === 'catalog') setOrigin('manual'); }} hint={`${text.length} из ${max}${origin === 'ocr' ? ' · текст с фото' : origin === 'catalog' ? ' · из базы' : ''}`} />
            <div className="field-tools">
              <button type="button" className="link-btn" onClick={() => void paste()}>Вставить</button>
              {text ? <button type="button" className="link-btn" onClick={() => { setText(''); setOrigin('manual'); }}>Очистить</button> : null}
            </div>
          </div>

          {error ? <Notice kind="error">{error}</Notice> : null}

          {busy ? (
            <div className="solving">
              <DotLoader text="Решаю…" />
              <Button variant="ghost" onClick={() => ctl.current?.abort()}>Отмена</Button>
            </div>
          ) : (
            <Button size="lg" full icon="sparkles" disabled={text.trim().length < 2} onClick={() => void submit()}>Решить</Button>
          )}
          {limitText ? <p className="hint center">{limitText}</p> : null}
          {config && !config.providers.some((p) => p.available && p.capabilities.general) ? <p className="hint center">ИИ не подключён: считаю встроенным решателем. Он умеет линейные и квадратные уравнения, дроби и проценты.</p> : null}
        </>
      )}
      <BookPicker open={picker} onClose={() => setPicker(false)} onPick={pickBook} />
    </Page>
  );
}
