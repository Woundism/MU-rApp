// Weekrapport van de MU. Wordt altijd bewaard voor de tool; alleen met POST=true ook in Discord geplaatst.
import fs from "node:fs";
const MU = "695c10139cddbde0503e0d36", SITE = "https://woundism.github.io/MU-rApp/";
const POST = process.env.POST === "true", HOOK = process.env.DISCORD_WEBHOOK || "";
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(calls) {
  const out = [];
  for (let i = 0; i < calls.length; i += 10) {
    const part = calls.slice(i, i + 10), input = Object.fromEntries(part.map((c, j) => [j, c[1]]));
    const url = "https://api2.warera.io/trpc/" + part.map(c => c[0]).join(",") + "?batch=1&input=" + encodeURIComponent(JSON.stringify(input));
    for (let t = 0; ; t++) {
      const r = await fetch(url);
      if ((r.status === 429 || r.status >= 500) && t < 4) { await sleep((+r.headers.get("retry-after") || 15) * 1000); continue; }
      const body = await r.json();
      if (!Array.isArray(body)) throw new Error("Onverwacht antwoord van de API: " + r.status);
      out.push(...body.map((x, j) => {
        if (x.result) return x.result.data ?? null;
        const code = x.error?.data?.code;
        if (code === "NOT_FOUND" && part[j][0] === "battleRanking.getRanking") return { items: [] }; // niemand vocht aan deze kant
        console.log("[fout]", part[j][0], code, String(x.error?.message).slice(0, 150));
        return null;
      }));
      break;
    }
    await sleep(1000);
  }
  return out;
}
const read = f => fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : {};
const short = n => new Intl.NumberFormat("nl-NL", { notation: "compact", maximumFractionDigits: 1 }).format(n);
const md = s => String(s).replace(/([\\*_~`|>\[\]()#@<])/g, "\\$1");
const dayStr = d => new Date(d).toISOString().slice(0, 10);

// De week loopt van maandag 00:00 UTC, net als de weekschade in WarEra.
const now = new Date(), monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (now.getUTCDay() + 6) % 7));
const week = dayStr(monday), weeks = read("weeks.json"), hist = read("history.json");
const SCHEDULED = process.env.GITHUB_EVENT_NAME === "schedule";

const [mu] = await get([["mu.getById", { muId: MU }]]);
if (!mu) throw new Error("MU niet gevonden");
const users = (await get(mu.members.map(id => ["user.getUserById", { userId: id }]))).filter(Boolean);
if (users.length < mu.members.length) console.log(`Let op: ${mu.members.length - users.length} leden ontbreken.`);
const name = Object.fromEntries(users.map(u => [u._id, u.username]));
const dmg = u => u.rankings?.weeklyUserDamages?.value ?? 0;
const top = [...users].sort((a, b) => dmg(b) - dmg(a)), active = users.filter(u => dmg(u) > 0);

// Afgelopen gevechten van deze week waarin de MU schade deed.
const ended = []; let cursor, complete = false;
for (let p = 0; p < 30; p++) {
  const [d] = await get([["battle.getBattles", { isActive: false, limit: 50, ...(cursor && { cursor }) }]]);
  if (!d) break;
  ended.push(...d.items.filter(b => new Date(b.endedAt) >= monday));
  cursor = d.nextCursor;
  if (!cursor || new Date(d.items.at(-1).createdAt) < monday - 4 * 864e5) { complete = true; break; }
}
const listed = complete;
const sides = ended.flatMap(b => ["attacker", "defender"].map(side => ({ b, side })));
const ranking = (x, type, cur) => ["battleRanking.getRanking", { battleId: x.b._id, dataType: "damage", type, side: x.side, limit: 100, ...(cur && { cursor: cur }) }];
async function collect(list, type, pick) {
  let open = list.map(x => ({ x, cur: undefined }));
  for (let p = 0; open.length && p < 40; p++) {
    const res = await get(open.map(o => ranking(o.x, type, o.cur)));
    open = open.flatMap((o, i) => { const d = res[i]; if (!d) { complete = false; return []; } return pick(o.x, d.items) || !d.nextCursor ? [] : [{ x: o.x, cur: d.nextCursor }]; });
  }
  if (open.length) { complete = false; console.log("[controle] ranglijst niet volledig:", type, open.length); }
}
await collect(sides, "mu", (x, items) => { const hit = items.find(i => i.mu === MU); if (hit) x.dmg = hit.value; return !!hit; });
const fought = ended.map(b => sides.filter(s => s.b === b && s.dmg > 0).sort((a, c) => c.dmg - a.dmg)[0]).filter(Boolean);
const won = fought.filter(f => f.b.wonBy === f.side).length;
const battlesOk = complete;
const count = {}; let best = null; const members = new Set(mu.members);
await collect(fought, "user", (x, items) => { for (const i of items) if (members.has(i.user) && i.value > 0) { count[i.user] = (count[i.user] || 0) + 1; if (!best || i.value > best.value) best = { user: i.user, value: i.value, b: x.b }; } });
let place = "";
if (best?.b.defender.region) place = (await get([["region.getById", { regionId: best.b.defender.region }]]))[0]?.name || "";

console.log("[controle] lijst gevechten volledig:", listed);

// Vergelijken met vorige week en historie.
const prev = weeks[dayStr(monday - 7 * 864e5)], total = mu.rankings?.muWeeklyDamages?.value ?? 0, rank = mu.rankings?.muWeeklyDamages?.rank;
const days = Object.keys(hist).filter(d => d >= week).sort(), perDay = [];
for (const d of days) { const n = hist[dayStr(+new Date(d) + 864e5)]; if (n) perDay.push([d, Object.keys(n).reduce((s, id) => s + (hist[d][id] != null ? Math.max(0, n[id] - hist[d][id]) : 0), 0)]); }
const bestDay = perDay.length > 1 && perDay.sort((a, b) => b[1] - a[1])[0];
const climb = prev && users.map(u => [u, dmg(u) - (prev.members[u._id] ?? Infinity)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1])[0];
const first = hist[days[0]], fresh = first ? users.filter(u => first[u._id] == null) : [];
const miles = users.map(u => [u, Math.floor((u.stats?.damagesCount ?? 0) / 1e8)]).filter(([u, m]) => m > 0 && m > Math.floor((u.stats.damagesCount - dmg(u)) / 1e8));

const fields = [], add = (n, v) => v && fields.push({ name: n, value: v.slice(0, 1020) });
let sum = `Samen deden we **${short(total)}** schade${rank ? ` en staan we **#${rank}** van alle MU's` : ""}.`;
if (prev?.total) { const p = Math.round(100 * (total / prev.total - 1)); sum += ` Dat is ${p === 0 ? "evenveel als" : Math.abs(p) + "% " + (p > 0 ? "meer dan" : "minder dan")} vorige week.`; }
add("🏆 Top 5 schade", top.filter(u => dmg(u) > 0).slice(0, 5).map((u, i) => `${["🥇", "🥈", "🥉", "4.", "5."][i]} **${md(u.username)}** ${short(dmg(u))}`).join("\n"));
add("⚔️ Gevechten", battlesOk && fought.length ? `${fought.length} afgelopen gevechten, ${won} gewonnen en ${fought.length - won} verloren.` : "");
add("👥 Opkomst", `${active.length} van de ${users.length} leden deden schade.`);
const facts = [];
if (best && complete) facts.push(`Grootste klapper: **${md(name[best.user] || "onbekend")}** deed ${short(best.value)} schade in één gevecht${place ? ` (${md(place)})` : ""}.`);
const busy = Math.max(0, ...Object.values(count)), who = Object.keys(count).filter(id => count[id] === busy);
if (complete && busy > 1 && who.length <= 3) facts.push(`In de meeste gevechten te vinden: **${who.map(id => md(name[id] || "onbekend")).join("**, **")}** (${busy}).`);
if (total && top[0] && dmg(top[0])) { const s = users.reduce((a, u) => a + dmg(u), 0); facts.push(`De top 3 was goed voor ${Math.round(100 * top.slice(0, 3).reduce((a, u) => a + dmg(u), 0) / s)}% van alle ledenschade.`); }
if (bestDay) facts.push(`Beste dag: ${new Date(bestDay[0]).toLocaleDateString("nl-NL", { weekday: "long", timeZone: "UTC" })} met ${short(bestDay[1])} schade.`);
if (climb) facts.push(`Grootste stijger: **${md(climb[0].username)}**, ${short(climb[1])} meer dan vorige week.`);
for (const [u, m] of miles.slice(0, 5)) facts.push(`Mijlpaal: **${md(u.username)}** ging door de ${new Intl.NumberFormat("nl-NL").format(m * 100)} miljoen totale schade.`);
add("📌 Feitjes", facts.map(f => "• " + f).join("\n"));
add("👋 Nieuw deze week", fresh.map(u => md(u.username)).join(", "));

// Verloop van de wealth: de eerste meting van elke dag deze week, plus de stand van nu.
const wlog = read("wealth.json"), today = dayStr(now), wnow = u => u.stats?.wealth?.total;
if (!wlog[today]) { wlog[today] = Object.fromEntries(users.filter(u => wnow(u) != null).map(u => [u._id, Math.round(wnow(u))])); fs.writeFileSync("wealth.json", JSON.stringify(wlog)); }
const wdays = Object.keys(wlog).filter(d => d >= week && d <= today).sort();
const wealth = { days: wdays, members: users.filter(u => wnow(u) != null).map(u => {
  const v = [...wdays.map(d => wlog[d][u._id] ?? null), Math.round(wnow(u))], from = v.findIndex(x => x != null);
  return { name: u.username, v, diff: wdays[from] < today ? v.at(-1) - v[from] : null };
}).sort((a, b) => (b.diff ?? -Infinity) - (a.diff ?? -Infinity) || b.v.at(-1) - a.v.at(-1)) };
const nf = n => new Intl.NumberFormat("nl-NL").format(n), sign = n => (n > 0 ? "+" : n < 0 ? "−" : "") + nf(Math.abs(n));
const wfields = [];   // Discord: hooguit 1024 tekens per veld
if (wealth.members.some(m => m.diff != null)) {
  let block = "";
  const push = () => { if (block) wfields.push({ name: wfields.length ? "💰 Wealth (vervolg)" : "💰 Wealth deze week", value: block.trimEnd() }); block = ""; };
  for (const m of wealth.members) { const l = `${md(m.name)}: ${nf(m.v.at(-1))}${m.diff == null ? "" : ` (**${sign(m.diff)}**)`}\n`; if (block.length + l.length > 1000) push(); block += l; }
  push();
}

const f = d => new Date(d).toLocaleDateString("nl-NL", { day: "numeric", month: "long", timeZone: "UTC" });
const embed = { title: `Weekrapport ${mu.name}`, url: SITE, description: `${f(monday)} t/m ${f(+monday + 6 * 864e5)}\n\n${sum}`, color: 0xff9b3d, fields: [...fields, ...wfields], footer: { text: "Stand op het moment van plaatsen. Bron: WarEra" }, timestamp: now.toISOString() };
const text = [`# ${embed.title}`, embed.description, ...embed.fields.map(x => `**${x.name}**\n${x.value}`)].join("\n\n");
console.log(text + `\n\n[controle] gevechten bekeken: ${ended.length}, MU-gevechten: ${fought.length}, compleet: ${complete}`);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text.replace(/\n/g, "  \n") + "\n");

// Bewaren voor het tabblad Rapport en voor de vergelijking met volgende week.
const reports = read("reports.json");
reports[week] = { period: `${f(monday)} t/m ${f(+monday + 6 * 864e5)}`, at: now.toISOString(), sum, fields, wealth };
for (const k of Object.keys(reports).sort().slice(0, -52)) delete reports[k];
fs.writeFileSync("reports.json", JSON.stringify(reports));
weeks[week] = { ...weeks[week], total, rank, members: Object.fromEntries(users.map(u => [u._id, dmg(u)])) };
const saveWeeks = () => fs.writeFileSync("weeks.json", JSON.stringify(weeks));
saveWeeks();

if (!POST) { console.log("Niets geplaatst in Discord."); process.exit(0); }
if (SCHEDULED && weeks[week].posted) { console.log("Deze week is al geplaatst."); process.exit(0); }
if (!/^https:\/\/(canary\.|ptb\.)?discord(app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(HOOK.trim())) { console.log("::warning::Geen geldige DISCORD_WEBHOOK ingesteld, dus niets geplaatst."); process.exit(0); }
const r = await fetch(HOOK.trim() + "?wait=true", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ embeds: [embed], allowed_mentions: { parse: [] } }) });
if (!r.ok) throw new Error("Discord weigerde het bericht: " + r.status);
if (SCHEDULED) { weeks[week].posted = true; saveWeeks(); }   // een handmatige test telt niet als het rapport van zondag
console.log("Geplaatst in Discord.");
