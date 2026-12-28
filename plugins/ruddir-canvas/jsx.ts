// An artboard's HTML as a React component that compiles: camelCased attributes, style objects, closed void elements,
// escaped text. Works on the browser's own DOM (DOMParser), typed down to what it reads so node --test can feed it.

export interface JsxNode {
	readonly nodeType: number;
	readonly nodeName: string;
	readonly nodeValue: string | null;
	readonly childNodes: ArrayLike<JsxNode>;
	readonly attributes?: ArrayLike<{ readonly name: string; readonly value: string }>;
}

const VOID = new Set("area base br col embed hr img input link meta source track wbr".split(" "));
/** Elements whose white space is text. */
const VERBATIM = new Set(["pre", "textarea"]);
/** Attributes React spells its own way, beyond what camelCasing a dash does. */
const RENAMED: Readonly<Record<string, string>> = Object.fromEntries(
	(
		"class:className for:htmlFor tabindex:tabIndex readonly:readOnly maxlength:maxLength minlength:minLength " +
		"colspan:colSpan rowspan:rowSpan srcset:srcSet crossorigin:crossOrigin autocomplete:autoComplete " +
		"autofocus:autoFocus autoplay:autoPlay playsinline:playsInline contenteditable:contentEditable " +
		"spellcheck:spellCheck enctype:encType novalidate:noValidate datetime:dateTime usemap:useMap " +
		"frameborder:frameBorder allowfullscreen:allowFullScreen referrerpolicy:referrerPolicy inputmode:inputMode " +
		"accept-charset:acceptCharset http-equiv:httpEquiv charset:charSet hreflang:hrefLang srcdoc:srcDoc " +
		"fetchpriority:fetchPriority xlink:href:xlinkHref xml:space:xmlSpace value:defaultValue checked:defaultChecked"
	)
		.split(" ")
		.map((pair) => {
			const at = pair.lastIndexOf(":");
			return [pair.slice(0, at), pair.slice(at + 1)];
		}),
);
const BOOLEAN = new Set(
	"allowfullscreen async autofocus autoplay checked controls default defer disabled formnovalidate hidden inert loop multiple muted nomodule novalidate open playsinline readonly required reversed selected".split(
		" ",
	),
);

const camel = (name: string) => name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());

/** An inline style as an object literal; `;` and `:` inside quotes or brackets (a data URL) don't split it. */
export function styleObject(css: string): string {
	const declarations = css.match(/(?:[^;"'(]|"[^"]*"|'[^']*'|\([^)]*\))+/g) ?? [];
	const pairs = declarations.flatMap((declaration) => {
		const at = declaration.indexOf(":");
		const name = declaration.slice(0, at).trim();
		const value = declaration.slice(at + 1).trim();
		if (at < 1 || name === "" || value === "") return [];
		const key = name.startsWith("--") ? JSON.stringify(name) : camel(name.toLowerCase().replace(/^-ms-/, "ms-"));
		return [`${key}: ${JSON.stringify(value)}`];
	});
	return `{ ${pairs.join(", ")} }`;
}

function attribute(tag: string, name: string, value: string): string | undefined {
	const lower = name.toLowerCase();
	// A handler as text doesn't run in React.
	if (/^on[a-z]/.test(lower)) return undefined;
	if (lower === "style") return `style={${styleObject(value)}}`;
	const form = tag === "input" || tag === "textarea" || tag === "select";
	const keeps = lower.startsWith("data-") || lower.startsWith("aria-") || ((lower === "value" || lower === "checked") && !form);
	const jsx = keeps ? name : (RENAMED[lower] ?? camel(name));
	// A name JSX can't hold (Alpine's `@click`, Vue's `:class`).
	if (!/^[A-Za-z_][\w-]*$/.test(jsx)) return undefined;
	if (BOOLEAN.has(lower)) return jsx;
	return /["\\\n&{}]/.test(value) ? `${jsx}={${JSON.stringify(value)}}` : `${jsx}="${value}"`;
}

const escapeText = (text: string) => text.replace(/[{}<>]|&(?=#?\w+;)/g, (c) => `{"${c}"}`);

const template = (text: string) => `{\`${text.replace(/[\\`]|\$\{/g, "\\$&")}\`}`;

function write(node: JsxNode, indent: string): string[] {
	if (node.nodeType === 8) {
		const text = (node.nodeValue ?? "").trim().replaceAll("*/", "* /");
		return text === "" ? [] : [`${indent}{/* ${text} */}`];
	}
	if (node.nodeType === 3) {
		const text = (node.nodeValue ?? "").replace(/[ \t\r\n]+/g, " ");
		if (text.trim() === "") return [];
		// JSX drops white space at a line's ends: what separates words is kept by name.
		const lead = text.startsWith(" ") ? '{" "}' : "";
		const tail = text.endsWith(" ") ? '{" "}' : "";
		return [`${indent}${lead}${escapeText(text.trim())}${tail}`];
	}
	if (node.nodeType !== 1) return [];
	const tag = /[A-Z]/.test(node.nodeName) && node.nodeName === node.nodeName.toUpperCase() ? node.nodeName.toLowerCase() : node.nodeName;
	if (tag === "script" || tag === "noscript") return [];
	const attributes = Array.from(node.attributes ?? []).flatMap(({ name, value }) => attribute(tag, name, value) ?? []);
	const open = `${indent}<${[tag, ...attributes].join(" ")}`;
	const children = Array.from(node.childNodes);
	if (VOID.has(tag) || children.length === 0) return [`${open} />`];
	if (tag === "style") return [`${open}>${template(children.map((child) => child.nodeValue ?? "").join(""))}</${tag}>`];
	if (VERBATIM.has(tag) && children.every((child) => child.nodeType === 3)) {
		return [`${open}>{${JSON.stringify(children.map((child) => child.nodeValue ?? "").join(""))}}</${tag}>`];
	}
	const inner = children.flatMap((child) => write(child, `${indent}  `));
	if (inner.length === 0) return [`${open} />`];
	if (inner.length === 1 && children.length === 1 && children[0].nodeType === 3) return [`${open}>${inner[0].trim()}</${tag}>`];
	return [`${open}>`, ...inner, `${indent}</${tag}>`];
}

/** A component's name from an artboard's title. */
export function componentName(title: string): string {
	const name = title
		.normalize("NFKD")
		.replace(/[^A-Za-z0-9\s_-]/g, "")
		.split(/[\s_-]+/)
		.map((word) => word.charAt(0).toUpperCase() + word.slice(1))
		.join("");
	return /^[A-Z]/.test(name) ? name : `Artboard${name}`;
}

/** The tokens `source` uses, with those their own values use. */
export function usedTokens(source: string, tokens: Readonly<Record<string, string>>): Record<string, string> {
	const used = new Set<string>();
	const read = (text: string) => {
		for (const [, name] of text.matchAll(/var\(\s*(--[\w-]+)/g)) {
			if (used.has(name) || tokens[name] === undefined) continue;
			used.add(name);
			read(tokens[name]);
		}
	};
	read(source);
	return Object.fromEntries(Object.entries(tokens).filter(([name]) => used.has(name)));
}

export function toJsx(title: string, css: string, nodes: readonly JsxNode[]): string {
	const body = nodes.flatMap((node) => write(node, "      "));
	return `export function ${componentName(title)}() {
  return (
    <>
      <style>${template(`\n${css}\n`)}</style>
${body.join("\n")}${body.length > 0 ? "\n" : ""}    </>
  );
}
`;
}
