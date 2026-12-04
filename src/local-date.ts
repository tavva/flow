// ABOUTME: Formats dates as YYYY-MM-DD in the user's own time zone.
// ABOUTME: Used for completion dates and frontmatter dates so they match the user's calendar.

/** Formats a date as YYYY-MM-DD using the local calendar date, not the UTC one. */
export function formatLocalDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}
