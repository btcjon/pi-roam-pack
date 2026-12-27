// Puts Owner's projects in the Brain: My World → Work, AI & Systems and Personal → their areas → projects. Run it once in Code Mode (paste
// it whole as the script), after the plugin is live. Goes from the top down, since a parent has to exist. Running it
// again changes nothing else: what isn't named here (mode, next step, thoughts, links) stays as it is.
const board = "01a2a4a8-1288-70f7-a077-6498ee468661";
const W = tools;
const upsert = (card) => W.ruddir__work__board__upsert_project({ board, ...card });

for (const [slug, name, nodeType, parent, zone] of [
	["my-world", "My World", "realm", "", "work"],
	["realm-work", "Work", "realm", "my-world", "work"],
	["realm-ai-systems", "AI & Systems", "realm", "my-world", "work"],
	["realm-personal", "Personal", "realm", "my-world", "personal"],
	["area-career", "Career", "area", "realm-work", "work"],
	["area-clients", "Clients", "area", "realm-work", "work"],
	["area-businesses", "Businesses", "area", "realm-work", "work"],
	["area-creative", "Creative", "area", "realm-work", "work"],
	["area-family", "Family", "area", "realm-personal", "personal"],
	["area-faith", "Faith", "area", "realm-personal", "faith"],
	["area-health", "Health", "area", "realm-personal", "personal"],
	["area-finance", "Finance", "area", "realm-personal", "personal"],
]) await upsert({ slug, name, nodeType, parent, zone });

const under = {
	"area-career": ["edgepilot", "job-scout"],
	"area-clients": ["private-client"],
	"area-businesses": ["young-official", "nc-land", "tiny-home-raleigh"],
	"area-creative": ["iphone-apps", "slopcore"],
	"realm-ai-systems": ["pi-roam", "ruddir-website", "ruddir-2"],
	"realm-personal": ["hunt26"],
};
const list = async (lens) => (await W.ruddir__work__board__list_projects({ board, lens })).projects;
const names = new Map((await list("all")).map(({ slug, name }) => [slug, name]));
for (const [parent, slugs] of Object.entries(under))
	for (const slug of slugs)
		if (names.has(slug)) await upsert({ slug, name: names.get(slug), parent, ...(slug === "private-client" ? { zone: "client:private" } : {}) });

const work = (await list("work")).map(({ slug }) => slug);
const leaked = ["realm-personal", "area-family", "area-faith", "area-health", "area-finance", "hunt26", "private-client"].filter((slug) => work.includes(slug));
return { nodes: (await list("all")).map(({ slug, parent, zone }) => `${parent ?? "-"} > ${slug} (${zone ?? "inherited"})`), workOnly: work, leaked };
