import { useEffect, useRef, useState } from 'react';
import { subjectById } from '../../shared/subjects.ts';
import { api } from '../lib/api.ts';
import { fmtDate, plural } from '../lib/format.ts';
import { useFlip } from '../lib/motion.ts';
import { Link, navigate } from '../lib/router.tsx';
import { useStore } from '../lib/store.ts';
import { clearHistory, mergeServerHistory, removeHistory, setHistoryFavorite, useHistory } from '../store/local.ts';
import { env, useSetting } from '../store/settings.ts';
import { toast } from '../store/toast.ts';
import { Icon } from '../ui/Icon.tsx';
import { Button, Empty, IconButton, Notice, Page, Segmented, cx, confirmIf } from '../ui/kit.tsx';

export function HistoryPage() {
  const items = useHistory();
  const loggedIn = useStore(env, (e) => e.loggedIn);
  const saving = useSetting<boolean>('privacy.saveHistory');
  const [tab, setTab] = useState<'all' | 'fav'>('all');
  const [q, setQ] = useState('');
  const [pop, setPop] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!loggedIn) return;
    let live = true;
    api.history({ limit: 50 }).then((r) => live && mergeServerHistory(r.items)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [loggedIn]);

  const needle = q.trim().toLowerCase();
  const list = items.filter((h) => (tab === 'all' || h.favorite) && (!needle || h.result.task.text.toLowerCase().includes(needle) || (h.result.answer ?? '').toLowerCase().includes(needle)));
  const favCount = items.filter((h) => h.favorite).length;
  // when a row goes away (or the filter changes), the rest slide into place instead of jumping
  useFlip(listRef, list.map((h) => h.id).join(','));

  const clear = async (): Promise<void> => {
    if (await confirmIf({ title: 'Очистить историю?', text: favCount ? 'Избранные решения останутся.' : 'Это нельзя отменить.', confirm: 'Очистить' })) {
      const n = await clearHistory(true);
      toast(`Удалено: ${n}`);
    }
  };

  return (
    <Page title="История" right={<IconButton icon="settings" label="Настройки" onClick={() => navigate('/settings')} />}>
      {!saving ? <Notice kind="info">История выключена: новые решения не сохраняются. Включить можно в настройках → Конфиденциальность.</Notice> : null}
      <Segmented label="Показать" value={tab} onChange={(v) => setTab(v as 'all' | 'fav')} options={[{ value: 'all', label: `Все · ${items.length}` }, { value: 'fav', label: `Избранное · ${favCount}` }]} />
      {items.length > 4 ? (
        <div className="searchbox">
          <Icon name="search" size={18} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Поиск по условию и ответу" aria-label="Поиск по истории" autoComplete="off" spellCheck={false} />
          {q ? <button type="button" aria-label="Очистить" onClick={() => setQ('')}><Icon name="close" size={16} /></button> : null}
        </div>
      ) : null}

      {list.length === 0 ? (
        <Empty icon={tab === 'fav' ? 'star' : 'history'} title={tab === 'fav' ? 'В избранном пусто' : needle ? 'Ничего не нашлось' : 'Пока пусто'} text={tab === 'fav' ? 'Нажмите звёздочку на решении, чтобы оно не потерялось.' : needle ? undefined : 'Здесь появятся решённые задания.'} action={tab === 'all' && !needle ? <Button onClick={() => navigate('/solve')}>Решить задание</Button> : undefined} />
      ) : (
        <div ref={listRef} className="group hist">
          {list.map((h) => {
            const s = subjectById(h.result.task.subject);
            return (
              <div key={h.id} data-flip={h.id} className="row hist-row">
                <Link to={`/result/${h.id}`} className="hist-main">
                  <span className="row-title clamp-2">{h.result.task.text}</span>
                  <span className="row-sub">{s.name}{h.result.task.exerciseNumber ? ` · №${h.result.task.exerciseNumber}` : ''} · {fmtDate(h.createdAt)}</span>
                  {h.result.answer ? <span className="row-ans clamp-1">{h.result.answer.replace(/[$\\]/g, '')}</span> : null}
                </Link>
                <button type="button" className={cx('star-btn', h.favorite && 'on', pop === h.id && 'pop')} aria-label={h.favorite ? 'Убрать из избранного' : 'В избранное'} aria-pressed={h.favorite} onClick={() => { setHistoryFavorite(h.id, !h.favorite); setPop(h.id); setTimeout(() => setPop((x) => (x === h.id ? null : x)), 700); }}>
                  <Icon name="star" size={18} {...(h.favorite ? { fill: 'currentColor' } : {})} />
                </button>
                <button type="button" className="star-btn" aria-label="Удалить" onClick={async () => { if (await confirmIf({ title: 'Удалить решение?' })) removeHistory(h.id); }}>
                  <Icon name="trash" size={17} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {items.length > 0 ? <Button variant="ghost" full icon="trash" onClick={() => void clear()}>Очистить историю ({items.length - favCount} {plural(items.length - favCount, 'запись', 'записи', 'записей')})</Button> : null}
      <p className="hint center">{loggedIn ? 'История синхронизируется с вашим аккаунтом.' : 'История хранится только на этом устройстве. Войдите в аккаунт, чтобы видеть её на других.'}</p>
    </Page>
  );
}
