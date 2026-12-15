export function formatIsoWithTz(
	unixSeconds: number | string | null | undefined,
	tz: string
): string | null {
	if (unixSeconds === null || unixSeconds === undefined || unixSeconds === '') return null;
	const num = Number(unixSeconds);
	if (Number.isNaN(num)) return null;

	const date = new Date(num * 1000);
	const formatter = new Intl.DateTimeFormat('sv-SE', {
		timeZone: tz,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		second: '2-digit',
		timeZoneName: 'longOffset'
	});

	const parts = formatter.formatToParts(date);
	const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';

	let offset = get('timeZoneName').replace('GMT', '');
	if (!offset) offset = '+00:00';

	return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}${offset}`;
}