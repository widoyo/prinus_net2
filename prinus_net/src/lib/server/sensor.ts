export function formatTimestamp(
  value: Date | string | null,
  tz: string
): string | null {
  if (!value) return null;

  const date = new Date(value);

  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).format(date).replace(' ', 'T');
}

export function formatSensor(
  row: Record<string, any>,
  tz: string
) {
  return {
    ...row,
    sampling: formatTimestamp(row.sampling, tz),
    received: formatTimestamp(row.received, tz),
    up_since: formatTimestamp(row.up_since, tz)
  };
}