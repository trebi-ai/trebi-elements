// ECharts (zrender) parses only hex, rgb, rgba, hsl, hsla and named colors.
// toRgb turns an oklch() token into rgb() so that a chart can use it.

const OKLCH = /^oklch\(\s*([^\s/)]+)\s+([^\s/)]+)\s+([^\s/)]+)\s*(?:\/\s*([^\s)]+)\s*)?\)$/i;

function num(s: string, percentOf: number): number {
	if (s === "none") return 0;
	if (s.endsWith("%")) return (Number.parseFloat(s) / 100) * percentOf;
	return Number.parseFloat(s);
}

function linearRgb(l: number, c: number, hDeg: number): Rgb {
	const h = (hDeg * Math.PI) / 180;
	const a = c * Math.cos(h);
	const b = c * Math.sin(h);
	const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
	return [
		4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
		-1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
		-0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
	];
}

// Token values have 3 or 4 digits, so a color on the edge can miss by a little.
const EPS = 1e-3;

type Rgb = [number, number, number];

function inGamut(rgb: Rgb): boolean {
	return rgb.every((v) => v >= -EPS && v <= 1 + EPS);
}

function encodeGamma(v: number): number {
	const x = Math.min(1, Math.max(0, v));
	return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
}

function clip([r, g, b]: Rgb): Rgb {
	const c = (v: number) => Math.min(1, Math.max(0, v));
	return [c(r), c(g), c(b)];
}

function toOklab([r, g, b]: Rgb): Rgb {
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
	return [
		0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
		0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
	];
}

function deltaEOK(a: Rgb, b: Rgb): number {
	const [l1, a1, b1] = toOklab(a);
	const [l2, a2, b2] = toOklab(b);
	return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

const JND = 0.02;
const EPSILON = 0.0001;

// The gamut mapping of CSS Color 4: reduce the chroma until the clipped color
// is closer than the just noticeable difference.
function mapToGamut(l: number, c: number, h: number): Rgb {
	const first = linearRgb(l, c, h);
	if (inGamut(first)) return clip(first);
	if (l >= 1) return [1, 1, 1];
	if (l <= 0) return [0, 0, 0];
	let clipped = clip(first);
	if (deltaEOK(clipped, first) < JND) return clipped;
	let min = 0;
	let max = c;
	let minInGamut = true;
	while (max - min > EPSILON) {
		const chroma = (min + max) / 2;
		const current = linearRgb(l, chroma, h);
		if (minInGamut && inGamut(current)) {
			min = chroma;
			continue;
		}
		clipped = clip(current);
		const e = deltaEOK(clipped, current);
		if (e < JND) {
			if (JND - e < EPSILON) return clipped;
			minInGamut = false;
			min = chroma;
		} else {
			max = chroma;
		}
	}
	return clipped;
}

/** Converts oklch() to rgb() or rgba(). Any other value comes back unchanged. */
export function toRgb(css: string): string {
	const m = OKLCH.exec(css.trim());
	if (!m) return css;
	const l = Math.min(1, Math.max(0, num(m[1] as string, 1)));
	const c = Math.max(0, num(m[2] as string, 0.4));
	const h = num(m[3] as string, 360);
	const alpha = m[4] === undefined ? 1 : Math.min(1, Math.max(0, num(m[4], 1)));

	const lin = mapToGamut(l, c, h);
	const [r, g, b] = lin.map((v) => Math.round(encodeGamma(v) * 255)) as [number, number, number];
	if (alpha >= 1) return `rgb(${r}, ${g}, ${b})`;
	return `rgba(${r}, ${g}, ${b}, ${Number(alpha.toFixed(3))})`;
}
