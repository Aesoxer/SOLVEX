/** The journal of the owner's actions: who did what and when (kept by the server; nothing here can be changed). */
import type { OwnerLogItem } from '../../../shared/owner.ts';
import { LOG_ACTION_LABEL } from '../../../shared/owner.ts';
import { api } from '../../lib/api.ts';
import { fmtDate, plural } from '../../lib/format.ts';
import { DataTable } from '../../ui/DataTable.tsx';
import type { Column } from '../../ui/DataTable.tsx';
import { Button, Empty, ErrorBox } from '../../ui/kit.tsx';
import { useOwnerPaged } from './hooks.ts';

const COLUMNS: Array<Column<OwnerLogItem>> = [
  { id: 'action', header: 'Действие', primary: true, width: 'minmax(0, 1.6fr)', cell: (l) => LOG_ACTION_LABEL[l.action] ?? l.action },
  { id: 'at', header: 'Когда', width: '1.2fr', bare: true, cell: (l) => fmtDate(l.at) },
  { id: 'target', header: 'Кто или что', width: '1fr', cell: (l) => l.target },
  { id: 'detail', header: 'Подробности', width: 'minmax(0, 1.6fr)', cell: (l) => l.detail },
];

export function Journal() {
  const list = useOwnerPaged<OwnerLogItem>((o, signal) => api.owner.log(o, signal), []);
  return (
    <div className="o-tab">
      {list.error ? <ErrorBox message={list.error} onRetry={list.reload} /> : null}
      <p className="hint o-count" aria-live="polite">
        {list.loading && list.items.length === 0 ? 'Загрузка…' : `${list.total} ${plural(list.total, 'запись', 'записи', 'записей')}, новые сверху`}
      </p>
      <DataTable
        label="Журнал действий владельца"
        columns={COLUMNS}
        rows={list.items}
        rowKey={(l) => String(l.id)}
        loading={list.loading}
        empty={<Empty icon="history" title="Журнал пуст" text="Входы, блокировки, ключи и удаления записываются сюда." />}
      />
      {list.more ? <Button variant="glass" size="lg" full loading={list.loadingMore} onClick={list.loadMore}>Показать ещё</Button> : null}
      <p className="hint">В журнале нет ни ключей, ни паролей: только что произошло, с чем и когда.</p>
    </div>
  );
}
