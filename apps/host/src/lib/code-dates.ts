import { parseDate } from "@internationalized/date";
import type { AccessCodeDraft } from "../../../../shared/schema";

export type CalendarCode = AccessCodeDraft & {
  created?: string;
  revoked?: boolean;
  creatorName?: string | null;
};
type Range = { start: string; end: string };

export function propertyDay(timeZone: string) {
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return (iso: string, offset = 0) => format.format(Date.parse(iso) + offset);
}

// Compute two local midnights once, including on 23- and 25-hour days.
export function codesOnDay(date: string, timezone: string) {
  const local = parseDate(date);
  const start = local.toDate(timezone).getTime();
  const end = local.add({ days: 1 }).toDate(timezone).getTime();
  return (code: CalendarCode) => {
    if (code.staff) return false;
    if (
      code.breakfast &&
      code.breakfast.start <= date &&
      date <= code.breakfast.end
    )
      return true;
    if (!code.grants.length && !code.breakfast && code.created) {
      const created = Date.parse(code.created);
      return start <= created && created < end;
    }
    return code.grants.some(
      (g) => Date.parse(g.start) < end && Date.parse(g.end) > start,
    );
  };
}

function grantDates(
  grant: AccessCodeDraft["grants"][number],
  day: ReturnType<typeof propertyDay>,
) {
  return { start: day(grant.start), end: day(grant.end, -1) };
}

export function codeDates(
  code: CalendarCode,
  day: ReturnType<typeof propertyDay>,
) {
  if (code.staff) return [];
  const ranges: Range[] = code.grants.map((grant) => grantDates(grant, day));
  if (code.breakfast) ranges.push(code.breakfast);
  if (!ranges.length && code.created) {
    const created = day(code.created);
    ranges.push({ start: created, end: created });
  }
  return ranges;
}

// Keep long stays as intervals, even when they cover many calendar years.
export function calendarIndex(ranges: Range[]) {
  ranges.sort((a, b) => a.start.localeCompare(b.start));
  const merged: Range[] = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (!last || range.start > last.end) merged.push({ ...range });
    else if (range.end > last.end) last.end = range.end;
  }
  return (date: string) => {
    let low = 0,
      high = merged.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (merged[mid].end < date) low = mid + 1;
      else high = mid;
    }
    return low < merged.length && merged[low].start <= date;
  };
}

export function codeConflicts(
  draft: AccessCodeDraft,
  codes: CalendarCode[],
  doors: { id: string; name: string; common?: boolean }[],
  timezone: string,
  now = new Date(),
) {
  if (draft.staff) return [];
  const day = propertyDay(timezone);
  const dates = codeDates({ ...draft, created: now.toISOString() }, day);
  const rooms = new Map(
    doors.filter((d) => !d.common).map((d) => [d.id, d.name]),
  );
  const grants = draft.grants.filter(
    (g) => g.active !== false && rooms.has(g.doorId),
  );
  const name = draft.label.trim().toLowerCase();
  const conflicts = [];
  for (const code of codes) {
    if (code.staff || code.revoked || code.propertyId !== draft.propertyId)
      continue;
    let date = "";
    function recordOverlap(a: Range, b: Range) {
      if (a.start > b.end || b.start > a.end) return false;
      const first = a.start > b.start ? a.start : b.start;
      if (!date || first < date) date = first;
      return true;
    }
    let sameName = false;
    if (name === code.label.trim().toLowerCase()) {
      for (const range of codeDates(code, day))
        for (const candidate of dates)
          if (recordOverlap(candidate, range)) sameName = true;
    }
    const sharedDoors = grants
      .filter((grant) =>
        code.grants.some(
          (other) =>
            other.active !== false &&
            other.doorId === grant.doorId &&
            recordOverlap(grantDates(grant, day), grantDates(other, day)),
        ),
      )
      .map((grant) => rooms.get(grant.doorId)!);
    if (date)
      conflicts.push({ label: code.label, creatorName: code.creatorName, date, sameName, sharedDoors });
  }
  return conflicts.sort((a, b) => a.date.localeCompare(b.date));
}
