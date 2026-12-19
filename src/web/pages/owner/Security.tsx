/** Replacing the owner's own key. The current key is typed once more, so a stolen session alone cannot take the service over. */
import { useEffect, useState } from 'react';
import { api } from '../../lib/api.ts';
import { copyText } from '../../lib/format.ts';
import { ownerFailure } from '../../store/owner.ts';
import { toast } from '../../store/toast.ts';
import { Button, Notice, Sheet, TextField } from '../../ui/kit.tsx';

export function RotateKey({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ key: string | null; closed: number } | null>(null);

  // nothing typed here (and above all no new key) stays in the page after the window is closed
  useEffect(() => {
    if (open) return;
    const t = setTimeout(() => {
      setCurrent('');
      setNext('');
      setError(null);
      setDone(null);
    }, 450);
    return () => clearTimeout(t);
  }, [open]);

  const submit = async (): Promise<void> => {
    if (busy || !current.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.owner.rotateKey(current, next.trim() || undefined);
      setDone({ key: r.key ?? null, closed: r.otherSessionsClosed });
      setCurrent('');
      setNext('');
    } catch (e) {
      setError(ownerFailure(e));
    } finally {
      setBusy(false);
    }
  };

  const copy = async (): Promise<void> => {
    if (done?.key && (await copyText(done.key))) toast('Ключ скопирован', 'ok', true);
    else toast('Не удалось скопировать: выделите ключ и скопируйте вручную', 'error');
  };

  return (
    <Sheet open={open} onClose={onClose} title={done ? 'Ключ заменён' : 'Сменить ключ владельца'}>
      {done ? (
        <div className="stack">
          {done.key ? (
            <>
              <Notice kind="warn">Новый ключ показан один раз. На сервере остаётся только его хэш: если потерять ключ, восстановить его будет нельзя.</Notice>
              <div className="o-secret" data-testid="owner-new-key">{done.key}</div>
              <Button size="lg" full icon="copy" onClick={() => void copy()}>Скопировать ключ</Button>
            </>
          ) : (
            <Notice kind="ok">Теперь вход по вашему новому ключу.</Notice>
          )}
          <p className="hint">{done.closed > 0 ? `Закрыто других сеансов владельца: ${done.closed}.` : 'Других сеансов владельца не было.'} Этот сеанс остаётся открытым.</p>
          <Button variant="glass" size="lg" full onClick={onClose}>Готово</Button>
        </div>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <TextField label="Текущий ключ" type="password" name="owner-current" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={current} onChange={(e) => setCurrent(e.target.value)} />
          <TextField
            label="Новый ключ"
            type="password"
            name="owner-next"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={next}
            onChange={(e) => setNext(e.target.value)}
            hint="Необязательно. Пусто — сервер создаст сильный ключ и покажет его один раз. Свой ключ: от 16 символов."
          />
          <Notice kind="info">Все остальные сеансы владельца будут закрыты. Если на сервере задана переменная OWNER_KEY, после смены она больше не действует (кроме режима OWNER_KEY_FORCE).</Notice>
          {error ? <Notice kind="error">{error}</Notice> : null}
          <Button type="submit" size="lg" full loading={busy} disabled={!current.trim()}>Сменить ключ</Button>
        </form>
      )}
    </Sheet>
  );
}
