// Numbers, days and durations as the dashboard writes them.

const money = new Intl.NumberFormat("en-US", {
	style: "currency",
	currency: "USD",
});
const whole = new Intl.NumberFormat("en-US", {
	style: "currency",
	currency: "USD",
	maximumFractionDigits: 0,
});
const compact = new Intl.NumberFormat("en-US", {
	notation: "compact",
	maximumFractionDigits: 1,
});
const count = new Intl.NumberFormat("en-US");
const day = new Intl.DateTimeFormat("en-US", {
	month: "short",
	day: "numeric",
	timeZone: "UTC",
});

export const dollars = (value: number) => money.format(value).replace("-", "−");
export const wholeDollars = (value: number) =>
	whole.format(value).replace("-", "−");
export const signedDollars = (value: number) =>
	value > 0 ? `+${dollars(value)}` : dollars(value);
export const tokens = (value: number) => compact.format(value);
export const counted = (value: number) => count.format(value);
/** A ledger day ("2026-12-24") as "Dec 24". */
export const dayName = (key: string) => day.format(Date.parse(key));

/** An axis step's dollars: "$1.4K", "$350", "$2.50". */
export const axisDollars = (value: number) =>
	value >= 1000
		? `$${compact.format(value)}`
		: Number.isInteger(value)
			? `$${value}`
			: `$${value.toFixed(2)}`;

/** "3d 4h", "2h 10m", "5m", "<1m". */
export function duration(seconds: number): string {
	const minutes = Math.floor(seconds / 60);
	if (minutes < 1) return "<1m";
	const days = Math.floor(minutes / 1440);
	const hours = Math.floor(minutes / 60) % 24;
	if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
	if (hours > 0)
		return minutes % 60 > 0 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
	return `${minutes}m`;
}
