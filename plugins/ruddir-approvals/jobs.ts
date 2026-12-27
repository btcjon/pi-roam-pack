// Job applications: which pages have an application form, which words send one and which only go on, and what the card
// says of it. Owner wants to say yes to every single application, so what can't be told counts as sending. Pure.

import type { ShellSend } from "./shell.ts";

/** An address in parts; undefined for what is none. */
export function partsOf(address: string): URL | undefined {
	try {
		return new URL(address);
	} catch {
		return undefined;
	}
}
/** The host of `address` in small letters; `""` without one. */
export const hostOf = (address: string): string => partsOf(address)?.hostname.replace(/\.$/, "").toLowerCase() ?? "";

/** Hosts that hold nothing but job pages. */
const BOARDS =
	/(?:^|\.)(?:greenhouse\.io|grnh\.se|ashbyhq\.com|lever\.co|workable\.com|myworkday(?:jobs|site)\.com|smartrecruiters\.com|recruitee\.com|breezy\.hr|bamboohr\.com|icims\.com|jobvite\.com|teamtailor\.com|personio\.(?:com|de)|taleo\.net|successfactors\.(?:com|eu)|ultipro\.com|paylocity\.com|applytojob\.com|pinpointhq\.com|comeet\.com?|homerun\.co|avature\.net|eightfold\.ai|phenompeople\.com|fountain\.com|dover\.com|softgarden\.io|jobs\.gem\.com|ats\.rippling\.com|jobs\.polymer\.co|recruiting\.adp\.com|indeed\.com|glassdoor\.com|ziprecruiter\.com|dice\.com|monster\.com|wellfound\.com|workatastartup\.com|welcometothejungle\.com|stepstone\.(?:com|de)|xing\.com|seek\.com\.au|join\.com)$/;
/** On these the button that opens the form says "Apply", and the one that sends it "Submit". */
const OPENS_WITH_APPLY = /(?:^|\.)(?:greenhouse\.io|ashbyhq\.com|lever\.co|workable\.com)$/;
const CAREERS_HOST = /^(?:careers?|jobs?|karriere|recruiting|talent|apply|join)\./;
const CAREERS_PATH = /\/(?:careers?|jobs?|job-?(?:openings?|board|offers?)|vacanc(?:y|ies)|positions?|open(?:ings?|-positions|-roles)|roles?|apply|application|applicants?|karriere|stellen\w*|candidateexperience|recruit\w*|work-with-us|join-us)(?:[/.?#-]|$)/i;
const CAREERS_QUERY = /[?&](?:gh_jid|gh_src|ashby_jid|lever-\w+|job_?id|jid|requisition_?id)=/i;

/** `board`: nothing but job pages there. `careers`: a company's own page about its jobs. */
export function jobPage(address: string): "board" | "careers" | undefined {
	const host = hostOf(address);
	if (BOARDS.test(host)) return "board";
	const { pathname = "", search = "" } = partsOf(address) ?? {};
	return host !== "" && (CAREERS_HOST.test(host) || CAREERS_PATH.test(pathname) || CAREERS_QUERY.test(search)) ? "careers" : undefined;
}

/** A button of this name sends an application, on whatever page. */
export const SENDS_APPLICATION =
	/\b(?:submit|send|finish|complete|absenden|abschicken|envoyer|enviar)\b.*\b(?:application|bewerbung|candidature|solicitud|candidatura)\b|\b(?:application|bewerbung|candidature|solicitud|candidatura)\b.*\b(?:submit|send|absenden|abschicken|envoyer|enviar)\b|\b(?:easy|quick|1-click|one-click) apply\b|\bapply (?:now|for|to|with)\b|^apply$|\bjetzt bewerben\b/i;

/** Words of a button that may be the last one. */
const FINAL =
	/(?<![\p{L}\d])(?:submit\p{L}*|send\p{L}*|appl(?:y|ying|ies)|applications?|finish|finali[sz]e|complete|confirm|done|absenden|abschicken|senden|einreichen|bewerb\p{L}*|postuler|envoyer|soumettre|enviar|solicitar|solicitud|candidat(?:ar|er|ura|ure)\p{L}*|invia\p{L}*|verzend\p{L}*|verstuur|solliciteer|skicka|ansök\p{L}*|wyślij|aplikuj)(?![\p{L}\d])/iu;
export const isFinal = (name: string): boolean => FINAL.test(name);

/** What a form's buttons add, show or open. */
const THING =
	"(?:files?|documents?|attachments?|resumes?|resum[eé]|résumé|cv|cover letter|resume/cv|photo|picture|links?|website|date|month|year|country|location|language|skills?|education|school|employment|experience|work experience|job|position|references?|options?|menu|flyout|calendar|date picker|selections?|dropdown|filters?|details|description|job description|privacy policy|jobs|all jobs|openings|open positions|another|more|less|all|manually)";
/** The whole names of buttons that go on, go back, choose, add a file or shut something, and never send a form. */
const GOES_ON = new RegExp(
	`^(?:${[
		"next(?: (?:step|page|section|question))?|continue|(?:save|save (?:and|&)) (?:continue|next)|save(?: as)? draft|review",
		"(?:start|continue|begin|review|edit|back to)(?: (?:my|your|an?|the|this))? application",
		"back|go back|previous(?: (?:step|page))?|prev|step \\d+|yes|no|n/a|close|cancel|dismiss|got it|more|less|reset|menu|sign in|log in",
		`(?:upload|attach|choose|select|browse|replace|add|drop|remove|delete|edit|clear|show|view|see|read|load|toggle|open|expand|collapse|search)(?: (?:an?|the|my|your|new|another|from|for)){0,2}(?: ${THING}(?: (?:or|and) (?:cv|cover letter))?)?`,
		"(?:accept|allow|reject|decline)(?: all)? (?:cookies|optional cookies)|learn more|filters?",
		"locate me|use my (?:current )?location|autofill(?: (?:with|from) (?:resume|cv|linkedin|mygreenhouse|greenhouse|file))?|apply manually|enter manually|paste|dropbox|google drive",
		"weiter|zurück|suivant|retour|siguiente|atrás|avanti|volgende|nästa|dalej",
	].join("|")})$`,
);
/** Of those, the ones that lead to the next step, if there is one. */
const NEXT_STEP = /^(?:next(?: (?:step|page|section))?|continue|(?:save|save (?:and|&)) (?:continue|next)|weiter|suivant|siguiente|avanti|volgende|nästa|dalej)$/;
/** A page's heading above everything that was filled in. */
const LAST_HEADING =
	/^(?:step )?[\d.):\s-]*(?:please )?(?:review(?: (?:and|&) \w+| (?:my|your|the)\b.*)?|(?:application )?summary(?: of\b.*)?|check (?:my|your)\b.*|(?:final|last) step\b.*|almost (?:done|there|finished)\b.*|zusammenfassung|überprüf\p{L}*|prüfen)[\s!.:]*$/iu;

/** Whether a page listing says that no step comes after this one: a summary's heading, or "Step 4 of 4". */
export function isLastStep(listing: string): boolean {
	if ([...listing.matchAll(/\bheading "([^"\n]*)"/g)].some(([, name = ""]) => LAST_HEADING.test(name))) return true;
	const steps = (pattern: RegExp) => new Set([...listing.matchAll(pattern)].map(([, at, of]) => `${Number(at)}/${Number(of)}`));
	// A list of all steps names the last one too: then the current one counts.
	const current = steps(/\bcurrent(?:ly on)? (?:step|page|section):? (\d+) ?(?:of|\/) ?(\d+)\b/gi);
	const all = current.size > 0 ? current : steps(/\b(?:step|page|section|part|schritt|étape|paso):? (\d+) ?(?:of|\/|von|sur|de) ?(\d+)\b/gi);
	const [only] = all;
	return all.size === 1 && only!.split("/")[0] === only!.split("/")[1];
}
/** The name of the button that opens the form, on the boards where another one sends it. */
const OPENS_FORM = /^apply(?: now)?(?: (?:for|to) (?:this|the) (?:job|position|role|opening))?$/;

const plainName = (name: string) => name.toLowerCase().replace(/[\s_-]+/g, " ").replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, "");

/** The pages of the form itself: there "Apply" opens nothing any more. */
const ON_FORM = /\/(?:apply|application)\/?$/i;

/** Whether a button with this whole name only goes on, on a page at one of `addresses`; `isFormOpen`: the form is seen. */
export function goesOn(name: string, addresses: readonly string[], { isFormOpen = false, isLast = false }: { readonly isFormOpen?: boolean; readonly isLast?: boolean } = {}): boolean {
	const plain = plainName(name);
	if (OPENS_FORM.test(plain)) return !isFormOpen && addresses.length > 0 && addresses.every((address) => OPENS_WITH_APPLY.test(hostOf(address)) && !ON_FORM.test(partsOf(address)?.pathname ?? ""));
	return GOES_ON.test(plain) && !(isLast && NEXT_STEP.test(plain));
}

const RESUME = /\b(?:resum[eé]|résumé|cv|curriculum vitae|lebenslauf|cover letter|anschreiben)\b/i;
/** What else such a form asks for. */
const ASKS_FOR = [/\b(?:first|last|full|given|family) name\b/i, /\be-?mail\b/i, /\bphone\b/i, /\blinked ?in\b/i, /\b(?:portfolio|website|github)\b/i, /\bsalary\b/i, /\b(?:visa|sponsorship|authori[sz]ed to work|work permit|relocat\w+)\b/i, /\b(?:gender|veteran|disability|ethnicity)\b/i, /\b(?:notice period|start date|hear about)\b/i];
const BOARD_NAMES = /grnhse|greenhouse|ashby|(?:jobs\.|hire\.)?lever\.co|workable\.com|smartrecruiters|myworkdayjobs|submit (?:my |your |the )?application/i;

/** Whether these texts, of a page's controls or of the code that fills it in, belong to an application form. */
export function isApplication(texts: Iterable<string>): boolean {
	const all = [...texts].map((text) => text.slice(0, 200).replace(/[_-]+/g, " ")).join("\n");
	if (BOARD_NAMES.test(all) || (/\bcover letter\b/i.test(all) && /\b(?:resum[eé]|résumé|cv)\b/i.test(all))) return true;
	const more = ASKS_FOR.filter((asked) => asked.test(all)).length;
	return more >= 4 || (RESUME.test(all) && more >= 1);
}

type Job = { readonly company?: string; readonly role?: string };

const NOT_READ = "Pi couldn't read it. Look at the page before you approve";
const spoken = (slug: string) => {
	try {
		slug = decodeURIComponent(slug);
	} catch {}
	return slug.replace(/_(?:[A-Z]{1,4}-?)?\d[\w-]*$/, "").replace(/^\d+-/, "").replace(/[-_+]+/g, " ").trim();
};
/** A number or an id is no name. */
const named = (slug: string | undefined): string | undefined => {
	const name = spoken(slug ?? "");
	return /\p{L}{2}/u.test(name) && !/^[\da-f]{8} |^[\dA-F]{8,}$/.test(name) ? name : undefined;
};

/** Company and role as the address says them. */
function jobIn(address: string): Job {
	const parts = partsOf(address);
	if (parts === undefined) return {};
	const host = hostOf(address);
	const steps = parts.pathname.split("/").filter(Boolean);
	const [first = "", second, third] = steps;
	const role = (slug: string | undefined): Job => {
		const name = named(slug);
		return name ? { role: name } : {};
	};
	const at = (company: string | undefined, rest: Job = {}): Job => ({ ...(company ? { company } : {}), ...rest });
	if (/(?:^|\.)greenhouse\.io$/.test(host)) return at(parts.searchParams.get("for") ?? (first === "embed" ? undefined : first));
	if (/(?:^|\.)(?:ashbyhq\.com|lever\.co)$/.test(host)) return at(named(first) ?? first);
	if (/^apply\.workable\.com$/.test(host)) return at(first);
	if (/(?:^|\.)smartrecruiters\.com$/.test(host)) return at(first, role(second));
	if (/(?:^|\.)myworkday(?:jobs|site)\.com$/.test(host)) {
		const job = steps.indexOf("job");
		return at(host.split(".")[0], job < 0 ? {} : role(steps.slice(job + 1).filter((step) => step !== "apply").at(-1)));
	}
	// `acme.recruitee.com/o/senior-engineer`
	if (BOARDS.test(host) && host.split(".").length > 2 && !/^(?:www|jobs?|apply|careers?)\./.test(host)) return at(host.split(".")[0], role(third ?? second));
	if (/^(?:localhost|127\.|\[|0\.0\.0\.0)/.test(host)) return at(`this machine (${parts.host})`);
	const last = steps.filter((step) => !/^(?:apply|application|careers?|jobs?|new)$/i.test(step)).at(-1);
	return at(host.replace(/^(?:www|careers?|jobs?|apply|join|talent)\./, ""), CAREERS_PATH.test(parts.pathname) && /[a-z]-[a-z]/i.test(last ?? "") ? role(last) : {});
}

/** Company and role as the page's title says them: "Job Application for Engineer at Acme", "Engineer @ Acme". */
function jobTitled(title: string): Job {
	const [, role, company] = /^(?:job )?application for (.+) at (.+)$/i.exec(title) ?? /^(.+?) @ (.+)$/.exec(title) ?? [];
	if (role && company) return { role: role.trim(), company: company.trim() };
	return title.trim() === "" || /^(?:careers|jobs|apply|home)$/i.test(title.trim()) ? {} : { role: title.trim() };
}

/** The address without what says who Owner is: of its query only the job's own number. */
function shownAddress(address: string): string {
	const parts = partsOf(address);
	if (parts === undefined || parts.host === "") return address.slice(0, 300);
	const kept = [...parts.searchParams].filter(([key, value]) => /^(?:gh_jid|ashby_jid|for|job_?id|jid)$/i.test(key) || (key === "token" && /^\d+$/.test(value)));
	return `${parts.origin}${parts.pathname}${kept.length > 0 ? `?${kept.map(([key, value]) => `${key}=${value}`).join("&")}` : ""}`.slice(0, 300);
}

/** What the card says of an application sent from the page at `address`; `""` when nobody knows the page. */
export function applicationSend(address: string, page: { readonly title?: string | undefined; readonly heading?: string | undefined }, code: string, unsure?: string): ShellSend {
	const inAddress = jobIn(address);
	const titled = page.title === undefined ? {} : jobTitled(page.title.slice(0, 200));
	const heading = page.heading !== undefined && !isFinal(page.heading) ? page.heading.slice(0, 200) : undefined;
	const company = titled.company ?? inAddress.company;
	const role = (titled.company ? titled.role : undefined) ?? heading ?? titled.role ?? inAddress.role;
	const lines = [`Company: ${company ?? NOT_READ}`, `Role: ${role ?? NOT_READ}`, `Page: ${address === "" ? "Pi doesn't know which page is open" : shownAddress(address)}`];
	return {
		service: "Job application",
		action: role === undefined ? "Submit the application; Pi couldn't read the role" : `Submit the application for “${role}”`,
		category: "send",
		facts: { to: company === undefined ? [] : [company], text: `${lines.join("\n")}\n\n${code}` },
		...(unsure === undefined ? {} : { unsure }),
	};
}
