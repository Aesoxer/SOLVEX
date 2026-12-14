import type { ReactNode } from 'react';
import type { Textbook } from '../../shared/types.ts';
import { authorsLine, textbookMeta } from '../lib/format.ts';
import { Cover } from './Cover.tsx';
import { Row } from './kit.tsx';

export function BookRow({ book, to, sub }: { book: Textbook; to: string; sub?: ReactNode }) {
  return <Row lead={<Cover book={book} />} title={book.title} sub={sub ?? <>{authorsLine(book)}<br />{textbookMeta(book)}</>} to={to} />;
}
