import { shTime, shanghaiToTs } from './time.js';

export const POLL_MS = {
  trading: 3000,
  auction: 3000,
  pre_open: 3000,
  pre: 12000,
  lunch: 20000,
  closed: 60000,
  holiday: 90000,
  weekend: 90000,
};

function nextWeekdayOpen(t) {
  // 从当前北京时间起，寻找下一个工作日 09:30（不含节假日日历，节假日由行情日期识别）
  for (let add = 0; add < 12; add++) {
    const probe = new Date(Date.UTC(t.y, t.m - 1, t.day + add, 12, 0, 0));
    const dow = probe.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const isToday = add === 0;
    if (isToday) continue;
    const ts = shanghaiToTs(probe.getUTCFullYear(), probe.getUTCMonth() + 1, probe.getUTCDate(), 9, 30, 0);
    return ts;
  }
  return null;
}

/**
 * 计算当前交易时段。
 * @param {Date} now
 * @param {string|null} quoteDate 行情时间戳对应的日期（YYYY-MM-DD），用于识别节假日/休市
 */
export function computeSession(now = new Date(), quoteDate = null) {
  const t = shTime(now);
  const today = t.date;
  const isWeekend = t.dow === 0 || t.dow === 6;
  const staleData = Boolean(quoteDate && quoteDate !== today);
  let code = 'closed';
  let label = '已收盘';

  if (isWeekend) {
    code = 'weekend';
    label = '周末休市';
  } else if (staleData && t.hhmm >= 9 * 60 + 30) {
    code = 'holiday';
    label = '休市';
  } else if (t.hhmm < 9 * 60 + 15) {
    code = 'pre';
    label = '盘前';
  } else if (t.hhmm < 9 * 60 + 25) {
    code = 'auction';
    label = '集合竞价';
  } else if (t.hhmm < 9 * 60 + 30) {
    code = 'pre_open';
    label = '等待开盘';
  } else if (t.hhmm < 11 * 60 + 30) {
    code = 'trading';
    label = '交易中';
  } else if (t.hhmm < 13 * 60) {
    code = 'lunch';
    label = '午间休市';
  } else if (t.hhmm < 15 * 60) {
    code = 'trading';
    label = '交易中';
  } else {
    code = 'closed';
    label = '已收盘';
  }

  const isLive = code === 'trading' || code === 'auction' || code === 'pre_open';
  let nextOpenAt = null;
  let nextOpenLabel = null;
  if (code === 'trading') {
    if (t.hhmm < 11 * 60 + 30) {
      nextOpenAt = null;
      nextOpenLabel = '11:30 午间休市';
    }
  } else if (code === 'lunch') {
    nextOpenAt = shanghaiToTs(t.y, t.m, t.day, 13, 0, 0);
    nextOpenLabel = '13:00 恢复交易';
  } else if (code === 'pre' || code === 'auction' || code === 'pre_open') {
    nextOpenAt = shanghaiToTs(t.y, t.m, t.day, 9, 30, 0);
    nextOpenLabel = '09:30 开盘';
  } else if (code === 'closed') {
    nextOpenAt = nextWeekdayOpen(t);
    nextOpenLabel = '下个交易日 09:30';
  } else {
    nextOpenAt = nextWeekdayOpen(t);
    nextOpenLabel = '下个交易日 09:30';
  }

  return {
    code,
    label,
    isLive,
    isTrading: code === 'trading',
    date: today,
    time: t.time,
    weekday: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][t.dow],
    quoteDate: quoteDate || null,
    staleData,
    nextOpenAt,
    nextOpenLabel,
    pollMs: POLL_MS[code] ?? 5000,
    serverNow: now.getTime(),
  };
}

export function sessionPollMs(session) {
  return session?.pollMs ?? 5000;
}
