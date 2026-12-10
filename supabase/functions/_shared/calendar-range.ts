const DAY = 86_400_000;
const maxDays = 14;
const dateFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit" });
const timeFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Rome", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const offsetFormat = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Rome", timeZoneName: "longOffset" });

export const romeDate = (instant: Date) => dateFormat.format(instant);
export const addDays = (date: string, days: number) => new Date(Date.parse(date + "T00:00:00Z") + days * DAY).toISOString().slice(0, 10);
const validDay = (day: unknown): day is string => {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const instant = new Date(day + "T00:00:00Z");
  return Number.isFinite(+instant) && instant.toISOString().slice(0, 10) === day;
};

export const romeLocal = (dateTime: string) => {
  const approx = new Date(dateTime + "Z");
  const offset = (at: Date) => offsetFormat.formatToParts(at).find(p => p.type === "timeZoneName")!.value.replace("GMT", "") || "+00:00";
  const first = new Date(dateTime + offset(approx));
  return new Date(dateTime + offset(first));
};
const midnight = (day: string) => romeLocal(day + "T00:00:00");

export async function readCalendarRange(req: Request, now = new Date()) {
  const today = romeDate(now);
  // Invocation accepts an empty body or {} for legacy current-day consumers.
  let body: Record<string, unknown> = {};
  if (req.body) {
    const reader = req.body.getReader();
    const decoder = new TextDecoder();
    let size = 0, raw = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 1024) { await reader.cancel(); return null; }
        raw += decoder.decode(value, { stream: true });
      }
      raw += decoder.decode();
      if (raw.trim()) {
        const decoded = JSON.parse(raw);
        if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) return null;
        body = decoded;
      }
    } catch { return null; }
    finally { reader.releaseLock(); }
  }
  const explicit = Object.hasOwn(body, "startDate") || Object.hasOwn(body, "endDate");
  const startDate = explicit ? body.startDate : today;
  const endDate = explicit ? body.endDate : addDays(today, 1);
  if (!validDay(startDate) || !validDay(endDate) ||
      startDate < today || endDate <= startDate || endDate > addDays(today, maxDays)) return null;
  return { startDate, endDate, start: midnight(startDate), end: midnight(endDate) };
}
export type CalendarRange = NonNullable<Awaited<ReturnType<typeof readCalendarRange>>>;
export const rangeMetadata = (range: CalendarRange) => ({
  date: range.startDate,
  range: { startDate: range.startDate, endDate: range.endDate },
});

type Fields = {
  title: string; scope: string; source: string;
  uid?: string; url?: string; busyState?: string;
};
type When = { start: string; end: string; allDay: true } | { start: Date; end: Date; allDay: false };

export function eventDays(range: CalendarRange, fields: Fields, when: When) {
  const rows = [];
  if (when.allDay) {
    if (!validDay(when.start) || !validDay(when.end) || when.end <= when.start) throw Error("Invalid all-day event");
    for (let day = range.startDate; day < range.endDate; day = addDays(day, 1)) {
      if (day >= when.start && day < when.end) rows.push({
        ...fields, dueDate: day, allDay: true, time: "", endTime: "", period: "Senza orario",
        start: midnight(day).toISOString(), end: midnight(addDays(day, 1)).toISOString(),
      });
    }
  } else {
    if (!Number.isFinite(+when.start) || !Number.isFinite(+when.end) || when.end < when.start) throw Error("Invalid timed event");
    for (let day = range.startDate; day < range.endDate; day = addDays(day, 1)) {
      const first = +midnight(day), after = +midnight(addDays(day, 1));
      if (+when.start >= after || (+when.end <= first && +when.start !== first)) continue;
      const start = new Date(Math.max(+when.start, first));
      const end = new Date(Math.min(+when.end, after));
      const time = timeFormat.format(start);
      rows.push({
        ...fields, dueDate: day, allDay: false, time, endTime: +end === after ? "24:00" : timeFormat.format(end),
        period: time < "13:00" ? "Mattina" : "Pomeriggio", start: start.toISOString(), end: end.toISOString(),
      });
    }
  }
  return rows;
}
