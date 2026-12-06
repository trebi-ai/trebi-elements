// Runs after the Tailwind v3 browser build. The names are the shadcn/ui names.
// Each color reads a --<name> variable of theme.css and keeps the opacity modifier (bg-primary/90).
const color = (name) =>
	`color-mix(in oklab, var(--${name}) calc(<alpha-value> * 100%), transparent)`;
const names = [
	"background",
	"foreground",
	"card",
	"card-foreground",
	"popover",
	"popover-foreground",
	"primary",
	"primary-foreground",
	"secondary",
	"secondary-foreground",
	"muted",
	"muted-foreground",
	"accent",
	"accent-foreground",
	"destructive",
	"destructive-foreground",
	"border",
	"input",
	"ring",
];

tailwind.config = {
	darkMode: ["selector", '[data-theme="dark"]'],
	theme: {
		extend: {
			colors: Object.fromEntries(names.map((name) => [name, color(name)])),
			borderColor: { DEFAULT: color("border") },
			borderRadius: {
				lg: "var(--radius)",
				md: "calc(var(--radius) - 2px)",
				sm: "calc(var(--radius) - 4px)",
			},
			fontFamily: {
				sans: ["var(--t-font-sans)"],
				mono: ["var(--t-font-mono)"],
			},
			keyframes: {
				"accordion-down": {
					from: { height: "0" },
					to: { height: "var(--radix-accordion-content-height)" },
				},
				"accordion-up": {
					from: { height: "var(--radix-accordion-content-height)" },
					to: { height: "0" },
				},
			},
			animation: {
				"accordion-down": "accordion-down 0.2s ease-out",
				"accordion-up": "accordion-up 0.2s ease-out",
			},
		},
	},
};
