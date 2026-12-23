import { expect, test } from "bun:test";
import {
  calendarIndex,
  codeConflicts,
  codeDates,
  codesOnDay,
  propertyDay,
} from "../apps/host/src/lib/code-dates";

const day = propertyDay("Europe/Rome");
const doors = [
  { id: "room", name: "Suite" },
  { id: "gate", name: "Entrance", common: true },
];
const guest = {
  label: "Rossi",
  propertyId: "house",
  grants: doors.map(({ id }) => ({
    doorId: id,
    singleUse: false,
    start: "2026-03-28T23:00:00Z",
    end: "2026-03-29T09:00:00Z",
  })),
};

test("calendar dates follow local midnight, breakfast and creation dates, excluding staff", () => {
  const overnight = {
    ...guest,
    grants: [{ ...guest.grants[0], end: "2026-03-29T22:00:00Z" }],
  };
  const marked = calendarIndex([
    ...codeDates(overnight, day),
    ...codeDates(
      {
        ...guest,
        grants: [],
        breakfast: { start: "2026-04-04", end: "2026-04-05", total: 1 },
      },
      day,
    ),
    ...codeDates(
      { ...guest, grants: [], created: "2026-04-01T22:00:00Z" },
      day,
    ),
  ]);
  expect(codeDates({ ...guest, staff: true }, day)).toEqual([]);
  expect(codesOnDay("2026-03-29", "Europe/Rome")(overnight)).toBe(true);
  expect(codesOnDay("2026-03-30", "Europe/Rome")(overnight)).toBe(false);
  expect(marked("2026-03-28")).toBe(false);
  expect(marked("2026-03-29")).toBe(true);
  expect(marked("2026-03-30")).toBe(false);
  expect(marked("2026-04-02")).toBe(true);
  expect(marked("2026-04-05")).toBe(true);
  expect(marked("2026-04-06")).toBe(false);
});

test("same-day checkout and arrival warn for room, name or both, ignoring common doors", () => {
  const arrival = {
    ...guest,
    grants: guest.grants.map((grant) => ({
      ...grant,
      start: "2026-03-29T15:00:00Z",
      end: "2026-03-30T09:00:00Z",
    })),
  };
  const conflicts = codeConflicts(
    arrival,
    [
      guest,
      { ...guest, label: "Smith" },
      { ...guest, label: " rossi ", grants: [guest.grants[1]] },
      { ...guest, label: "Jones", grants: [guest.grants[1]] },
      { ...guest, staff: true },
      { ...guest, revoked: true },
      { ...guest, propertyId: "elsewhere" },
      {
        ...guest,
        grants: [
          {
            ...guest.grants[0],
            start: "2026-03-28T10:00:00Z",
            end: "2026-03-28T23:00:00Z",
          },
        ],
      },
    ],
    doors,
    "Europe/Rome",
  );
  expect(conflicts.map((c) => c.date)).toEqual(Array(3).fill("2026-03-29"));
  expect(conflicts).toMatchObject([
    { label: "Rossi", sameName: true, sharedDoors: ["Suite"] },
    { label: "Smith", sameName: false, sharedDoors: ["Suite"] },
    { label: " rossi ", sameName: true, sharedDoors: [] },
  ]);
});
