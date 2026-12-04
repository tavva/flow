// ABOUTME: Tests formatting dates as YYYY-MM-DD in the user's own time zone.
// ABOUTME: Relies on jest.config.cjs running tests in Europe/London, which is ahead of UTC in summer.

import { formatLocalDate } from "../src/local-date";

describe("formatLocalDate", () => {
  it("formats a date as YYYY-MM-DD with zero-padded month and day", () => {
    expect(formatLocalDate(new Date(2026, 0, 5, 12, 0))).toBe("2026-01-05");
  });

  it("uses the local date just after midnight, when the UTC date is still the day before", () => {
    // 00:30 British Summer Time on 2 June is 23:30 on 1 June in UTC
    expect(formatLocalDate(new Date("2026-06-01T23:30:00Z"))).toBe("2026-06-02");
  });
});
