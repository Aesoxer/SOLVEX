import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, match, navigate, scrollWhenLeft, useLoc } from './lib/router.tsx';
import { pwa, applyUpdate } from './lib/pwa.ts';
import { useStore } from './lib/store.ts';
import { useOnline } from './lib/hooks.ts';
import { leaveGhost } from './lib/ghost.ts';
import { motionK, useThumb } from './lib/motion.ts';
import { useLiquid } from './lib/liquid.ts';
import { useSetting } from './store/settings.ts';
import { AccountPage } from './pages/Account.tsx';
import { BookPage } from './pages/Book.tsx';
import { CatalogPage } from './pages/Catalog.tsx';
import { HistoryPage } from './pages/History.tsx';
import { LabPage } from './pages/Lab.tsx';
import { OwnerPage } from './pages/Owner.tsx';
import { Home } from './pages/Home.tsx';
import { ResultPage } from './pages/Result.tsx';
import { ScanPage } from './pages/Scan.tsx';
import { SearchPage } from './pages/Search.tsx';
import { SettingsPage } from './pages/Settings.tsx';
import { SolvePage } from './pages/Solve.tsx';
import { TheoryPage } from './pages/Theory.tsx';
import { Icon } from './ui/Icon.tsx';
import { Button, ConfirmHost, Empty, Page, Row, Sheet } from './ui/kit.tsx';
import { Toaster } from './ui/Toaster.tsx';

const NAV: Record<string, { label: string; icon: string; to: string; active: (p: string) => boolean }> = {
  home: { label: 'Главная', icon: 'home', to: '/', active: (p) => p === '/' || p === '/search' },
  catalog: { label: 'Каталог', icon: 'catalog', to: '/catalog', active: (p) => p.startsWith('/catalog') || p.startsWith('/book') },
  scan: { label: 'Фото', icon: 'scan', to: '/scan', active: (p) => p === '/scan' },
  history: { label: 'История', icon: 'history', to: '/history', active: (p) => p.startsWith('/history') || p.startsWith('/result') },
};

function NavBar() {
  const items = useSetting<string[]>('nav.items');
  const loc = useLoc();
  const [sheet, setSheet] = useState(false);
  const pill = useRef<HTMLDivElement>(null);
  const shown = Object.entries(NAV).filter(([id]) => items.includes(id));
  const active = shown.find(([, it]) => it.active(loc.path))?.[0] ?? '';
  // the filled "drop" under the current section slides to the one you open; held or dragged it turns to glass and follows the finger
  useThumb(pill, '[aria-current="page"]', `${active}|${shown.map(([id]) => id).join()}`);
  useLiquid(pill, '.nav-item');
  const go = (to: string): void => {
    setSheet(false);
    navigate(to);
  };
  return (
    <>
      <div className="nav-fade" aria-hidden="true" />
      <nav className="nav" aria-label="Основная навигация">
        <div ref={pill} className="nav-pill glass">
          <span className="thumb" aria-hidden="true"><i /></span>
          {shown.map(([id, it]) => (
            <Link key={id} to={it.to} className="nav-item" aria-label={it.label} {...(it.active(loc.path) ? { 'aria-current': 'page' } : {})}>
              <Icon name={it.icon} size={22} fill={it.active(loc.path)} />
              <span>{it.label}</span>
            </Link>
          ))}
        </div>
        <button type="button" className="nav-plus" aria-label="Новое задание" onClick={() => setSheet(true)}>
          <Icon name="plus" size={26} strokeWidth={2} />
        </button>
      </nav>
      <Sheet open={sheet} onClose={() => setSheet(false)} title="Новое задание">
        <div className="group">
          <Row icon="camera" title="Сфотографировать" sub="Распознаем текст, его можно поправить" onClick={() => go('/scan')} chevron />
          <Row icon="type" title="Ввести условие" sub="Вставьте или напишите текст задания" onClick={() => go('/solve')} chevron />
          <Row icon="hash" title="Номер из учебника" sub="Найдём условие в базе по учебнику и номеру" onClick={() => go('/solve?mode=number')} chevron />
          <Row icon="catalog" title="Найти учебник" onClick={() => go('/catalog')} chevron />
        </div>
      </Sheet>
    </>
  );
}

function Banner() {
  const online = useOnline();
  const updateReady = useStore(pwa, (s) => s.updateReady);
  if (updateReady) {
    return (
      <div className="banner glass" role="status">
        <span>Доступна новая версия</span>
        <Button size="sm" onClick={applyUpdate}>Обновить</Button>
      </div>
    );
  }
  if (!online) {
    return (
      <div className="banner glass" role="status">
        <Icon name="wifi-off" size={15} />
        <span>Нет сети: доступны каталог из кэша и история</span>
      </div>
    );
  }
  return null;
}

function NotFound() {
  return <Page title="Нет такой страницы" back="/"><Empty icon="help" title="Страница не найдена" action={<Button onClick={() => navigate('/')}>На главную</Button>} /></Page>;
}

function Routes() {
  const { path } = useLoc();
  let m: Record<string, string> | null;
  if (path === '/') return <Home />;
  if (path === '/search') return <SearchPage />;
  if (path === '/catalog') return <CatalogPage />;
  if (path === '/theory') return <TheoryPage />;
  if (path === '/lab') return <LabPage />;
  if ((m = match(path, '/lab/:tool'))) return <LabPage tool={m.tool as string} />;
  if ((m = match(path, '/book/:id'))) return <BookPage id={m.id as string} />;
  if (path === '/solve') return <SolvePage />;
  if (path === '/scan') return <ScanPage />;
  if ((m = match(path, '/result/:id'))) return <ResultPage id={m.id as string} />;
  if (path === '/history') return <HistoryPage />;
  if (path === '/settings') return <SettingsPage />;
  if ((m = match(path, '/settings/:cat'))) return <SettingsPage cat={m.cat as string} />;
  if (path === '/account') return <AccountPage />;
  if (path === '/owner') return <OwnerPage />;
  return <NotFound />;
}

const START: Record<string, string> = { catalog: '/catalog', history: '/history', scan: '/scan', solve: '/solve' };

export function App() {
  const { path, dir } = useLoc();
  const route = useRef<HTMLDivElement>(null);
  const last = useRef<{ el: HTMLElement | null; at: number }>({ el: null, at: 0 });
  const start = useSetting<string>('interface.startPage');
  // the screen that was here a moment ago leaves as a picture (not one that was only a flash before the start-page redirect)
  useLayoutEffect(() => {
    const prev = last.current;
    last.current = { el: route.current, at: performance.now() };
    if (prev.el && prev.el !== route.current && !prev.el.isConnected && performance.now() - prev.at > 300) leaveGhost(prev.el, dir, scrollWhenLeft());
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  // the start page applies once, when the app is opened on "/" (not when the user taps "Главная")
  useEffect(() => {
    if (location.pathname === '/' && START[start]) navigate(START[start] as string, { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // a screen is "settled" a moment after it opened: what appears after that (a list that finished loading) does not wait in the entrance queue
  useEffect(() => {
    const el = route.current;
    if (!el) return;
    const t = setTimeout(() => {
      el.dataset.settled = '1';
    }, 900 * motionK());
    return () => clearTimeout(t);
  }, [path]);
  return (
    <>
      <Banner />
      <div className="route" key={path} data-dir={dir} ref={route}>
        <Routes />
      </div>
      <NavBar />
      <Toaster />
      <ConfirmHost />
    </>
  );
}
