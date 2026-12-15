import { useEffect, useMemo, useState } from 'react';
import { SUBJECTS } from '../../shared/subjects.ts';
import { THEORY_SUBJECTS, THEORY_SUBJECT_NAME } from '../../shared/theory.ts';
import type { Textbook } from '../../shared/types.ts';
import { api, humanError } from '../lib/api.ts';
import type { CatalogParams, CatalogResponse } from '../lib/api.ts';
import { rememberBooks } from '../lib/books.ts';
import { plural } from '../lib/format.ts';
import { useAsync, useDebounced } from '../lib/hooks.ts';
import { navigate, useLoc } from '../lib/router.tsx';
import { useSetting } from '../store/settings.ts';
import { BookRow } from '../ui/BookRow.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Button, Empty, ErrorBox, Group, IconButton, Notice, Page, Row, SelectBox, Segmented, Sheet, Skeleton, Switch, TextField, cx } from '../ui/kit.tsx';

const SORTS = [
  { value: 'relevance', label: 'По релевантности' },
  { value: 'grade', label: 'По классу' },
  { value: 'title', label: 'По названию' },
  { value: 'year-desc', label: 'Сначала новые' },
  { value: 'year-asc', label: 'Сначала старые' },
  { value: 'publisher', label: 'По издательству' },
];
const LEVELS = [{ value: '', label: 'Любой' }, { value: 'basic', label: 'Базовый' }, { value: 'advanced', label: 'Углублённый' }, { value: 'profile', label: 'Профильный' }];

function readParams(q: URLSearchParams): CatalogParams {
  const num = (k: string): number | null => {
    const v = Number(q.get(k));
    return Number.isFinite(v) && v > 0 ? v : null;
  };
  return {
    q: q.get('q') ?? '',
    subject: (q.get('subject') ?? '').split(',').filter(Boolean),
    grade: num('grade'),
    author: q.get('author') ?? '',
    publisher: q.get('publisher') ?? '',
    yearFrom: num('yearFrom'),
    yearTo: num('yearTo'),
    unknownYear: q.get('unknownYear') === '1',
    level: q.get('level'),
    sort: q.get('sort') ?? '',
  };
}

function toQuery(p: CatalogParams): string {
  const u = new URLSearchParams();
  if (p.q) u.set('q', p.q);
  if (p.subject?.length) u.set('subject', p.subject.join(','));
  if (p.grade) u.set('grade', String(p.grade));
  if (p.author) u.set('author', p.author);
  if (p.publisher) u.set('publisher', p.publisher);
  if (p.yearFrom) u.set('yearFrom', String(p.yearFrom));
  if (p.yearTo) u.set('yearTo', String(p.yearTo));
  if (p.unknownYear) u.set('unknownYear', '1');
  if (p.level) u.set('level', p.level);
  if (p.sort) u.set('sort', p.sort);
  const s = u.toString();
  return s ? `?${s}` : '';
}

const advancedCount = (p: CatalogParams): number => [p.author, p.publisher, p.yearFrom, p.yearTo, p.level, p.unknownYear, p.sort].filter(Boolean).length;

export function CatalogPage() {
  const loc = useLoc();
  const params = useMemo(() => readParams(loc.query), [loc.query]);
  const pageSize = Number(useSetting<string>('list.pageSize')) || 20;
  const delay = Number(useSetting<number>('search.debounce'));
  const key = loc.query.toString();

  const [qText, setQText] = useState(params.q ?? '');
  const dq = useDebounced(qText.trim(), delay);
  const [filters, setFilters] = useState(false);

  const set = (patch: Partial<CatalogParams>): void => navigate(`/catalog${toQuery({ ...params, ...patch })}`, { replace: true });
  useEffect(() => {
    if (dq !== (params.q ?? '')) set({ q: dq });
  }, [dq]); // eslint-disable-line react-hooks/exhaustive-deps

  const [first, setFirst] = useState<{ data: CatalogResponse | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const [more, setMore] = useState<Textbook[]>([]);
  const [page, setPage] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const ctl = new AbortController();
    setFirst((s) => ({ ...s, loading: true, error: null }));
    setMore([]);
    setPage(1);
    api.catalog({ ...params, page: 1, pageSize }, ctl.signal)
      .then((data) => {
        rememberBooks(data.items);
        setFirst({ data, error: null, loading: false });
      })
      .catch((e: unknown) => {
        if (!ctl.signal.aborted) setFirst((s) => ({ data: s.data, error: humanError(e), loading: false }));
      });
    return () => ctl.abort();
  }, [key, pageSize, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMore = async (): Promise<void> => {
    setLoadingMore(true);
    try {
      const r = await api.catalog({ ...params, page: page + 1, pageSize });
      rememberBooks(r.items);
      setMore((m) => [...m, ...r.items]);
      setPage((p) => p + 1);
    } catch (e) {
      setFirst((s) => ({ ...s, error: humanError(e) }));
    } finally {
      setLoadingMore(false);
    }
  };

  // choosing geometry or algebra offers the theory of that subject (only where the theory section has it)
  const theory = useAsync(() => api.theory(), []);
  const theoryLinks = THEORY_SUBJECTS.filter((s) => (params.subject ?? []).includes(s)).flatMap((s) => {
    const grades = (theory.data?.sets ?? []).filter((t) => t.subject === s).map((t) => t.grade);
    if (grades.length === 0) return [];
    const g = params.grade && grades.includes(params.grade) ? params.grade : null;
    return [{ subject: s, to: `/theory?subject=${s}${g ? `&grade=${g}` : ''}`, sub: g ? `${g} класс` : `классы: ${grades.join(', ')}` }];
  });

  const data = first.data;
  const items = [...(data?.items ?? []), ...more];
  const total = data?.total ?? 0;
  const adv = advancedCount(params);
  const reset = (): void => {
    setQText('');
    navigate('/catalog', { replace: true });
  };
  const anyFilter = !!params.q || (params.subject?.length ?? 0) > 0 || !!params.grade || adv > 0;
  const toggleSubject = (id: string): void => {
    const cur = params.subject ?? [];
    set({ subject: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] });
  };

  return (
    <Page title="Учебники" right={<IconButton icon="settings" label="Настройки" onClick={() => navigate('/settings')} />}>
      <div className="toolbar">
        <div className="searchbox">
          <Icon name="search" size={18} />
          <input value={qText} onChange={(e) => setQText(e.target.value)} placeholder="Название, автор, издательство" enterKeyHint="search" aria-label="Поиск по каталогу" autoComplete="off" autoCorrect="off" spellCheck={false} />
          {qText ? <button type="button" aria-label="Очистить" onClick={() => setQText('')}><Icon name="close" size={16} /></button> : null}
        </div>
        <button type="button" className={cx('tool-btn', adv > 0 && 'on')} onClick={() => setFilters(true)} aria-label={`Фильтры${adv ? `: выбрано ${adv}` : ''}`}>
          <Icon name="sliders" size={19} />
          {adv > 0 ? <span className="badge">{adv}</span> : null}
        </button>
      </div>

      <div className="hscroll" role="group" aria-label="Класс">
        <button type="button" className="chip" aria-pressed={!params.grade} onClick={() => set({ grade: null })}>Все классы</button>
        {Array.from({ length: 11 }, (_, i) => i + 1).map((g) => (
          <button key={g} type="button" className="chip" aria-pressed={params.grade === g} onClick={() => set({ grade: params.grade === g ? null : g })}>{g}</button>
        ))}
      </div>
      <div className="hscroll" role="group" aria-label="Предмет">
        {SUBJECTS.map((s) => (
          <button key={s.id} type="button" className="chip" aria-pressed={params.subject?.includes(s.id) ?? false} onClick={() => toggleSubject(s.id)}>{s.name}</button>
        ))}
      </div>

      <div className="count-row">
        <span>{data ? `${total} ${plural(total, 'учебник', 'учебника', 'учебников')}` : ' '}</span>
        {anyFilter ? <button type="button" className="link-btn" onClick={reset}>Сбросить</button> : null}
      </div>

      {theoryLinks.length > 0 ? (
        <Group>
          {theoryLinks.map((l) => <Row key={l.subject} icon={l.subject === 'geometry' ? 'triangle' : 'function'} title={`Теория: ${THEORY_SUBJECT_NAME[l.subject].toLowerCase()}`} sub={`Определения, теоремы, доказательства · ${l.sub}`} to={l.to} />)}
        </Group>
      ) : null}

      {first.error ? <ErrorBox message={first.error} onRetry={() => setTick((t) => t + 1)} /> : null}
      {first.loading && !data ? <div className="stack"><Skeleton h={84} /><Skeleton h={84} /><Skeleton h={84} /></div> : null}
      {data?.correctedQuery ? <Notice kind="info">Показаны результаты для «{data.correctedQuery}»: исправили раскладку или транслитерацию.</Notice> : null}

      {data && items.length === 0 && !first.error ? (
        <Empty icon="search" title="Ничего не найдено" text="Попробуйте убрать часть фильтров. В каталоге только проверенные учебники: если вашего нет, решите задание без привязки к учебнику." action={<Button variant="glass" onClick={reset}>Сбросить фильтры</Button>} />
      ) : null}

      {items.length > 0 ? (
        <Group className={cx(first.loading && 'busy')}>
          {items.map((b) => <BookRow key={b.id} book={b} to={`/book/${b.id}`} />)}
        </Group>
      ) : null}

      {data && items.length < total ? (
        <Button variant="glass" full loading={loadingMore} onClick={() => void loadMore()}>Показать ещё ({total - items.length})</Button>
      ) : null}

      <FilterSheet open={filters} onClose={() => setFilters(false)} params={params} data={data} onApply={(p) => { set(p); setFilters(false); }} />
    </Page>
  );
}

function FilterSheet({ open, onClose, params, data, onApply }: { open: boolean; onClose: () => void; params: CatalogParams; data: CatalogResponse | null; onApply: (p: Partial<CatalogParams>) => void }) {
  const [d, setD] = useState<CatalogParams>(params);
  useEffect(() => {
    if (open) setD(params);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const f = data?.facets;
  const authors = [{ value: '', label: 'Любой автор' }, ...(f?.authors ?? []).map((a) => ({ value: a.value, label: `${a.label} (${a.count})` }))];
  const pubs = [{ value: '', label: 'Любое издательство' }, ...(f?.publishers ?? []).map((a) => ({ value: a.value, label: `${a.label} (${a.count})` }))];
  const yearNum = (v: string): number | null => (/^\d{4}$/.test(v) ? Number(v) : null);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Фильтры"
      footer={(
        <div className="row-btns">
          <Button variant="glass" onClick={() => setD({ ...d, author: '', publisher: '', yearFrom: null, yearTo: null, unknownYear: false, level: null, sort: '' })}>Сбросить</Button>
          <Button onClick={() => onApply({ author: d.author ?? '', publisher: d.publisher ?? '', yearFrom: d.yearFrom ?? null, yearTo: d.yearTo ?? null, unknownYear: !!d.unknownYear, level: d.level ?? null, sort: d.sort ?? '' })}>Применить</Button>
        </div>
      )}
    >
      <div className="form">
        <div className="field"><label>Автор</label><SelectBox label="Автор" options={authors} value={d.author ?? ''} onChange={(v) => setD({ ...d, author: v })} /></div>
        <div className="field"><label>Издательство</label><SelectBox label="Издательство" options={pubs} value={d.publisher ?? ''} onChange={(v) => setD({ ...d, publisher: v })} /></div>
        <div className="field"><label>Уровень</label><Segmented label="Уровень" options={LEVELS} value={d.level ?? ''} onChange={(v) => setD({ ...d, level: v || null })} /></div>
        <div className="two">
          <TextField label="Год от" inputMode="numeric" maxLength={4} placeholder="2019" value={d.yearFrom ? String(d.yearFrom) : ''} onChange={(e) => setD({ ...d, yearFrom: yearNum(e.target.value) })} />
          <TextField label="Год до" inputMode="numeric" maxLength={4} placeholder="2024" value={d.yearTo ? String(d.yearTo) : ''} onChange={(e) => setD({ ...d, yearTo: yearNum(e.target.value) })} />
        </div>
        <div className="switch-row">
          <span>Показывать учебники без указанного года<small>Год известен не для всех учебников.</small></span>
          <Switch label="Учебники без года" checked={!!d.unknownYear} onChange={(v) => setD({ ...d, unknownYear: v })} />
        </div>
        <div className="field"><label>Сортировка</label><SelectBox label="Сортировка" options={SORTS} value={d.sort || 'relevance'} onChange={(v) => setD({ ...d, sort: v === 'relevance' ? '' : v })} /></div>
      </div>
    </Sheet>
  );
}
