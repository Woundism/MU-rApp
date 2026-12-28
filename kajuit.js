"use strict";
/* De Kajuit: het afgeschermde deel voor de leiding. De regels wie wat mag staan in de database (Supabase),
   niet hier. De sleutel hieronder is openbaar bedoeld en geeft zonder goedgekeurde login nergens toegang toe. */
const SB = "https://zsnbuueqefildmggrogh.supabase.co", SBKEY = "sb_publishable_VMBQSfwSRLq8nqvcxIyVAA_53SnrmF3";
const K = {ses: null, status: null, deel: "vergadering", data: null, fout: "", aan: null, open: null};
const thuis = () => location.origin + location.pathname;
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const claims = t => { try { return JSON.parse(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); } catch { return {}; } };

/* ---------- inloggen ---------- */
async function kInloggen() {
  const v = b64u(crypto.getRandomValues(new Uint8Array(48)));
  localStorage.setItem("k_ver", v);
  const ch = b64u(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)));
  location.href = `${SB}/auth/v1/authorize?provider=discord&redirect_to=${encodeURIComponent(thuis())}&code_challenge=${ch}&code_challenge_method=s256`;
}
async function kToken(soort, body) {
  const r = await fetch(`${SB}/auth/v1/token?grant_type=${soort}`, {method: "POST", headers: {apikey: SBKEY, "content-type": "application/json"}, body: JSON.stringify(body)});
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error("Inloggen is niet gelukt. Probeer het opnieuw."); e.code = r.status; throw e; }
  K.ses = {a: d.access_token, r: d.refresh_token, tot: Date.now() + d.expires_in * 1000};
  store.set("k_ses", K.ses);
}
let kVers = null;
async function kGeldig() {
  if (!K.ses) throw new Error("Je bent niet ingelogd.");
  if (K.ses.tot - Date.now() < 60000) {
    const opgeslagen = store.get("k_ses", null);           // misschien heeft een ander tabblad al ververst
    if (opgeslagen && opgeslagen.tot > K.ses.tot && opgeslagen.tot - Date.now() > 60000) K.ses = opgeslagen;
    else {
      kVers ??= kToken("refresh_token", {refresh_token: K.ses.r}).finally(() => kVers = null);
      try { await kVers; } catch (e) { if (e.code >= 400 && e.code < 500) { kWis(); throw new Error("Je sessie is verlopen. Log opnieuw in."); } throw e; }
    }
  }
  return K.ses.a;
}
function kWis() { K.ses = K.status = K.data = null; try { localStorage.removeItem("k_ses"); } catch {} }
async function sb(pad, method = "GET", body) {
  const t = await kGeldig();
  const r = await fetch(`${SB}/rest/v1/${pad}`, {method, headers: {apikey: SBKEY, authorization: "Bearer " + t, "content-type": "application/json", prefer: "return=representation"}, body: body && JSON.stringify(body)});
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error(d?.code === "P0001" ? d.message : r.status === 401 || r.status === 403 ? "Je hebt hiervoor geen toegang." : r.status >= 500 ? "De Kajuit is even niet bereikbaar. Probeer het over een minuut opnieuw." : "Opslaan of ophalen is niet gelukt. Controleer wat je hebt ingevuld.");
  return d;
}
async function kStart() {
  const q = new URLSearchParams(location.search), code = q.get("code"), mis = q.get("error_description");
  if (code || mis) {
    history.replaceState(null, "", thuis()); tab = "kajuit"; render();
    if (mis) K.fout = "Inloggen met Discord is afgebroken of geweigerd.";
    else try { await kToken("pkce", {auth_code: code, code_verifier: localStorage.getItem("k_ver") || ""}); localStorage.removeItem("k_ver"); } catch (e) { K.fout = e.message; }
  } else K.ses = store.get("k_ses", null);
  if (tab === "kajuit") kLaad();
}
async function kLaad() {
  try {
    if (!K.ses) {
      if (K.aan === null) { const s = await (await fetch(`${SB}/auth/v1/settings`, {headers: {apikey: SBKEY}})).json(); K.aan = !!s.external?.discord; }
    } else {
      K.status = await sb("rpc/aanmelden", "POST", {});
      if (["toegang", "beheer"].includes(K.status)) {
        const nu = new Date().toISOString().slice(0, 10);
        const [toegang, verg, punten, acties, afw] = await Promise.all([sb("toegang?order=aangemeld_op"), sb("vergaderingen?order=datum.desc"), sb("punten?order=gemaakt"), sb("acties?order=klaar,voor.asc.nullslast,gemaakt"), sb(`afwezigheid?tot=gte.${nu}&order=van`)]);
        K.data = {toegang, verg, punten, acties, afw};
      } else K.data = null;
    }
    K.fout = "";
  } catch (e) { K.fout = e instanceof TypeError ? "De Kajuit is niet bereikbaar. Controleer je verbinding." : e.message; }
  if (tab === "kajuit") render(true);
}

/* ---------- weergave ---------- */
const kTijd = d => new Date(d).toLocaleString("nl-NL", {weekday: "short", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit"});
const kDag = d => new Date(d + "T12:00").toLocaleDateString("nl-NL", {day: "numeric", month: "long"});
const kNaam = id => K.data?.toegang.find(t => t.user_id === id)?.naam || "onbekend";
const kKnop = (actie, tekst, id = "", extra = "") => `<button type="button" class="btn ${extra}" data-k="${actie}" data-id="${esc(id)}">${tekst}</button>`;
const lokaal = d => new Date(d - d.getTimezoneOffset() * 6e4).toISOString();
function vKajuit() {
  const fout = K.fout ? `<div class="note" role="alert"><p>${esc(K.fout)}</p>${kKnop("laad", "Probeer opnieuw")}</div>` : "";
  const kop = `<div class="bar"><h2>De Kajuit</h2>${K.ses ? kKnop("uit", "Uitloggen") : ""}</div>`;
  if (!K.ses) return kop + fout + `<p>Hier houdt de leiding vergaderingen, acties en afwezigheid bij. Alleen goedgekeurde commandanten kunnen dit lezen.</p>` +
    (K.aan === false ? `<p class="dim">De Discord-login wordt nog ingesteld.</p>` : kKnop("in", "Inloggen met Discord"));
  if (!K.data) return kop + (fout || (K.status === "wacht" ? `<p>Je aanvraag is binnen. Een beheerder moet je nog goedkeuren.</p>${kKnop("laad", "Controleer opnieuw")}` : K.status === "geweigerd" ? `<p>Je hebt geen toegang tot de Kajuit. Vraag het na bij een beheerder.</p>` : `<p class="dim">Kajuit wordt geopend…</p>`));
  const wacht = K.data.toegang.filter(t => t.status === "wacht").length, open = K.data.acties.filter(a => !a.klaar).length;
  const delen = [["vergadering", "Vergadering"], ["acties", `Acties${open ? ` (${open})` : ""}`], ["leden", "Aandacht"], ...(K.status === "beheer" ? [["toegang", `Toegang${wacht ? ` (${wacht})` : ""}`]] : [])];
  return kop + fout + `<div class="delen">${delen.map(([k, t]) => `<button type="button" data-k="deel" data-id="${k}"${K.deel === k ? ' aria-current="true"' : ""}>${t}</button>`).join("")}</div>` +
    ({vergadering: kVergadering, acties: kActies, leden: kLeden, toegang: kToegang}[K.deel] || kVergadering)();
}
const kPunt = p => `<div class="li"><label class="vink"><input type="checkbox" data-kv="punt" data-id="${esc(p.id)}"${p.behandeld ? " checked" : ""}><span><b>${esc(p.titel)}</b>${p.toelichting ? `<span class="small" style="display:block;white-space:pre-wrap">${esc(p.toelichting)}</span>` : ""}<span class="small dim" style="display:block">van ${esc(kNaam(p.door))}</span></span></label>${kKnop("puntweg", "Wis", p.id, "klein")}</div>`;
function kVergadering() {
  const {verg, punten} = K.data, komend = verg.filter(v => !v.afgerond).reverse(), oud = verg.filter(v => v.afgerond), los = punten.filter(p => !p.vergadering_id);
  const morgen = new Date(); morgen.setDate(morgen.getDate() + 7); morgen.setHours(20, 0, 0, 0);
  return `<section class="battle"><h3>Agendapunten</h3><p class="small dim">Vink aan wat besproken is. De rest schuift vanzelf door naar de volgende keer.</p>${los.map(kPunt).join("") || `<p>Nog geen punten voor de volgende vergadering.</p>`}
    <form data-kf="punt" class="formulier"><label>Nieuw punt<input name="titel" required maxlength="200"></label><label>Toelichting (mag leeg)<textarea name="toelichting" rows="2" maxlength="2000"></textarea></label><button class="btn">Voeg punt toe</button></form></section>
    ${komend.map(v => `<section class="battle"><h3>${esc(v.titel)}</h3><p>${esc(kTijd(v.datum))}</p>${kKnop("open", "Open notulen", v.id)}</section>`).join("")}
    <section class="battle"><details${komend.length ? "" : " open"}><summary>Vergadering plannen</summary><form data-kf="verg" class="formulier"><label>Naam<input name="titel" required maxlength="120" value="Vergadering van de Heeren"></label><label>Datum en tijd<input name="datum" type="datetime-local" required value="${lokaal(morgen).slice(0, 16)}"></label><button class="btn">Plan vergadering</button></form></details></section>
    ${oud.length ? `<section class="battle"><h3>Archief</h3>${oud.map(v => `<div class="li" style="align-items:center"><span><b>${esc(v.titel)}</b><span class="small dim" style="display:block">${esc(kTijd(v.datum))}</span></span>${kKnop("open", "Lees", v.id, "klein")}</div>`).join("")}</section>` : ""}
    <p>${kKnop("export", "Download alles als tekst")}</p>`;
}
const kActieForm = () => `<form data-kf="actie" class="formulier"><label>Wat moet er gebeuren?<input name="tekst" required maxlength="300"></label><label>Wie<input name="wie" list="kwie" maxlength="100"></label><datalist id="kwie">${K.data.toegang.filter(t => ["toegang", "beheer"].includes(t.status)).map(t => `<option value="${esc(t.naam)}">`).join("")}</datalist><label>Klaar voor (mag leeg)<input name="voor" type="date"></label><button class="btn">Voeg actie toe</button></form>`;
const kActie = a => { const laat = !a.klaar && a.voor && a.voor < lokaal(new Date()).slice(0, 10); return `<div class="li"><label class="vink"><input type="checkbox" data-kv="actie" data-id="${esc(a.id)}"${a.klaar ? " checked" : ""}><span>${a.klaar ? `<s>${esc(a.tekst)}</s>` : `<b>${esc(a.tekst)}</b>`}<span class="small ${laat ? "bad" : "dim"}" style="display:block">${esc([a.wie || "nog niemand", a.voor ? (laat ? "te laat, was voor " : "voor ") + kDag(a.voor) : ""].filter(Boolean).join(", "))}</span></span></label>${kKnop("actieweg", "Wis", a.id, "klein")}</div>`; };
function kActies() {
  const op = K.data.acties.filter(a => !a.klaar), af = K.data.acties.filter(a => a.klaar);
  return `<section class="battle"><h3>Open acties</h3>${op.map(kActie).join("") || `<p>Alles is gedaan.</p>`}${kActieForm()}</section>${af.length ? `<section class="battle"><details><summary>Afgerond (${af.length})</summary>${af.map(kActie).join("")}</details></section>` : ""}`;
}
function kAandacht() {
  const nu = lokaal(new Date()).slice(0, 10), weg = new Set(K.data.afw.filter(a => a.van <= nu).map(a => a.lid_id));
  const rap = S.reports?.[Object.keys(S.reports || {}).sort().pop()], arm = Object.fromEntries((rap?.wealth?.members || []).filter(m => m.diff != null).map(m => [m.name, m]));
  const dag = (new Date().getUTCDay() + 6) % 7;            // 0 = maandag, net als de weekteller
  return S.users.filter(u => !weg.has(u._id)).map(u => {
    const r = [], h = hoursAgo(u.dates?.lastConnectionAt), oud = hist[day(-14)]?.[u._id], m = arm[u.username];
    if (h > INACTIVE_H) r.push([3, `${ago(u.dates?.lastConnectionAt)} online`]);
    if (oud != null && (u.stats?.damagesCount ?? 0) <= oud) r.push([3, "al twee weken geen schade"]);
    else if (dag >= 2 && !week(u)) r.push([1, "deze week nog geen schade"]);
    if (m) { const v = m.v[m.v.length - 1] - m.diff; if (v > 0 && m.diff / v < -.2) r.push([1, `wealth ${Math.round(100 * m.diff / v)}% deze week`]); }
    return {u, r, z: r.reduce((a, x) => a + x[0], 0)};
  }).filter(x => x.z).sort((a, b) => b.z - a.z);
}
function kLeden() {
  if (!S.users.length || S.demo) return `<p class="dim">De ledengegevens van WarEra zijn nog niet geladen. Tik op Vernieuw.</p>`;
  const l = kAandacht(), naam = Object.fromEntries(S.users.map(u => [u._id, u.username])), nu = lokaal(new Date()).slice(0, 10);
  return `<section class="battle"><h3>Aandachtslijst</h3><p class="small dim">Leden die meer dan ${INACTIVE_H} uur weg zijn, geen schade doen of deze week meer dan 20% wealth verloren. Een seintje om het even te vragen, geen oordeel. Afgemelde leden staan er niet bij.</p>${l.map(({u, r}) => `<div class="li"><b>${esc(u.username)}</b><span class="r">${esc(r.map(x => x[1]).join(", "))}</span></div>`).join("") || `<p>Niemand heeft nu aandacht nodig.</p>`}</section>
  <section class="battle"><h3>Afgemeld</h3>${K.data.afw.map(a => `<div class="li" style="align-items:center"><span><b>${esc(naam[a.lid_id] || "Oud-lid")}</b><span class="small dim" style="display:block">${kDag(a.van)} t/m ${kDag(a.tot)}</span></span>${kKnop("afwweg", "Wis", a.id, "klein")}</div>`).join("") || `<p>Niemand is afgemeld.</p>`}
  <form data-kf="afw" class="formulier"><label>Lid<select name="lid_id" required style="max-width:none">${[...S.users].sort((a, b) => a.username.localeCompare(b.username)).map(u => `<option value="${esc(u._id)}">${esc(u.username)}</option>`).join("")}</select></label><label>Van<input name="van" type="date" required value="${nu}"></label><label>Tot en met<input name="tot" type="date" required value="${nu}"></label><button class="btn">Meld af</button></form></section>`;
}
function kToegang() {
  const ik = claims(K.ses.a).sub, rij = t => `<div class="li" style="align-items:center;flex-wrap:wrap"><span><b>${esc(t.naam)}</b>${t.user_id === ik ? " (jij)" : ""}<span class="small dim" style="display:block">Discord: ${esc(t.gebruikersnaam || "?")}, ID ${esc(t.discord_id)}</span></span><span style="display:flex;gap:8px">${t.status === "wacht" ? kKnop("toe:toegang", "Keur goed", t.user_id, "klein") + kKnop("toe:geweigerd", "Weiger", t.user_id, "klein") : t.status === "geweigerd" ? kKnop("toe:toegang", "Alsnog toelaten", t.user_id, "klein") : t.user_id === ik ? "" : (t.status === "beheer" ? kKnop("toe:toegang", "Geen beheerder meer", t.user_id, "klein") : kKnop("toe:beheer", "Maak beheerder", t.user_id, "klein")) + kKnop("toe:geweigerd", "Trek in", t.user_id, "klein")}</span></div>`;
  const groep = (s, t, leeg) => { const l = K.data.toegang.filter(x => s.includes(x.status)); return l.length || leeg ? `<section class="battle"><h3>${t}</h3>${l.map(rij).join("") || `<p>${leeg}</p>`}</section>` : ""; };
  return groep(["wacht"], "Wachtrij", "Er wacht niemand op goedkeuring.") + `<p class="small dim">Iedereen kan zijn weergavenaam veranderen. Vraag dus eerst in jullie eigen Discord of de aanvraag echt van die persoon is.</p>` + groep(["beheer"], "Beheerders") + groep(["toegang"], "Heeft toegang") + groep(["geweigerd"], "Geen toegang");
}

/* ---------- notulen ---------- */
let kTimer = null, kBezig = null;
function kOpen(id) {
  const v = K.data.verg.find(x => x.id === id), d = $("#verg"); if (!v) return;
  K.open = {...v}; clearTimeout(kTimer);
  const punten = K.data.punten.filter(p => v.afgerond ? p.vergadering_id === id : !p.vergadering_id);
  d.innerHTML = `<div class="sheet"><div class="top"><h2>${esc(v.titel)}</h2>${kKnop("sluit", "Sluit")}</div><p class="dim">${esc(kTijd(v.datum))}</p>
    <h3>Agenda</h3>${punten.map(p => `<div class="li"><span>${v.afgerond ? "" : p.behandeld ? "✓ " : ""}<b>${esc(p.titel)}</b>${p.toelichting ? `<span class="small" style="display:block;white-space:pre-wrap">${esc(p.toelichting)}</span>` : ""}</span>${v.afgerond ? "" : `<label class="vink small"><input type="checkbox" data-kv="punt" data-id="${esc(p.id)}"${p.behandeld ? " checked" : ""}>besproken</label>`}</div>`).join("") || `<p class="dim">Geen agendapunten.</p>`}
    <div class="formulier"><label>Notulen<textarea id="knot" rows="10" maxlength="50000">${esc(v.notulen)}</textarea></label><label>Besluiten<textarea id="kbes" rows="5" maxlength="20000">${esc(v.besluiten)}</textarea></label></div>
    <p id="kstand" class="small dim" role="status">Wijzigingen worden vanzelf bewaard.</p>
    ${v.afgerond ? "" : `<p>${kKnop("rond", "Rond vergadering af", id)}</p>`}
    ${K.status === "beheer" ? `<p>${kKnop("vergweg", "Verwijder vergadering", id)}</p>` : ""}</div>`;
  d.showModal(); d.scrollTop = 0;
}
const kVuil = () => K.open && $("#knot") && ($("#knot").value !== K.open.notulen || $("#kbes").value !== K.open.besluiten);
async function kBewaar(forceer) {
  clearTimeout(kTimer);
  if (kBezig) await kBezig;
  if (!kVuil()) return true;
  const o = K.open, stand = $("#kstand"), body = {notulen: $("#knot").value, besluiten: $("#kbes").value};
  stand.textContent = "Opslaan…"; stand.className = "small dim";
  let ok = false;
  kBezig = (async () => {
    try {
      const r = await sb(`vergaderingen?id=eq.${o.id}${forceer ? "" : `&bijgewerkt=eq.${encodeURIComponent(o.bijgewerkt)}`}`, "PATCH", body);
      if (!r.length) {
        stand.className = "small bad";
        stand.innerHTML = `Iemand anders heeft deze notulen net gewijzigd. Jouw tekst staat hier nog, maar is niet opgeslagen. ${kKnop("forceer", "Bewaar mijn versie")} ${kKnop("ander", "Laad de andere versie", o.id)}`;
        return;
      }
      Object.assign(o, r[0]); const i = K.data.verg.findIndex(x => x.id === o.id); if (i >= 0) K.data.verg[i] = r[0];
      stand.textContent = "Opgeslagen."; ok = true;
    } catch (e) { stand.className = "small bad"; stand.textContent = (e instanceof TypeError ? "Geen verbinding." : e.message) + " Je tekst is nog niet opgeslagen."; }
  })();
  await kBezig; kBezig = null;
  return ok && (!kVuil() || kBewaar());
}
async function kSluit() { if (await kBewaar() || confirm("Je laatste wijzigingen zijn niet opgeslagen. Toch sluiten?")) { K.open = null; $("#verg").close(); kLaad(); } }

/* ---------- bediening ---------- */
async function kDoe(f, knop) {
  if (knop) knop.disabled = true;
  try { await f(); K.fout = ""; await kLaad(); } catch (e) { K.fout = e instanceof TypeError ? "Geen verbinding. Er is niets gewijzigd." : e.message; if (knop) knop.disabled = false; if ($("#verg").open) alert(K.fout); else render(true); }
}
document.addEventListener("click", async e => {
  const b = e.target.closest("[data-k]"); if (!b) return;
  const [a, x] = b.dataset.k.split(":"), id = b.dataset.id, zeker = t => confirm(t);
  if (a === "in") { b.disabled = true; kInloggen(); }
  if (a === "laad") { b.disabled = true; kLaad(); }
  if (a === "deel") { K.deel = id; render(true); }
  if (a === "uit") { kGeldig().then(t => fetch(`${SB}/auth/v1/logout?scope=local`, {method: "POST", headers: {apikey: SBKEY, authorization: "Bearer " + t}})).catch(() => {}).finally(() => { kWis(); K.fout = ""; kLaad(); }); }
  if (a === "open") kOpen(id);
  if (a === "sluit") kSluit();
  if (a === "forceer") kBewaar(true);
  if (a === "ander" && zeker("Jouw niet-opgeslagen tekst gaat dan verloren. Doorgaan?")) { K.open = null; $("#verg").close(); await kLaad(); kOpen(id); }
  if (a === "rond" && await kBewaar() && zeker("Vergadering afronden? Besproken punten gaan naar het archief, de rest schuift door.")) kDoe(async () => { await sb("rpc/rond_af", "POST", {vergadering: id}); K.open = null; $("#verg").close(); }, b);
  if (a === "vergweg" && zeker("Deze vergadering met notulen definitief verwijderen? Dit kan niet ongedaan worden gemaakt.")) kDoe(async () => { await sb(`vergaderingen?id=eq.${id}`, "DELETE"); K.open = null; $("#verg").close(); }, b);
  if (a === "puntweg" && zeker("Dit agendapunt wissen?")) kDoe(() => sb(`punten?id=eq.${id}`, "DELETE"), b);
  if (a === "actieweg" && zeker("Deze actie wissen?")) kDoe(() => sb(`acties?id=eq.${id}`, "DELETE"), b);
  if (a === "afwweg") kDoe(() => sb(`afwezigheid?id=eq.${id}`, "DELETE"), b);
  if (a === "toe" && (x === "toegang" || zeker(x === "beheer" ? "Deze persoon kan dan ook anderen toelaten en vergaderingen verwijderen. Doorgaan?" : "Toegang weigeren of intrekken?"))) kDoe(() => sb("rpc/zet_toegang", "POST", {wie: id, nieuw: x}), b);
  if (a === "export") kExport();
});
document.addEventListener("change", e => {
  const c = e.target.closest("[data-kv]"); if (!c) return;
  const punt = c.dataset.kv === "punt", lijst = punt ? K.data.punten : K.data.acties, rij = lijst.find(r => r.id === c.dataset.id), veld = punt ? "behandeld" : "klaar", wil = c.checked;
  c.disabled = true;
  sb(`${punt ? "punten" : "acties"}?id=eq.${c.dataset.id}`, "PATCH", {[veld]: wil}).then(r => { if (!r.length) throw new Error("Dit bestaat niet meer. Tik op Vernieuw."); if (rij) rij[veld] = wil; if (!$("#verg").open) render(); }).catch(er => { c.checked = !wil; alert(er instanceof TypeError ? "Geen verbinding. Er is niets gewijzigd." : er.message); }).finally(() => c.disabled = false);
});
document.addEventListener("submit", e => {
  const f = e.target.closest("[data-kf]"); if (!f) return;
  e.preventDefault();
  const d = Object.fromEntries([...new FormData(f)].map(([k, v]) => [k, v.trim()])), s = f.dataset.kf;
  if (s === "verg") d.datum = new Date(d.datum).toISOString();
  if (s === "actie" && !d.voor) d.voor = null;
  if (s === "afw" && d.tot < d.van) return alert("De einddatum ligt voor de begindatum.");
  kDoe(() => sb({punt: "punten", verg: "vergaderingen", actie: "acties", afw: "afwezigheid"}[s], "POST", d), f.querySelector("button"));
});
document.addEventListener("input", e => { if (["knot", "kbes"].includes(e.target.id)) { clearTimeout(kTimer); kTimer = setTimeout(kBewaar, 2000); } });
document.addEventListener("visibilitychange", () => { if (document.hidden && kVuil()) kBewaar(); });
addEventListener("beforeunload", e => { if (kVuil()) e.preventDefault(); });
function kExport() {
  const {verg, punten, acties} = K.data, r = [`# Kajuit van De Heeren XVII`, `Gemaakt op ${new Date().toLocaleString("nl-NL")}`, ""], pl = l => l.length ? l.map(p => `- ${p.titel}${p.toelichting ? ": " + p.toelichting : ""}`) : ["- geen"];
  for (const v of verg) r.push(`## ${v.titel}`, `${kTijd(v.datum)} ${new Date(v.datum).getFullYear()}${v.afgerond ? "" : " (nog niet afgerond)"}`, "", "Agenda:", ...pl(punten.filter(p => p.vergadering_id === v.id)), "", "Notulen:", v.notulen || "geen", "", "Besluiten:", v.besluiten || "geen", "");
  r.push("## Punten voor de volgende vergadering", ...pl(punten.filter(p => !p.vergadering_id)), "", "## Acties", ...acties.map(a => `- [${a.klaar ? "x" : " "}] ${a.tekst} (${a.wie || "niemand"}${a.voor ? ", voor " + a.voor : ""})`));
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([r.join("\n")], {type: "text/plain"})); a.download = `kajuit-${day()}.txt`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
}
