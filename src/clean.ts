import { loadDesk, saveDaily } from "./store.ts";
import { buildApi } from "./build-api.ts";
import { loadTopic } from "./topic.ts";
import { isSchoolSports, offTopic } from "./relevance.ts";

// Takes off-topic stories out of a subject that already has them: the same checks collecting
// now makes (school sports listings, and the AI's on-topic check), over the last 30 days of
// stories, and out of the briefs that picked them. `deployer clean --pack subjects/<id>`

const desk = await loadDesk();
const topic = await loadTopic();
const since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
const recent = desk.updates.filter((u) => String(u.d) >= since);
const bad = new Set(recent.filter((u) => isSchoolSports(u.title, u.src?.t, topic.domain)).map((u) => u.id));
for (const id of await offTopic(recent.filter((u) => !bad.has(u.id)), { domain: topic.domain, audience: topic.audience, themes: topic.sectors.map((x) => x.name) }, 60_000)) bad.add(id);
for (const u of desk.updates) if (bad.has(u.id)) console.log(`Off-topic, removed: ${u.title}`);
if (process.argv.includes("--dry")) { console.log(`Dry run: would remove ${bad.size}.`); process.exit(0); }
desk.updates = desk.updates.filter((u) => !bad.has(u.id));
const touched = desk.briefs.filter((b) => (b.stories ?? []).some((s) => bad.has(s.ref ?? "")));
for (const b of touched) b.stories = b.stories.filter((s) => !bad.has(s.ref ?? ""));
await saveDaily(desk, null);
for (const b of touched) await saveDaily(desk, b);
await buildApi(desk);
console.log(`Removed ${bad.size} off-topic stories (${touched.length} brief${touched.length === 1 ? "" : "s"} updated).`);
