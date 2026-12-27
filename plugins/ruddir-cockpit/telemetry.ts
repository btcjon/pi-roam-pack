import { statfsSync } from "node:fs";
import os from "node:os";

export interface HostTelemetry {
	hostname: string;
	platform: string;
	uptimeSec: number;
	uptimeLabel: string;
	load1: number;
	freeMemGb: number;
	totalMemGb: number;
	memUsedPct: number;
	diskFreeGb: number;
	diskTotalGb: number;
	diskUsedPct: number;
	capturedAt: string;
}

export function formatUptime(seconds: number): string {
	const total = Math.max(0, Math.floor(seconds));
	const days = Math.floor(total / 86400);
	const hours = Math.floor((total % 86400) / 3600);
	const mins = Math.floor((total % 3600) / 60);
	if (days > 0) return `${days}d ${hours}h`;
	if (hours > 0) return `${hours}h ${mins}m`;
	return `${mins}m`;
}

function round1(n: number): number {
	return Math.round(n * 10) / 10;
}

export function readHostStats(): HostTelemetry {
	const totalMem = os.totalmem();
	const freeMem = os.freemem();
	const totalMemGb = round1(totalMem / 1024 ** 3);
	const freeMemGb = round1(freeMem / 1024 ** 3);
	const memUsedPct = totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 100) : 0;
	const uptimeSec = Math.floor(os.uptime());
	const load1 = Math.round((os.loadavg()[0] ?? 0) * 100) / 100;

	let diskFreeGb = 0;
	let diskTotalGb = 0;
	let diskUsedPct = 0;
	try {
		const st = statfsSync(os.homedir());
		const totalBytes = st.blocks * st.bsize;
		const freeBytes = st.bavail * st.bsize;
		diskTotalGb = round1(totalBytes / 1024 ** 3);
		diskFreeGb = round1(freeBytes / 1024 ** 3);
		diskUsedPct = totalBytes > 0 ? Math.round(((totalBytes - freeBytes) / totalBytes) * 100) : 0;
	} catch {
		// statfs may be unavailable on some platforms
	}

	return {
		hostname: os.hostname(),
		platform: `${os.platform()}/${os.arch()}`,
		uptimeSec,
		uptimeLabel: formatUptime(uptimeSec),
		load1,
		freeMemGb,
		totalMemGb,
		memUsedPct,
		diskFreeGb,
		diskTotalGb,
		diskUsedPct,
		capturedAt: new Date().toISOString(),
	};
}
