/**
 * The settings registry (section 17). Every setting is declared once here: where it lives, how it is edited,
 * its default, on which platforms it works and when it makes sense. The settings screen, search, reset, profiles,
 * export/import, sync and the code that applies a setting are all driven by this list.
 */
import { EXTERNAL_SOURCES } from '../../shared/external.ts';
import { SUBJECTS } from '../../shared/subjects.ts';
import type { AppConfig, ProviderInfo } from '../../shared/types.ts';
import type { Platform } from '../lib/platform.ts';
import { ACCENTS, ANSWER_COLORS, THEMES } from './themes.ts';

export type SettingValue = string | number | boolean | string[] | null;
export type Values = Record<string, SettingValue>;
export interface Opt {
  value: string;
  label: string;
  hint?: string;
}

export interface SettingsCtx {
  platform: Platform;
  config: AppConfig | null;
  /** effective values (defaults filled in) */
  values: Values;
  loggedIn: boolean;
  provider: ProviderInfo | null;
}

type Dyn<T> = T | ((c: SettingsCtx) => T);

export type Control =
  | { type: 'switch' }
  | { type: 'slider'; min: number; max: Dyn<number>; step: number; unit?: string }
  | { type: 'segmented'; options: Dyn<Opt[]> }
  | { type: 'select'; options: Dyn<Opt[]> }
  | { type: 'swatches'; options: Array<{ id: string; name: string; color: string | null }> }
  | { type: 'chips'; options: Dyn<Opt[]>; min?: number }
  | { type: 'order'; options: Opt[]; min?: number }
  | { type: 'text'; max: number; multiline?: boolean; placeholder?: string }
  | { type: 'color' }
  | { type: 'time' }
  | { type: 'theme' };

export type CategoryId = 'appearance' | 'interface' | 'ai' | 'study' | 'search' | 'notifications' | 'privacy' | 'data' | 'profiles' | 'advanced';

export interface SettingDef {
  id: string;
  category: CategoryId;
  group?: string;
  label: string;
  description: string;
  keywords?: string;
  control: Control;
  default: SettingValue;
  /** works only on these platforms: elsewhere the setting is shown disabled with the reason */
  platforms?: Platform[];
  unsupported?: string;
  /** false → the setting is hidden because it makes no sense now (e.g. the chosen model cannot do it) */
  visible?: (c: SettingsCtx) => boolean;
  /** why it is hidden: listed under "Недоступно для выбранной модели" */
  hiddenWhy?: string;
  /** extra values set when this one changes (e.g. choosing an AI profile) */
  apply?: (value: SettingValue) => Values;
}

export interface CategoryDef {
  id: CategoryId;
  title: string;
  description: string;
  icon: string;
}

export const CATEGORIES: CategoryDef[] = [
  { id: 'appearance', title: 'Внешний вид', description: 'Темы, цвета, Liquid Glass, анимации', icon: 'palette' },
  { id: 'interface', title: 'Интерфейс', description: 'Главный экран, навигация, карточки заданий', icon: 'layout' },
  { id: 'ai', title: 'ИИ и решения', description: 'Провайдер, подробность, варианты, проверка', icon: 'brain' },
  { id: 'study', title: 'Учёба', description: 'Класс, цели, режим «подумай сам»', icon: 'cap' },
  { id: 'search', title: 'Поиск', description: 'Запросы, история поиска, задержка', icon: 'search' },
  { id: 'notifications', title: 'Уведомления', description: 'Подсказки, напоминания, вибрация', icon: 'bell' },
  { id: 'privacy', title: 'Приватность и безопасность', description: 'История, общий доступ к заданиям, аккаунт', icon: 'shield' },
  { id: 'data', title: 'Данные и хранилище', description: 'Память устройства, кэш, экспорт и импорт', icon: 'database' },
  { id: 'profiles', title: 'Профили', description: 'Готовые наборы настроек и свои профили', icon: 'layers' },
  { id: 'advanced', title: 'Дополнительно', description: 'Производительность, диагностика, версия', icon: 'flask' },
];

const o = (value: string, label: string, hint?: string): Opt => (hint ? { value, label, hint } : { value, label });
const general = (c: SettingsCtx): boolean => c.provider?.capabilities.general !== false;
const GENERAL_WHY = 'Встроенный решатель считает по строгим правилам, поэтому не принимает эти пожелания.';

export const HOME_BLOCKS: Opt[] = [
  o('search', 'Поиск'),
  o('quick', 'Быстрые действия'),
  o('goal', 'Цель на день'),
  o('subjects', 'Граф предметов'),
  o('theory', 'Теория'),
  o('lab', 'Интерактив и игры'),
  o('recent', 'Недавно открытые'),
  o('favorites', 'Избранные учебники'),
];
export const QUICK_ACTIONS: Opt[] = [o('photo', 'По фото'), o('number', 'По номеру'), o('text', 'По тексту'), o('catalog', 'Каталог'), o('theory', 'Теория')];
export const NAV_ITEMS: Opt[] = [o('home', 'Главная'), o('catalog', 'Каталог'), o('scan', 'Фото'), o('history', 'История')];
export const TASK_SECTIONS: Opt[] = [
  o('condition', 'Условие'),
  o('textbook', 'Сведения об учебнике'),
  o('check', 'Проверка ответа'),
  o('similar', 'Похожие задания'),
  o('sources', 'Внешние источники'),
  o('provenance', 'Происхождение результата'),
];

const subjectOpts = SUBJECTS.map((s) => o(s.id, s.name));
const gradeOpts = [o('', 'Не выбран'), ...Array.from({ length: 11 }, (_, i) => o(String(i + 1), `${i + 1} класс`))];

/** Choosing an AI profile also moves the detail settings to sensible values (they can be adjusted afterwards). */
const PROFILE_PRESETS: Record<string, Values> = {
  simple: { 'ai.detail': 2, 'ai.length': 'short', 'ai.difficulty': 'easier', 'ai.style': 'friendly' },
  school: { 'ai.detail': 3, 'ai.length': 'medium', 'ai.difficulty': 'auto', 'ai.style': 'friendly' },
  detailed: { 'ai.detail': 5, 'ai.length': 'long', 'ai.difficulty': 'standard', 'ai.style': 'neutral' },
  advanced: { 'ai.detail': 4, 'ai.length': 'medium', 'ai.difficulty': 'harder', 'ai.style': 'formal' },
};

export const SETTINGS: SettingDef[] = [
  // ─── Внешний вид ───────────────────────────────────────────────────────────
  { id: 'appearance.theme', category: 'appearance', group: 'Тема', label: 'Тема оформления', description: 'Готовые темы и ваши собственные.', keywords: 'тема цвет black gloss midnight graphite violet arctic pure black', control: { type: 'theme' }, default: 'pureblack' },
  { id: 'appearance.mode', category: 'appearance', group: 'Тема', label: 'Светлая или тёмная', description: '«Как в теме» оставляет тему как есть. «Системная» следует настройке iPhone.', keywords: 'светлая тёмная dark light system', control: { type: 'segmented', options: [o('auto', 'Как в теме'), o('dark', 'Тёмная'), o('light', 'Светлая'), o('system', 'Системная')] }, default: 'auto' },
  { id: 'appearance.accent', category: 'appearance', group: 'Цвета', label: 'Акцентный цвет', description: 'Кнопки, переключатели, выделения.', keywords: 'акцент цвет accent', control: { type: 'swatches', options: ACCENTS }, default: 'theme' },
  { id: 'appearance.accentCustom', category: 'appearance', group: 'Цвета', label: 'Свой акцентный цвет', description: 'Любой цвет в формате #RRGGBB.', control: { type: 'color' }, default: '#8b7cff', visible: (c) => c.values['appearance.accent'] === 'custom' },
  { id: 'appearance.answerColor', category: 'appearance', group: 'Цвета', label: 'Цвет выделения ответа', description: 'Рамка и подсветка блока с ответом.', keywords: 'ответ подсветка highlight', control: { type: 'swatches', options: ANSWER_COLORS }, default: 'accent' },
  { id: 'appearance.glassIntensity', category: 'appearance', group: 'Liquid Glass', label: 'Интенсивность стекла', description: 'Яркость бликов и границ стеклянных панелей.', keywords: 'liquid glass стекло блик', control: { type: 'slider', min: 0, max: 100, step: 5, unit: '%' }, default: 60 },
  { id: 'appearance.glassTransparency', category: 'appearance', group: 'Liquid Glass', label: 'Прозрачность стекла', description: 'Чем больше, тем сильнее виден фон сквозь панели.', control: { type: 'slider', min: 0, max: 100, step: 5, unit: '%' }, default: 50 },
  { id: 'appearance.glassBlur', category: 'appearance', group: 'Liquid Glass', label: 'Размытие', description: 'Сила размытия фона за стеклом.', keywords: 'blur размытие', control: { type: 'slider', min: 0, max: 40, step: 2, unit: 'px' }, default: 24, visible: (c) => c.values['fx.blur'] !== false },
  { id: 'appearance.radius', category: 'appearance', group: 'Форма', label: 'Скругление карточек', description: 'Радиус углов карточек и панелей.', keywords: 'радиус скругление', control: { type: 'slider', min: 8, max: 32, step: 2, unit: 'px' }, default: 24 },
  { id: 'appearance.density', category: 'appearance', group: 'Форма', label: 'Плотность (компактный режим)', description: 'Расстояния между элементами. «Компактная» помещает больше на экран.', keywords: 'компактный плотность compact', control: { type: 'segmented', options: [o('compact', 'Компактная'), o('comfortable', 'Обычная'), o('spacious', 'Свободная')] }, default: 'comfortable' },
  { id: 'appearance.fontScale', category: 'appearance', group: 'Размеры', label: 'Размер шрифта', description: 'Масштаб всего текста.', keywords: 'шрифт размер текст font', control: { type: 'slider', min: 85, max: 130, step: 5, unit: '%' }, default: 100 },
  { id: 'appearance.uiScale', category: 'appearance', group: 'Размеры', label: 'Масштаб интерфейса', description: 'Размер кнопок, отступов и значков.', keywords: 'масштаб scale', control: { type: 'slider', min: 90, max: 115, step: 5, unit: '%' }, default: 100 },
  { id: 'appearance.font', category: 'appearance', group: 'Размеры', label: 'Шрифт', description: 'Используются шрифты вашего устройства.', control: { type: 'segmented', options: [o('system', 'SF Pro'), o('rounded', 'Округлый'), o('serif', 'С засечками'), o('mono', 'Моно')] }, default: 'system' },
  { id: 'appearance.animStyle', category: 'appearance', group: 'Анимации', label: 'Стиль анимаций', description: '«Выключены» убирает почти всё движение.', keywords: 'анимация animation', control: { type: 'segmented', options: [o('smooth', 'Плавные'), o('snappy', 'Быстрые'), o('none', 'Выключены')] }, default: 'smooth' },
  { id: 'appearance.animSpeed', category: 'appearance', group: 'Анимации', label: 'Скорость анимаций', description: 'Быстрее или медленнее.', control: { type: 'slider', min: 50, max: 150, step: 10, unit: '%' }, default: 100, visible: (c) => c.values['appearance.animStyle'] !== 'none' },
  { id: 'fx.blur', category: 'appearance', group: 'Эффекты', label: 'Размытие под стеклом', description: 'Выключите, если приложение тормозит: панели станут матовыми.', keywords: 'blur размытие', control: { type: 'switch' }, default: true },
  { id: 'fx.gloss', category: 'appearance', group: 'Эффекты', label: 'Блики на стекле', description: 'Светлый отблеск на верхней грани панелей.', control: { type: 'switch' }, default: true },
  { id: 'fx.shadows', category: 'appearance', group: 'Эффекты', label: 'Тени', description: 'Мягкие тени под карточками и панелями.', control: { type: 'switch' }, default: true },
  { id: 'fx.glow', category: 'appearance', group: 'Эффекты', label: 'Свечение фона', description: 'Цветные пятна света на заднем плане.', control: { type: 'switch' }, default: true },
  { id: 'fx.dots', category: 'appearance', group: 'Эффекты', label: 'Анимация точек', description: 'Точки на главном экране загораются волной.', keywords: 'точки dot matrix анимация', control: { type: 'switch' }, default: true },
  { id: 'fx.pageTransitions', category: 'appearance', group: 'Эффекты', label: 'Переходы между экранами', description: 'Новый экран приезжает справа, а при возврате слева; между разделами нижней панели — мягкое появление.', keywords: 'переходы экран анимация', control: { type: 'switch' }, default: true },
  { id: 'fx.stagger', category: 'appearance', group: 'Эффекты', label: 'Появление по очереди', description: 'Блоки экрана и строки списков выезжают друг за другом, а не все сразу.', keywords: 'каскад список очередь анимация stagger', control: { type: 'switch' }, default: true },
  { id: 'fx.themeFade', category: 'appearance', group: 'Эффекты', label: 'Плавная смена темы', description: 'Цвета перетекают друг в друга, когда вы меняете тему или акцент, а не переключаются рывком.', keywords: 'тема цвет акцент переход fade', control: { type: 'switch' }, default: true },
  { id: 'nav.position', category: 'appearance', group: 'Навигация', label: 'Положение панели навигации', description: 'Снизу или слева (узкая боковая панель).', keywords: 'навигация меню nav', control: { type: 'segmented', options: [o('bottom', 'Снизу'), o('side', 'Сбоку')] }, default: 'bottom' },
  { id: 'nav.style', category: 'appearance', group: 'Навигация', label: 'Вид панели', description: 'Парящая стеклянная панель или сплошная.', control: { type: 'segmented', options: [o('glass', 'Стекло'), o('solid', 'Сплошная')] }, default: 'glass' },
  { id: 'nav.content', category: 'appearance', group: 'Навигация', label: 'Вид пунктов панели', description: 'Только текст, только значки или значок с подписью.', control: { type: 'segmented', options: [o('text', 'Текст'), o('icons', 'Значки'), o('both', 'Значок и текст')] }, default: 'text' },

  // ─── Интерфейс ─────────────────────────────────────────────────────────────
  { id: 'interface.startPage', category: 'interface', group: 'Запуск', label: 'Стартовая страница', description: 'Что открывается при запуске приложения.', keywords: 'старт запуск', control: { type: 'select', options: [o('home', 'Главная'), o('catalog', 'Каталог'), o('scan', 'Фото'), o('history', 'История')] }, default: 'home' },
  { id: 'home.hero', category: 'interface', group: 'Главный экран', label: 'Шапка главного экрана', description: 'Точечная надпись SOLVEX, обычный заголовок или без шапки.', keywords: 'шапка точки заголовок hero', control: { type: 'segmented', options: [o('dots', 'Точки'), o('title', 'Заголовок'), o('none', 'Скрыть')] }, default: 'dots' },
  { id: 'home.blocks', category: 'interface', group: 'Главный экран', label: 'Блоки главного экрана', description: 'Включайте, скрывайте и меняйте порядок.', keywords: 'главная блоки порядок home', control: { type: 'order', options: HOME_BLOCKS, min: 1 }, default: ['search', 'goal', 'subjects', 'theory', 'lab', 'recent', 'favorites'] },
  { id: 'home.graph', category: 'interface', group: 'Главный экран', label: 'Граф предметов', description: 'Живой: шарики слегка плавают, их можно тянуть, нити возвращают их на место. Спокойный: шарики стоят, пока их не тронешь.', keywords: 'граф шарики предметы obsidian физика анимация', control: { type: 'segmented', options: [o('live', 'Живой'), o('still', 'Спокойный')] }, default: 'live', visible: (c) => (c.values['home.blocks'] as string[]).includes('subjects') },
  { id: 'home.graphLinks', category: 'interface', group: 'Главный экран', label: 'Нити между близкими предметами', description: 'Тонкий пунктир между математикой, алгеброй и геометрией, русским и литературой и так далее.', keywords: 'граф связи нити линии пунктир', control: { type: 'switch' }, default: true, visible: (c) => (c.values['home.blocks'] as string[]).includes('subjects') },
  { id: 'home.subjects', category: 'interface', group: 'Главный экран', label: 'Предметы на главном экране', description: 'Какие предметы показывать на графе.', control: { type: 'chips', options: subjectOpts }, default: SUBJECTS.map((s) => s.id) },
  { id: 'home.quickActions', category: 'interface', group: 'Главный экран', label: 'Быстрые действия', description: 'Кнопки под строкой поиска.', control: { type: 'chips', options: QUICK_ACTIONS, min: 1 }, default: ['photo', 'number', 'text', 'catalog', 'theory'] },
  { id: 'search.bar', category: 'interface', group: 'Главный экран', label: 'Строка поиска', description: 'Большая или компактная.', control: { type: 'segmented', options: [o('large', 'Большая'), o('compact', 'Компактная')] }, default: 'large' },
  { id: 'nav.items', category: 'interface', group: 'Навигация', label: 'Разделы в панели навигации', description: 'Настройки всегда доступны.', control: { type: 'chips', options: NAV_ITEMS, min: 2 }, default: ['home', 'catalog', 'scan', 'history'] },
  { id: 'task.sections', category: 'interface', group: 'Карточка задания', label: 'Что показывать в карточке задания', description: 'Разделы страницы с решением.', keywords: 'задание карточка секции', control: { type: 'chips', options: TASK_SECTIONS }, default: TASK_SECTIONS.map((s) => s.value) },
  { id: 'task.defaultVariant', category: 'interface', group: 'Карточка задания', label: 'Вариант, который открывается первым', description: 'Какую вкладку решения выбирать по умолчанию.', control: { type: 'segmented', options: [o('first', 'Первый'), o('short', 'Краткий'), o('detailed', 'Подробный')] }, default: 'first' },
  { id: 'list.pageSize', category: 'interface', group: 'Списки', label: 'Записей на экран', description: 'Сколько учебников и записей загружать за раз.', keywords: 'страница размер список', control: { type: 'segmented', options: [o('10', '10'), o('20', '20'), o('40', '40')] }, default: '20' },
  { id: 'list.covers', category: 'interface', group: 'Списки', label: 'Обложки учебников', description: 'Настоящие обложки (подгружаются с сайта-источника через наш сервер) или точечные, которые рисует приложение.', keywords: 'обложки картинки учебники cover', control: { type: 'segmented', options: [o('real', 'Настоящие'), o('dots', 'Точечные')] }, default: 'real', visible: (c) => c.config?.features.covers === true, hiddenWhy: 'На сервере обложки выключены или ещё не подключены.' },

  // ─── ИИ ────────────────────────────────────────────────────────────────────
  { id: 'ai.provider', category: 'ai', group: 'Модель', label: 'Провайдер', description: 'Кто решает задания. Ключи хранятся на сервере, не в приложении.', keywords: 'провайдер groq qwen gemini google cloudflare workers ai gemma anthropic claude openai модель', control: { type: 'select', options: (c) => [o('auto', 'Выбрать автоматически', 'Как настроено на сервере'), ...(c.config?.providers ?? []).map((p) => o(p.id, p.name, p.available ? undefined : `недоступен: ${p.reason ?? ''}`))] }, default: 'auto' },
  { id: 'ai.model', category: 'ai', group: 'Модель', label: 'Модель', description: 'Из списка, разрешённого на сервере. «Авто»: обычная модель, а для доказательств и сложных задач — более сильная, если она настроена.', control: { type: 'select', options: (c) => [o('auto', 'Авто'), ...(c.provider?.models ?? []).map((m) => o(m, m))] }, default: 'auto', visible: (c) => (c.provider?.models.length ?? 0) > 1, hiddenWhy: 'У выбранного провайдера одна модель.' },
  { id: 'ai.profile', category: 'ai', group: 'Объяснение', label: 'Профиль объяснения', description: 'Школьный, простой, подробный или продвинутый. Выбор подставляет рекомендуемые значения ниже.', keywords: 'профиль школьный простой подробный продвинутый', control: { type: 'segmented', options: [o('simple', 'Простой'), o('school', 'Школьный'), o('detailed', 'Подробный'), o('advanced', 'Продвинутый')] }, default: 'school', visible: general, hiddenWhy: GENERAL_WHY, apply: (v) => PROFILE_PRESETS[String(v)] ?? {} },
  { id: 'ai.detail', category: 'ai', group: 'Объяснение', label: 'Подробность', description: 'От самой краткой записи до разбора каждого шага.', control: { type: 'slider', min: 1, max: 5, step: 1 }, default: 3, visible: general, hiddenWhy: GENERAL_WHY },
  { id: 'ai.length', category: 'ai', group: 'Объяснение', label: 'Длина ответа', description: 'Сколько текста в каждом варианте.', control: { type: 'segmented', options: [o('short', 'Короткий'), o('medium', 'Средний'), o('long', 'Длинный')] }, default: 'medium', visible: general, hiddenWhy: GENERAL_WHY },
  { id: 'ai.difficulty', category: 'ai', group: 'Объяснение', label: 'Сложность объяснения', description: 'Проще, как в учебнике или сложнее.', control: { type: 'select', options: [o('auto', 'По классу'), o('easier', 'Проще'), o('standard', 'Как в учебнике'), o('harder', 'Сложнее')] }, default: 'auto', visible: general, hiddenWhy: GENERAL_WHY },
  { id: 'ai.style', category: 'ai', group: 'Объяснение', label: 'Стиль', description: 'Тон текста.', control: { type: 'select', options: [o('friendly', 'Дружелюбный'), o('neutral', 'Нейтральный'), o('formal', 'Строгий'), o('notebook', 'Как в тетради')] }, default: 'friendly', visible: general, hiddenWhy: GENERAL_WHY },
  { id: 'ai.userNote', category: 'ai', group: 'Объяснение', label: 'Свои пожелания', description: 'Например: «объясняй как для пятиклассника». Короткая фраза до 400 знаков.', control: { type: 'text', max: 400, multiline: true, placeholder: 'Без пожеланий' }, default: '', visible: general, hiddenWhy: GENERAL_WHY },
  { id: 'ai.variants', category: 'ai', group: 'Варианты ответа', label: 'Число вариантов', description: 'Сколько разных вариантов решения показывать.', keywords: 'варианты количество', control: { type: 'slider', min: 1, max: (c) => c.provider?.capabilities.maxVariants ?? 4, step: 1 }, default: 4 },
  { id: 'ai.autoShort', category: 'ai', group: 'Варианты ответа', label: 'Краткая запись для тетради', description: 'Добавлять вариант «Кратко».', control: { type: 'switch' }, default: true },
  { id: 'ai.alternatives', category: 'ai', group: 'Варианты ответа', label: 'Альтернативные способы', description: 'Показывать другой способ решения, только если он действительно существует.', control: { type: 'switch' }, default: true },
  { id: 'ai.autoCheck', category: 'ai', group: 'Варианты ответа', label: 'Проверка ответа', description: 'Подставлять результат обратно и сверять ответ ИИ с точным решателем.', keywords: 'проверка check', control: { type: 'switch' }, default: true },
  { id: 'ai.preferExact', category: 'ai', group: 'Поиск совпадений', label: 'Приоритет точного совпадения', description: 'Если задание найдено в базе учебника и подтверждено, решать именно сохранённый текст.', control: { type: 'switch' }, default: false },
  { id: 'ai.externalSearch', category: 'ai', group: 'Поиск совпадений', label: 'Ссылки на внешние сайты', description: 'Поисковые ссылки на ГДЗ и официальные ресурсы. Мы не копируем их содержимое и не проверяем, что там есть ваше задание.', keywords: 'гдз внешний поиск источники', control: { type: 'switch' }, default: true },
  { id: 'ai.externalSources', category: 'ai', group: 'Поиск совпадений', label: 'Источники', description: 'Где искать. Пусто — стандартный набор.', control: { type: 'chips', options: EXTERNAL_SOURCES.map((s) => o(s.id, s.name)) }, default: [], visible: (c) => c.values['ai.externalSearch'] !== false },
  { id: 'ai.searchEngine', category: 'ai', group: 'Поиск совпадений', label: 'Поисковая система для ссылок', description: 'Через что открывать поиск по сайтам.', control: { type: 'segmented', options: [o('yandex', 'Яндекс'), o('google', 'Google'), o('duckduckgo', 'DuckDuckGo')] }, default: 'yandex', visible: (c) => c.values['ai.externalSearch'] !== false },

  // ─── Учёба ─────────────────────────────────────────────────────────────────
  { id: 'study.grade', category: 'study', group: 'Мой класс', label: 'Класс по умолчанию', description: 'Подставляется в новые задания, чтобы объяснение подходило по уровню.', keywords: 'класс grade', control: { type: 'select', options: gradeOpts }, default: '' },
  { id: 'study.hideAnswer', category: 'study', group: 'Режим «подумай сам»', label: 'Прятать ответ до нажатия', description: 'Сначала решение, ответ раскрывается по кнопке: чтобы не списывать, а понять.', keywords: 'спрятать ответ подумай', control: { type: 'switch' }, default: false },
  { id: 'study.dailyGoal', category: 'study', group: 'Цели', label: 'Цель на день', description: 'Сколько заданий разобрать за день. 0 — без цели. Прогресс виден на главном экране.', keywords: 'цель день goal', control: { type: 'slider', min: 0, max: 30, step: 1 }, default: 0 },

  // ─── Поиск ─────────────────────────────────────────────────────────────────
  { id: 'search.defaultMode', category: 'search', group: 'Поиск заданий', label: 'Способ по умолчанию', description: 'С чего начинать на странице решения.', control: { type: 'segmented', options: [o('text', 'Текст'), o('number', 'Номер'), o('photo', 'Фото')] }, default: 'text' },
  { id: 'search.remember', category: 'search', group: 'Запросы', label: 'Запоминать запросы', description: 'Хранить последние запросы на этом устройстве.', control: { type: 'switch' }, default: true },
  { id: 'search.showRecent', category: 'search', group: 'Запросы', label: 'Показывать последние запросы', description: 'Подсказки под строкой поиска.', control: { type: 'switch' }, default: true, visible: (c) => c.values['search.remember'] !== false },
  { id: 'search.debounce', category: 'search', group: 'Запросы', label: 'Задержка перед поиском', description: 'Сколько ждать после ввода, прежде чем искать. Меньше — быстрее, но больше запросов.', control: { type: 'slider', min: 100, max: 600, step: 50, unit: ' мс' }, default: 250 },

  // ─── Уведомления ───────────────────────────────────────────────────────────
  { id: 'notify.toasts', category: 'notifications', group: 'В приложении', label: 'Всплывающие сообщения', description: 'Короткие подтверждения: «Скопировано», «Сохранено».', control: { type: 'switch' }, default: true },
  { id: 'notify.reminder', category: 'notifications', group: 'Напоминание', label: 'Напоминание об учёбе', description: 'Напомнить в выбранное время. Работает только пока приложение открыто: push-уведомления на сервере не настроены.', keywords: 'напоминание reminder', control: { type: 'switch' }, default: false },
  { id: 'notify.reminderTime', category: 'notifications', group: 'Напоминание', label: 'Время напоминания', description: 'Когда показать напоминание.', control: { type: 'time' }, default: '17:00', visible: (c) => c.values['notify.reminder'] === true },
  { id: 'notify.haptics', category: 'notifications', group: 'Отклик', label: 'Вибрация', description: 'Лёгкий отклик на действия.', control: { type: 'switch' }, default: true, platforms: ['android', 'desktop'], unsupported: 'iPhone не разрешает вибрацию из веб-приложений.' },

  // ─── Приватность ───────────────────────────────────────────────────────────
  { id: 'privacy.saveHistory', category: 'privacy', group: 'История', label: 'Сохранять историю на устройстве', description: 'Выключите, и решения не будут запоминаться.', keywords: 'история приватность', control: { type: 'switch' }, default: true },
  { id: 'privacy.syncHistory', category: 'privacy', group: 'История', label: 'Сохранять историю в аккаунте', description: 'Решения будут доступны на других устройствах.', control: { type: 'switch' }, default: true, visible: (c) => c.loggedIn, hiddenWhy: 'Нужно войти в аккаунт.' },
  { id: 'privacy.contribute', category: 'privacy', group: 'Общая база заданий', label: 'Делиться текстом заданий', description: 'Если указан учебник и номер, текст условия сохраняется в общей базе, и другие ученики смогут найти задание по номеру. Личные данные не передаются. По умолчанию выключено.', keywords: 'делиться база вклад', control: { type: 'switch' }, default: false },

  // ─── Дополнительно ─────────────────────────────────────────────────────────
  { id: 'adv.perf', category: 'advanced', group: 'Производительность', label: 'Режим производительности', description: 'Отключает размытие, блики, тени, свечение и анимации. Для слабых устройств и экономии батареи.', keywords: 'производительность performance батарея', control: { type: 'switch' }, default: false },
  { id: 'adv.reduceMotion', category: 'advanced', group: 'Производительность', label: 'Уменьшение движения', description: '«Системное» следует настройке iPhone «Уменьшение движения».', control: { type: 'segmented', options: [o('system', 'Системное'), o('on', 'Включить'), o('off', 'Выключить')] }, default: 'system' },
  { id: 'adv.confirmDelete', category: 'advanced', group: 'Поведение', label: 'Подтверждать удаление', description: 'Спрашивать перед удалением истории и данных.', control: { type: 'switch' }, default: true },
  { id: 'adv.experimental', category: 'advanced', group: 'Эксперименты', label: 'Экспериментальные функции', description: 'Открывает дополнительные параметры, которые ещё дорабатываются.', control: { type: 'switch' }, default: false },
  { id: 'adv.showMeta', category: 'advanced', group: 'Эксперименты', label: 'Служебная информация в решении', description: 'Показывать модель, провайдера и способ проверки под результатом.', control: { type: 'switch' }, default: false, visible: (c) => c.values['adv.experimental'] === true, hiddenWhy: 'Включите «Экспериментальные функции».' },
  { id: 'adv.diagnostics', category: 'advanced', group: 'Диагностика', label: 'Показывать диагностику', description: 'Версия, платформа, состояние кэша и сервера: пригодится при обращении за помощью.', control: { type: 'switch' }, default: false },
];

const BY_ID = new Map(SETTINGS.map((s) => [s.id, s]));
export const settingDef = (id: string): SettingDef | undefined => BY_ID.get(id);
export const defaultValues = (): Values => Object.fromEntries(SETTINGS.map((s) => [s.id, s.default]));
export const THEME_IDS = THEMES.map((t) => t.id);

const resolve = <T,>(v: Dyn<T>, ctx: SettingsCtx): T => (typeof v === 'function' ? (v as (c: SettingsCtx) => T)(ctx) : v);
export const optionsOf = (def: SettingDef, ctx: SettingsCtx): Opt[] => {
  const c = def.control;
  return c.type === 'segmented' || c.type === 'select' || c.type === 'chips' ? resolve(c.options, ctx) : c.type === 'order' ? c.options : [];
};
export const sliderMax = (c: Extract<Control, { type: 'slider' }>, ctx: SettingsCtx): number => resolve(c.max, ctx);

/** Brings any stored value back to something valid for the control: unknown or broken data never reaches the app. */
export function coerce(def: SettingDef, raw: unknown, ctx: SettingsCtx): SettingValue {
  const c = def.control;
  const d = def.default;
  switch (c.type) {
    case 'switch':
      return typeof raw === 'boolean' ? raw : d;
    case 'slider': {
      // only real numbers (or a non-empty numeric string): Number(null), Number('') and Number(true) would quietly become 0 or 1
      const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
      if (!Number.isFinite(n)) return d;
      const max = sliderMax(c, ctx);
      return Math.min(max, Math.max(c.min, Math.round(n / c.step) * c.step));
    }
    case 'segmented':
    case 'select': {
      const opts = resolve(c.options, ctx).map((x) => x.value);
      const s = raw === null || raw === undefined ? '' : String(raw);
      // dynamic lists (providers, models) may not be loaded yet: accept the stored value then
      return opts.length === 0 || opts.includes(s) || (def.id === 'ai.provider' || def.id === 'ai.model') ? s : d;
    }
    case 'swatches':
      return typeof raw === 'string' && c.options.some((x) => x.id === raw) ? raw : d;
    case 'chips':
    case 'order': {
      if (!Array.isArray(raw)) return d;
      const allowed = new Set(c.type === 'order' ? c.options.map((x) => x.value) : resolve(c.options, ctx).map((x) => x.value));
      const list = [...new Set(raw.filter((x): x is string => typeof x === 'string' && allowed.has(x)))];
      // a stored list in which nothing is known any more (ids renamed in an update) must not empty the screen
      if (raw.length > 0 && list.length === 0) return d;
      return c.min && list.length < c.min ? d : list;
    }
    case 'text':
      return typeof raw === 'string' ? raw.slice(0, c.max) : d;
    case 'color':
      return typeof raw === 'string' && /^#[0-9a-f]{6}$/i.test(raw) ? raw : d;
    case 'time':
      return typeof raw === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw) ? raw : d;
    case 'theme':
      return typeof raw === 'string' && raw.length > 0 && raw.length <= 40 ? raw : d;
  }
}
