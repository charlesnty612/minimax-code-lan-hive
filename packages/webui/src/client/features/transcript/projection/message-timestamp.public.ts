// How a message's timestamp reads in the transcript.
//
// The timestamp formatting lives here so the action row renders the value
// without carrying the derivation itself.

/** Timestamp format for the action row: `9月22日, 22:37`. */
export function formatWebuiMessageTimestamp(value?: number): string | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  const pad = (input: number) => String(input).padStart(2, "0");
  return `${date.getMonth() + 1}月${date.getDate()}日, ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
