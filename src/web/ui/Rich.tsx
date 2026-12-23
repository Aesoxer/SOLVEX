/**
 * Renders the text of a solution: a tiny markdown subset (**bold**, `code`, lists, headings) and LaTeX in $...$ / $$...$$.
 * Nothing is injected as HTML except KaTeX output (KaTeX is run with trust:false, so it cannot emit links or scripts).
 */
import { memo, useEffect, useState } from 'react';
import type { ReactNode } from 'react';

type KatexLib = { renderToString: (tex: string, opts: Record<string, unknown>) => string };
let katex: KatexLib | null = null;
let loading: Promise<void> | null = null;

function loadKatex(): Promise<void> {
  loading ??= import('katex').then((m) => {
    katex = (m as unknown as { default?: KatexLib }).default ?? (m as unknown as KatexLib);
    if (!document.getElementById('katex-css')) {
      const l = document.createElement('link');
      l.id = 'katex-css';
      l.rel = 'stylesheet';
      l.href = '/assets/katex.css';
      document.head.append(l);
    }
  });
  return loading;
}

// memoized: while a solution is being written, the text is redrawn many times and the finished formulas must not be typeset again
const Tex = memo(function Tex({ tex, display }: { tex: string; display: boolean }) {
  const [, force] = useState(0);
  useEffect(() => {
    if (katex) return;
    let live = true;
    loadKatex().then(() => live && force((n) => n + 1)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  if (!katex) return <code className="tex-raw">{tex}</code>;
  let html: string;
  try {
    html = katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore', trust: false, maxSize: 30, maxExpand: 500 });
  } catch {
    return <code className="tex-raw">{tex}</code>;
  }
  return <span className={display ? 'tex-block' : 'tex'} dangerouslySetInnerHTML={{ __html: html }} />;
});

const INLINE = /(\$[^$\n]+?\$|\*\*[^*\n]+?\*\*|`[^`\n]+?`)/g;

function inline(text: string, key: string): ReactNode[] {
  return text.split(INLINE).filter((p) => p !== '').map((part, i) => {
    const k = `${key}.${i}`;
    if (part.length > 2 && part.startsWith('$') && part.endsWith('$')) return <Tex key={k} tex={part.slice(1, -1).trim()} display={false} />;
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) return <strong key={k}>{inline(part.slice(2, -2), k)}</strong>;
    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) return <code key={k}>{part.slice(1, -1)}</code>;
    return part;
  });
}

type Block = { t: 'p'; text: string } | { t: 'h'; text: string } | { t: 'ul'; items: string[] } | { t: 'ol'; items: string[]; start: number } | { t: 'math'; tex: string };

function parse(src: string): Block[] {
  const math: string[] = [];
  const text = src.replace(/\r\n/g, '\n').replace(/\$\$([\s\S]+?)\$\$/g, (_, tex: string) => `\n\u0000${math.push(tex.trim()) - 1}\u0000\n`);
  const out: Block[] = [];
  let para: string[] = [];
  const flush = (): void => {
    if (para.length) out.push({ t: 'p', text: para.join('\n') });
    para = [];
  };
  let list: { t: 'ul'; items: string[] } | { t: 'ol'; items: string[]; start: number } | null = null;
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    const m = /^\u0000(\d+)\u0000$/.exec(line.trim());
    if (m) {
      flush();
      list = null;
      out.push({ t: 'math', tex: math[Number(m[1])] ?? '' });
      continue;
    }
    const li = /^\s*(?:([-*•])|(\d+)[.)])\s+(.*)$/.exec(line);
    if (li) {
      flush();
      const kind = li[1] ? 'ul' : 'ol';
      if (!list || list.t !== kind) {
        list = kind === 'ul' ? { t: 'ul', items: [] } : { t: 'ol', items: [], start: Number(li[2]) || 1 };
        out.push(list);
      }
      list.items.push(li[3] ?? '');
      continue;
    }
    list = null;
    const h = /^#{1,4}\s+(.*)$/.exec(line);
    if (h) {
      flush();
      out.push({ t: 'h', text: h[1] ?? '' });
    } else if (line.trim() === '') flush();
    else para.push(line);
  }
  flush();
  return out;
}

export const Rich = memo(function Rich({ text, className }: { text: string; className?: string }) {
  const blocks = parse(text);
  return (
    <div className={`rich${className ? ` ${className}` : ''}`}>
      {blocks.map((b, i) => {
        const k = String(i);
        if (b.t === 'math') return <div key={k} className="tex-wrap"><Tex tex={b.tex} display /></div>;
        if (b.t === 'h') return <p key={k} className="rich-h">{inline(b.text, k)}</p>;
        if (b.t === 'ul') return <ul key={k}>{b.items.map((it, j) => <li key={j}>{inline(it, `${k}.${j}`)}</li>)}</ul>;
        if (b.t === 'ol') return <ol key={k} start={b.start}>{b.items.map((it, j) => <li key={j}>{inline(it, `${k}.${j}`)}</li>)}</ol>;
        return (
          <p key={k}>
            {b.text.split('\n').map((ln, j, arr) => (
              <span key={j}>
                {inline(ln, `${k}.${j}`)}
                {j < arr.length - 1 ? <br /> : null}
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
});
