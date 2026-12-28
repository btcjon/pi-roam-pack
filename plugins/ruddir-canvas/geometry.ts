// Pure canvas maths: camera, snapping, sizes and free spots. No DOM, so it runs under node --test.

export interface Camera {
	readonly x: number;
	readonly y: number;
	readonly zoom: number;
}

export interface Box {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

export interface Insets {
	readonly top: number;
	readonly right: number;
	readonly bottom: number;
	readonly left: number;
}

export const GRID = 16;
export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 4;
export const MIN_SIZE = 120;
export const MAX_WIDTH = 4096;
export const MAX_HEIGHT = 20_000;
/** The gap a duplicate keeps to the right of its original. */
export const DUPLICATE_GAP = 60;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export function clampZoom(zoom: number): number {
	return clamp(zoom, MIN_ZOOM, MAX_ZOOM);
}

/** `camera` zoomed by `factor` with the point (`px`, `py`) of the viewport staying where it is. */
export function zoomAt(camera: Camera, px: number, py: number, factor: number): Camera {
	const zoom = clampZoom(camera.zoom * factor);
	const ratio = zoom / camera.zoom;
	return { zoom, x: px - (px - camera.x) * ratio, y: py - (py - camera.y) * ratio };
}

/** A wheel's zoom factor. A mouse notch (~100) is capped, so it steps instead of leaping; a pinch (1 to 10) is smooth. */
export function wheelFactor(deltaY: number): number {
	return Math.exp(-clamp(deltaY, -24, 24) * 0.01);
}

/** The camera that shows `box` centred in what `insets` leave free of a `width` × `height` viewport. */
export function fitCamera(box: Box, width: number, height: number, insets: Insets, maxZoom = 1): Camera {
	const freeWidth = Math.max(80, width - insets.left - insets.right);
	const freeHeight = Math.max(80, height - insets.top - insets.bottom);
	const zoom = clampZoom(Math.min(freeWidth / Math.max(1, box.width), freeHeight / Math.max(1, box.height), maxZoom));
	return {
		zoom,
		x: insets.left + (freeWidth - box.width * zoom) / 2 - box.x * zoom,
		y: insets.top + (freeHeight - box.height * zoom) / 2 - box.y * zoom,
	};
}

export function boundsOf(boxes: readonly Box[]): Box | undefined {
	if (boxes.length === 0) return undefined;
	const x = Math.min(...boxes.map((b) => b.x));
	const y = Math.min(...boxes.map((b) => b.y));
	const right = Math.max(...boxes.map((b) => b.x + b.width));
	const bottom = Math.max(...boxes.map((b) => b.y + b.height));
	return { x, y, width: right - x, height: bottom - y };
}

export function snap(value: number): number {
	// `+ 0` turns -0 into 0.
	return Math.round(value / GRID) * GRID + 0;
}

/** A dragged size: whole pixels, pulled onto a device's size from `reach` away. */
export function snapSize(value: number, devices: readonly number[], reach: number): number {
	const near = devices.find((size) => Math.abs(size - value) <= reach);
	return near ?? Math.round(value);
}

export function clampSize(width: number, height: number): { width: number; height: number } {
	return { width: Math.round(clamp(width, MIN_SIZE, MAX_WIDTH)), height: Math.round(clamp(height, MIN_SIZE, MAX_HEIGHT)) };
}

const overlaps = (a: Box, b: Box) =>
	a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Where a duplicate of `box` goes: a gap to its right, further right past anything already there. */
export function duplicateSpot(box: Box, others: readonly Box[]): { x: number; y: number } {
	let x = box.x + box.width + DUPLICATE_GAP;
	for (let tries = 0; tries <= others.length; tries += 1) {
		const hit = others.find((other) => overlaps({ ...box, x }, other));
		if (hit === undefined) break;
		x = hit.x + hit.width + DUPLICATE_GAP;
	}
	return { x, y: box.y };
}

/** The dot grid's step on the screen: the snap grid, doubled until the dots stand far enough apart to stay calm. */
export function dotStep(zoom: number): number {
	let step = GRID * zoom;
	while (step < 14) step *= 2;
	return step;
}
