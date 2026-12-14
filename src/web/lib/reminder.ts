import { todayKey } from './format.ts';
import { getSetting } from '../store/settings.ts';
import { toast } from '../store/toast.ts';
import { safeStorage } from './store.ts';

/** In-app reminder: works while the app is open (there is no push server, the setting says so). */
export function startReminders(): void {
  setInterval(() => {
    if (getSetting('notify.reminder') !== true) return;
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    if (hhmm !== getSetting('notify.reminderTime')) return;
    if (safeStorage.get('solvex.reminded') === todayKey()) return;
    safeStorage.set('solvex.reminded', todayKey());
    toast('Время позаниматься: откройте задание из учебника', 'info', true);
  }, 20_000);
}
