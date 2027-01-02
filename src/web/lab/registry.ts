import type { ComponentType } from 'react';

/**
 * The tools of the «Интерактив» section. A tool is one lazily loaded screen (its code is fetched when it is opened,
 * so the main bundle does not grow with every table); to add one: write the component, add a line here.
 */
export interface LabTool {
  id: string;
  title: string;
  /** one line under the title in the list */
  sub: string;
  icon: string;
  group: 'tables' | 'games';
  load: () => Promise<{ default: ComponentType }>;
}

export const LAB_GROUPS: Array<{ id: LabTool['group']; title: string }> = [
  { id: 'tables', title: 'Таблицы и модели' },
  { id: 'games', title: 'Игры' },
];

export const LAB_TOOLS: LabTool[] = [
  { id: 'periodic', title: 'Таблица Менделеева', sub: '118 элементов: поиск, раскраска по свойствам, плавление при нагреве', icon: 'table', group: 'tables', load: () => import('./PeriodicTable.tsx') },
  { id: 'figures', title: 'Фигуры', sub: 'Тяните вершины треугольника, крутите тела: площади и объёмы с формулами', icon: 'triangle', group: 'tables', load: () => import('./Figures.tsx') },
  { id: 'math', title: 'Математика', sub: 'Графики функций с ползунками и тригонометрический круг', icon: 'function', group: 'tables', load: () => import('./MathTool.tsx') },
  { id: 'physics', title: 'Физика', sub: 'Формулы с расчётом, бросок тела и электрические цепи', icon: 'atom', group: 'tables', load: () => import('./Physics.tsx') },
  { id: 'english', title: 'Английский', sub: 'Неправильные глаголы, тренажёр и таблица времён', icon: 'languages', group: 'tables', load: () => import('./English.tsx') },
  { id: 'maps', title: 'Карты', sub: 'Физическая и политическая карта мира: страны, города и игра «покажи на карте»', icon: 'map', group: 'tables', load: () => import('./Maps.tsx') },
  { id: 'anatomy', title: 'Анатомия', sub: '3D-тело: органы, скелет и игра «покажи на модели»', icon: 'bone', group: 'tables', load: () => import('./Anatomy.tsx') },
  { id: 'snake', title: 'Змейка', sub: 'Свайпы по полю, рекорд хранится на устройстве', icon: 'game', group: 'games', load: () => import('./Snake.tsx') },
];

export const labTool = (id: string): LabTool | undefined => LAB_TOOLS.find((t) => t.id === id);

/** The three shown on the home page (the rest are one tap away): two for study and the game. */
export const HOME_TOOLS: LabTool[] = ['periodic', 'math', 'snake'].map((id) => labTool(id)!);
