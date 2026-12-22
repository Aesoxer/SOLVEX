import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';
import { registerSW } from './lib/pwa.ts';
import { startReminders } from './lib/reminder.ts';
import { bootSession, startAccountSync } from './store/session.ts';
import { applyAppearance, watchSystem } from './store/settings.ts';
import './styles/base.css';
import './styles/ui.css';
import './styles/pages.css';
import './styles/table.css';
import './styles/owner.css';
import './styles/motion.css';

applyAppearance();
watchSystem();
void bootSession();
startAccountSync();
void registerSW();
startReminders();

const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);
