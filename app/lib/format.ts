export function formatNumber(value: number) {
  return value.toLocaleString("en-US");
}

export function formatUtc(timestamp: string) {
  return `${timestamp.slice(0, 10)} ${timestamp.slice(11, 16)}`;
}

export function formatDay(timestamp: string | null) {
  return timestamp ? timestamp.slice(0, 10) : "—";
}

export function formatMs(value: number | null | undefined) {
  return value == null ? "—" : `${Math.round(value)} ms`;
}

export function formatMinutes(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}
