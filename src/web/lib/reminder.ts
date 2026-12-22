import { todayKey } from './format.ts';
import { getSetting } from '../store/settings.ts';
import { toast } from '../store/toast.ts';
import { mine } from './scope.ts';

/** In-app reminder: works while the app is open (there is no push server, the setting says so). */
export function startReminders(): void {
  setInterval(() => {
    if (getSetting('notify.reminder') !== true) return;
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    if (hhmm !== getSetting('notify.reminderTime')) return;
    if (mine.get('solvex.reminded') === todayKey()) return;
    mine.set('solvex.reminded', todayKey());
    toast('Время позаниматься: откройте задание из учебника', 'info', true);
  }, 20_000);
}
