import { useStore } from '../lib/store.ts';
import { toasts } from '../store/toast.ts';
import { Icon } from './Icon.tsx';

export function Toaster() {
  const list = useStore(toasts);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast glass toast-${t.kind}${t.leaving ? ' leaving' : ''}`}>
          <Icon name={t.kind === 'error' ? 'alert' : t.kind === 'ok' ? 'ok' : 'info'} size={16} />
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
}
