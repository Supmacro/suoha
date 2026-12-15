// 北京时间工具：A 股统一使用 UTC+8，无夏令时。

export function shTime(now = new Date()) {
  const d = new Date(now.getTime() + 8 * 3600 * 1000);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hh = d.getUTCHours();
  const mm = d.getUTCMinutes();
  const ss = d.getUTCSeconds();
  const dow = d.getUTCDay();
  return {
    y, m, day, hh, mm, ss, dow,
    date: `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    compactDate: `${y}${String(m).padStart(2, '0')}${String(day).padStart(2, '0')}`,
    time: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`,
    hhmm: hh * 60 + mm,
  };
}

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function formatClock(ts) {
  const t = shTime(new Date(ts));
  return t.time;
}

export function formatDate(ts) {
  return shTime(new Date(ts)).date;
}

// 将北京时间转换为 UTC 时间戳
export function shanghaiToTs(y, m, d, hh = 0, mm = 0, ss = 0) {
  return Date.UTC(y, m - 1, d, hh - 8, mm, ss);
}

export function parseQuoteTimestamp(raw) {
  // 腾讯行情时间戳：20261215153114
  if (!raw || raw.length < 8) return null;
  const s = String(raw).replace(/\D/g, '');
  if (s.length < 8) return null;
  const y = s.slice(0, 4);
  const m = s.slice(4, 6);
  const d = s.slice(6, 8);
  const hh = s.slice(8, 10) || '00';
  const mm = s.slice(10, 12) || '00';
  const ss = s.slice(12, 14) || '00';
  return {
    date: `${y}-${m}-${d}`,
    time: `${hh}:${mm}:${ss}`,
    compact: `${y}${m}${d}`,
    ts: shanghaiToTs(Number(y), Number(m), Number(d), Number(hh), Number(mm), Number(ss)),
  };
}
