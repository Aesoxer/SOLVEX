/**
 * Server-sent events read from a stream of text, as the standard describes them. Used twice: by the server, for the answer
 * of an AI provider, and by the app, for the answer of our own server.
 */
export interface SseMessage {
  /** "message" when the stream does not name one */
  event: string;
  data: string;
}

export function createSseParser(onMessage: (m: SseMessage) => void): { push(chunk: string): void; end(): void } {
  let buffer = '';
  let event = '';
  let data: string[] = [];

  const dispatch = (): void => {
    if (data.length) onMessage({ event: event || 'message', data: data.join('\n') });
    event = '';
    data = [];
  };

  const line = (l: string): void => {
    if (l === '') return dispatch();
    if (l.startsWith(':')) return; // a comment: keeps a quiet connection open
    const colon = l.indexOf(':');
    const field = colon < 0 ? l : l.slice(0, colon);
    let value = colon < 0 ? '' : l.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'data') data.push(value);
    else if (field === 'event') event = value;
  };

  const drain = (final: boolean): void => {
    for (;;) {
      const m = /\r\n|\r|\n/.exec(buffer);
      // a "\r" at the very end may be the first half of "\r\n": wait for the next piece
      if (!m || (m[0] === '\r' && m.index === buffer.length - 1 && !final)) break;
      line(buffer.slice(0, m.index));
      buffer = buffer.slice(m.index + m[0].length);
    }
  };

  return {
    push(chunk) {
      buffer += chunk;
      drain(false);
    },
    /** the stream ended: an unfinished last line still counts, and so does an event that no empty line followed */
    end() {
      drain(true);
      if (buffer) line(buffer);
      buffer = '';
      dispatch();
    },
  };
}
