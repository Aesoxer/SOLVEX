/**
 * A short name for the device behind a browser's User-Agent line ("iPhone · Safari"), for the list of signed-in devices.
 * It is a label for people, not a check of anything: the line is whatever the browser chose to send.
 */
export interface DeviceName {
  name: string;
  /** a phone or a tablet, for the icon */
  mobile: boolean;
}

export function deviceName(userAgent: string): DeviceName {
  const ua = userAgent || '';
  const os = /iPhone|iPod/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Windows/.test(ua)
          ? 'Windows'
          : /CrOS/.test(ua)
            ? 'Chromebook'
            : /Macintosh/.test(ua)
              ? 'Mac'
              : /Linux/.test(ua)
                ? 'Linux'
                : null;
  const mobile = os === 'iPhone' || os === 'iPad' || os === 'Android';
  // the order matters: most browsers also call themselves Chrome and Safari
  const browser = /EdgiOS|EdgA\/|Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|OPT\//.test(ua)
      ? 'Opera'
      : /YaBrowser|YaApp/.test(ua)
        ? 'Яндекс Браузер'
        : /SamsungBrowser/.test(ua)
          ? 'Samsung Internet'
          : /FxiOS|Firefox\//.test(ua)
            ? 'Firefox'
            : /CriOS|Chrome\/|Chromium\//.test(ua)
              ? 'Chrome'
              : /Safari\//.test(ua)
                ? 'Safari'
                : // an iPhone page without any browser's name runs inside an app: the one added to the home screen, or a messenger
                  (os === 'iPhone' || os === 'iPad') && /AppleWebKit/.test(ua)
                  ? 'приложение'
                  : null;
  if (!os) return { name: browser ?? 'Неизвестное устройство', mobile };
  return { name: browser ? `${os} · ${browser}` : os, mobile };
}
