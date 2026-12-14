/** A date and time as lists show it: "Dec 13, 8:00 AM". The year is given only when it is not this year. */
export function when(at: string): string {
  const date = new Date(at);
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
}
