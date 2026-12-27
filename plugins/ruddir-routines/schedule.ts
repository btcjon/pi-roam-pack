export type ScheduleSpec = {
	readonly enabled: boolean;
	readonly intervalMinutes: number;
	readonly dailyTime?: string; // "HH:MM" in local server time
	readonly lastRunAt?: string;
	readonly createdAt: string;
};

export function parseDailyTime(value: string | undefined): { hour: number; minute: number } | null {
	if (!value) return null;
	const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
	if (!m) return null;
	return { hour: Number(m[1]), minute: Number(m[2]) };
}

/** The routine with a new name, daily time or prompt. Never turns it on or off. */
export function changedRoutine<T extends { readonly enabled: boolean }>(
	routine: T,
	changes: { readonly name?: string; readonly dailyTime?: string; readonly prompt?: string },
	updatedAt: string,
): T {
	if (changes.dailyTime !== undefined && !parseDailyTime(changes.dailyTime)) {
		throw new Error("Daily time must be HH:MM (24-hour, e.g. 08:00).");
	}
	return {
		...routine,
		...(changes.name === undefined ? {} : { name: changes.name.trim() }),
		...(changes.dailyTime === undefined ? {} : { dailyTime: changes.dailyTime.trim() }),
		...(changes.prompt === undefined ? {} : { prompt: changes.prompt.trim() }),
		updatedAt,
	};
}

export function isRoutineDue(spec: ScheduleSpec, nowMs: number): boolean {
	if (!spec.enabled) return false;
	const daily = parseDailyTime(spec.dailyTime);
	if (daily) {
		const now = new Date(nowMs);
		const scheduledToday = new Date(now);
		scheduledToday.setHours(daily.hour, daily.minute, 0, 0);
		if (nowMs < scheduledToday.getTime()) return false;
		if (!spec.lastRunAt) return true;
		const lastMs = Date.parse(spec.lastRunAt);
		if (Number.isNaN(lastMs)) return true;
		return lastMs < scheduledToday.getTime();
	}
	const refMs = spec.lastRunAt ? Date.parse(spec.lastRunAt) : Date.parse(spec.createdAt);
	if (Number.isNaN(refMs)) return false;
	return nowMs - refMs >= spec.intervalMinutes * 60_000;
}

export function formatScheduleLabel(intervalMinutes: number, dailyTime?: string): string {
	if (parseDailyTime(dailyTime)) return `Daily ${dailyTime}`;
	if (intervalMinutes < 60) return `Every ${intervalMinutes}m`;
	if (intervalMinutes === 60) return "Hourly";
	if (intervalMinutes % 1440 === 0) return intervalMinutes === 1440 ? "Daily" : `Every ${intervalMinutes / 1440}d`;
	if (intervalMinutes % 60 === 0) return `Every ${intervalMinutes / 60}h`;
	return `Every ${intervalMinutes}m`;
}
