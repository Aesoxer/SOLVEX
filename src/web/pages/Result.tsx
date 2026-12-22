import { useEffect, useState } from 'react';
import { subjectById } from '../../shared/subjects.ts';
import type { SolutionVariant, SolveResult } from '../../shared/types.ts';
import { getBook } from '../lib/books.ts';
import { copyText, fmtDate, textbookMeta } from '../lib/format.ts';
import { navigate } from '../lib/router.tsx';
import { useStore } from '../lib/store.ts';
import { addHistory, removeHistory, setHistoryFavorite, useHistory } from '../store/local.ts';
import { draft, findResult } from '../store/results.ts';
import { session } from '../store/session.ts';
import { useSetting } from '../store/settings.ts';
import { toast } from '../store/toast.ts';
import { Icon } from '../ui/Icon.tsx';
import { Button, Empty, Group, IconButton, Label, Notice, Page, Row, Segmented, cx, confirmIf } from '../ui/kit.tsx';
import { Rich } from '../ui/Rich.tsx';
import type { ProviderInfo, Textbook } from '../../shared/types.ts';

const ORIGIN_TEXT: Record<SolveResult['provenance']['origin'], { tag: string; text: string }> = {
  ai: { tag: 'ИИ', text: 'Решение написала модель ИИ.' },
  local: { tag: 'Встроенный решатель', text: 'Решено строгим алгоритмом на сервере, без ИИ.' },
  mixed: { tag: 'ИИ + проверка', text: 'Решение модели сверено с встроенным точным решателем.' },
  catalog: { tag: 'Из базы', text: 'Взято из базы заданий этого учебника.' },
};
const NO_PROVIDERS: ProviderInfo[] = [];
const ORIGIN_TASK: Record<string, string> = { manual: 'введено вручную', ocr: 'распознано с фото', catalog: 'из базы учебника' };

function pickVariant(vs: SolutionVariant[], pref: string): number {
  const want = pref === 'short' ? ['short'] : pref === 'detailed' ? ['detailed', 'full', 'natural', 'extended', 'simple'] : [];
  const i = vs.findIndex((v) => want.includes(v.kind));
  return i >= 0 ? i : 0;
}

export function ResultPage({ id }: { id: string }) {
  const result = findResult(id);
  const history = useHistory();
  const sections = useSetting<string[]>('task.sections');
  const defVariant = useSetting<string>('task.defaultVariant');
  const hideAnswer = useSetting<boolean>('study.hideAnswer');
  const showMeta = useSetting<boolean>('adv.showMeta');
  const providers = useStore(session, (s) => s.config?.providers ?? NO_PROVIDERS);
  const [vi, setVi] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [pop, setPop] = useState(false);
  const [book, setBook] = useState<Textbook | null>(null);
  const inHistory = history.find((h) => h.id === id);

  useEffect(() => {
    if (result) setVi(pickVariant(result.variants, defVariant));
    setRevealed(false);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let live = true;
    if (result?.task.textbookId) void getBook(result.task.textbookId).then((b) => live && setBook(b));
    return () => {
      live = false;
    };
  }, [result?.task.textbookId]);

  if (!result) {
    return (
      <Page title="Решение" back="/history">
        <Empty icon="history" title="Решение не найдено" text="Оно было только в памяти открытой страницы или удалено из истории." action={<Button onClick={() => navigate('/solve')}>Решить заново</Button>} />
      </Page>
    );
  }

  const has = (s: string): boolean => sections.includes(s);
  const v = result.variants[Math.min(vi, result.variants.length - 1)];
  const subject = subjectById(result.task.subject);
  const prov = ORIGIN_TEXT[result.provenance.origin];
  const providerName = providers.find((p) => p.id === result.provenance.provider)?.name ?? result.provenance.provider;
  const ver = result.verification;
  const answerHidden = hideAnswer && !revealed;

  const toggleFav = (): void => {
    setPop(true);
    setTimeout(() => setPop(false), 700);
    if (!inHistory) {
      addHistory(result, { force: true });
      setHistoryFavorite(result.id, true);
      toast('Сохранено в избранное');
      return;
    }
    setHistoryFavorite(result.id, !inHistory.favorite);
    toast(inHistory.favorite ? 'Убрано из избранного' : 'Добавлено в избранное');
  };
  const copy = async (text: string, what: string): Promise<void> => {
    const ok = await copyText(text);
    toast(ok ? `${what}: скопировано` : 'Не удалось скопировать', ok ? 'ok' : 'error');
  };
  const del = async (): Promise<void> => {
    if (await confirmIf({ title: 'Удалить из истории?', text: 'Решение исчезнет с этого устройства и из аккаунта.' })) {
      removeHistory(result.id);
      navigate('/history', { replace: true });
    }
  };
  const similarTask = (): void => {
    draft.set({ text: result.task.text, subject: result.task.subject, grade: result.task.grade, exerciseNumber: result.task.exerciseNumber, textbookId: result.task.textbookId, origin: 'manual' });
    navigate('/solve');
  };

  return (
    <Page
      title="Решение"
      back="/history"
      right={<IconButton icon="star" label={inHistory?.favorite ? 'Убрать из избранного' : 'В избранное'} className={cx(inHistory?.favorite && 'on', pop && 'pop')} filled={!!inHistory?.favorite} onClick={toggleFav} />}
    >
      {has('condition') ? (
        <section className="card task-card">
          <div className="chips-static">
            <span className="tag">{subject.name}</span>
            {result.task.grade ? <span className="tag">{result.task.grade} класс</span> : null}
            {result.task.exerciseNumber ? <span className="tag">№{result.task.exerciseNumber}</span> : null}
            <span className="tag dim">{ORIGIN_TASK[result.task.origin] ?? result.task.origin}</span>
          </div>
          <Rich text={result.task.text} />
        </section>
      ) : null}

      {result.warnings.map((w, i) => <Notice key={i} kind="warn">{w}</Notice>)}

      {result.answer !== null ? (
        <section className={cx('answer', answerHidden && 'hidden')}>
          <span className="label">Ответ</span>
          {answerHidden ? (
            <button type="button" className="reveal" onClick={() => setRevealed(true)}><Icon name="eye" size={18} /> Показать ответ</button>
          ) : (
            <div className="answer-text"><Rich text={result.answer} /></div>
          )}
        </section>
      ) : null}

      {result.variants.length > 1 ? (
        <div className="variants glass-wrap">
          <Segmented className="glass" label="Вариант решения" value={String(Math.min(vi, result.variants.length - 1))} onChange={(x) => setVi(Number(x))} options={result.variants.map((x, i) => ({ value: String(i), label: x.title }))} />
        </div>
      ) : null}

      {v ? (
        <section className="card solution" aria-live="polite">
          {result.variants.length === 1 ? <span className="label">{v.title}</span> : null}
          <div key={vi} className={cx('swap', answerHidden && 'blurred')}><Rich text={v.body} /></div>
        </section>
      ) : null}

      <div className="row-btns">
        {result.answer !== null ? <Button variant="glass" icon="copy" onClick={() => void copy(result.answer ?? '', 'Ответ')}>Ответ</Button> : null}
        {v ? <Button variant="glass" icon="copy" onClick={() => void copy(`${v.title}\n\n${v.body}`, 'Решение')}>Решение</Button> : null}
      </div>

      {has('provenance') ? (
        <section className="prov">
          <div className="prov-head"><span className={cx('tag', result.provenance.origin === 'local' ? '' : 'accent')}>{prov.tag}</span><span className="muted">{prov.text}</span></div>
          {showMeta ? <p className="meta">{providerName}{result.provenance.model ? ` · ${result.provenance.model}` : ''} · {fmtDate(result.createdAt)}</p> : null}
          {result.provenance.note ? <p className="meta">{result.provenance.note}</p> : null}
        </section>
      ) : null}

      {has('check') ? (
        <Notice kind={ver.verdict === 'match' ? 'ok' : ver.verdict === 'mismatch' ? 'warn' : 'info'}>
          {ver.verdict === 'match' ? 'Ответ проверен встроенным решателем: совпал.' : ver.verdict === 'mismatch' ? 'Ответ модели не совпал с точным решателем: показан результат решателя.' : ver.performed ? 'Проверка не дала однозначного результата.' : 'Автоматическая проверка не выполнялась: сверьте ответ сами.'}
          {ver.note ? <><br /><small>{ver.note}</small></> : null}
        </Notice>
      ) : null}

      {has('textbook') && (result.task.textbookId || book) ? (
        <section>
          <Label>Учебник</Label>
          <Group>
            <Row icon="book" title={book?.title ?? 'Учебник'} sub={book ? `${textbookMeta(book)}${result.task.exerciseNumber ? ` · упражнение №${result.task.exerciseNumber}` : ''}` : undefined} to={`/book/${result.task.textbookId}`} />
          </Group>
        </section>
      ) : null}

      {has('similar') && result.exactMatch ? (
        <section>
          <Label>В базе учебника</Label>
          <div className="card match exact">
            <div className="match-head"><span className="tag ok">совпадает с записью в базе</span><span className="tag">№{result.exactMatch.number}</span></div>
            <div className="match-text clamp-4"><Rich text={result.exactMatch.text} /></div>
            <p className="meta">Сравнивали текст и номер. Запись внесена {result.exactMatch.source === 'import' ? 'оператором' : 'учениками'}, а не издательством.</p>
          </div>
        </section>
      ) : null}

      {has('similar') && result.similar.length > 0 ? (
        <section>
          <Label>Похожие задания</Label>
          <Notice kind="warn">Это не ваше задание. Они только похожи по тексту: ответ у них может отличаться.</Notice>
          <div className="stack">
            {result.similar.map((m) => (
              <div key={m.id} className="card match">
                <div className="match-head"><span className="tag warn">похожее · {Math.round(m.score * 100)}%</span><span className="tag">№{m.number}</span></div>
                <div className="match-text clamp-3"><Rich text={m.text} /></div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {has('sources') && result.externalLinks.length > 0 ? (
        <section>
          <Label>Искать на других сайтах</Label>
          <Group>{result.externalLinks.map((l) => <Row key={l.sourceId} icon="external" title={l.name} sub={l.kind === 'official' ? 'официальный ресурс' : 'готовые решения'} external={l.url} />)}</Group>
          <p className="hint">Мы только строим поисковую ссылку. Есть ли там это задание и верен ли ответ — не проверено.</p>
        </section>
      ) : null}

      <div className="stack">
        <Button size="lg" full icon="sparkles" onClick={() => navigate('/solve')}>Новое задание</Button>
        <Button variant="glass" full icon="refresh" onClick={similarTask}>Решить заново с правками</Button>
        {inHistory ? <Button variant="ghost" full icon="trash" onClick={() => void del()}>Удалить из истории</Button> : null}
      </div>
    </Page>
  );
}
