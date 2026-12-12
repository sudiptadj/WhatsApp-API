export interface ParsedUserAgent {
  browser: string;
  os: string;
  deviceType: string;
}

export function parseUserAgent(uaRaw: string | undefined | null): ParsedUserAgent {
  const ua = uaRaw ?? '';

  let browser = 'Unknown Browser';
  if (/Edg\/(\d+)/i.test(ua)) {
    browser = `Edge ${RegExp.$1}`;
  } else if (/OPR\/(\d+)/i.test(ua) || /Opera\/(\d+)/i.test(ua)) {
    browser = `Opera ${RegExp.$1}`;
  } else if (/Chrome\/(\d+)/i.test(ua) && !/Chromium/i.test(ua)) {
    browser = `Chrome ${RegExp.$1}`;
  } else if (/Firefox\/(\d+)/i.test(ua)) {
    browser = `Firefox ${RegExp.$1}`;
  } else if (/Version\/(\d+).*Safari/i.test(ua)) {
    browser = `Safari ${RegExp.$1}`;
  } else if (/Safari/i.test(ua)) {
    browser = 'Safari';
  }

  let os = 'Unknown OS';
  if (/Windows NT 10\.0/i.test(ua)) {
    os = 'Windows 10/11';
  } else if (/Windows NT/i.test(ua)) {
    os = 'Windows';
  } else if (/Mac OS X (\d+[_\.]\d+)/i.test(ua)) {
    os = `macOS ${RegExp.$1.replace('_', '.')}`;
  } else if (/Android (\d+)/i.test(ua)) {
    os = `Android ${RegExp.$1}`;
  } else if (/iPhone OS (\d+_\d+)/i.test(ua) || /iPad.*OS (\d+_\d+)/i.test(ua)) {
    os = `iOS ${RegExp.$1.replace('_', '.')}`;
  } else if (/Linux/i.test(ua)) {
    os = 'Linux';
  }

  let deviceType = 'Desktop';
  if (/iPad|Tablet/i.test(ua)) {
    deviceType = 'Tablet';
  } else if (/Mobile|Android|iPhone/i.test(ua)) {
    deviceType = 'Mobile';
  }

  return { browser, os, deviceType };
}
