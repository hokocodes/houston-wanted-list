// Render and filter the wanted list. Data comes from data/wanted.json.
const els = {
  grid: document.getElementById("grid"),
  count: document.getElementById("count"),
  empty: document.getElementById("empty"),
  q: document.getElementById("q"),
  charge: document.getElementById("charge"),
  source: document.getElementById("source"),
  sort: document.getElementById("sort"),
  updated: document.getElementById("updated"),
};

const state = { q: "", charge: "all", source: "all", sort: "case" };
let people = [];

const esc = (s = "") =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const initials = (name) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");

function dateValue(p) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(p.dateOfCrime || "");
  return m ? Number(`${m[3]}${m[1]}${m[2]}`) : 0;
}

function matches(p) {
  const q = state.q.trim().toLowerCase();
  if (state.charge !== "all" && p.charge !== state.charge) return false;
  if (state.source !== "all" && p.source !== state.source) return false;
  if (!q) return true;
  return `${p.name} ${p.charge} ${p.agency} ${p.caseNumber} ${p.summary}`.toLowerCase().includes(q);
}

function sortList(list) {
  const copy = [...list];
  if (state.sort === "name") copy.sort((a, b) => a.name.localeCompare(b.name));
  else if (state.sort === "date") copy.sort((a, b) => dateValue(b) - dateValue(a) || a.name.localeCompare(b.name));
  return copy;
}

function card(p) {
  const photo = p.photo
    ? `<img class="photo" src="${esc(p.photo)}" alt="Photo of ${esc(p.name)}" loading="lazy" width="104" height="130" />`
    : `<div class="photo-missing" aria-hidden="true">${esc(initials(p.name))}</div>`;

  const rows = [];
  if (p.reward) rows.push(`<dt>Reward</dt><dd class="reward">Up to ${esc(p.reward)}</dd>`);
  if (p.agency) rows.push(`<dt>Agency</dt><dd>${esc(p.agency)}</dd>`);
  if (p.dateOfCrime) rows.push(`<dt>Crime date</dt><dd>${esc(p.dateOfCrime)}</dd>`);
  if (p.caseNumber) rows.push(`<dt>Case</dt><dd>${esc(p.caseNumber)}</dd>`);

  return `<li class="card">
      ${photo}
      <div>
        <h2>${esc(p.name)}</h2>
        <span class="charge">${esc(p.charge)}</span>
        <dl>${rows.join("")}</dl>
        ${p.summary ? `<p class="summary">${esc(p.summary)}</p>` : ""}
        <a class="official" href="${esc(p.url)}" target="_blank" rel="noopener">Official notice</a>
      </div>
    </li>`;
}

function render() {
  const list = sortList(people.filter(matches));
  els.grid.innerHTML = list.map(card).join("");
  els.empty.hidden = list.length > 0;
  els.count.textContent =
    list.length === people.length
      ? `${people.length} people on the list`
      : `Showing ${list.length} of ${people.length} people`;
}

function fillFilters() {
  const charges = [...new Set(people.map((p) => p.charge))].sort((a, b) => a.localeCompare(b));
  for (const c of charges) {
    const o = document.createElement("option");
    o.value = c;
    o.textContent = c;
    els.charge.append(o);
  }
  const sources = [...new Set(people.map((p) => p.source))].sort();
  for (const s of sources) {
    const o = document.createElement("option");
    o.value = s;
    o.textContent = s;
    els.source.append(o);
  }
}

els.q.addEventListener("input", (e) => {
  state.q = e.target.value;
  render();
});
els.charge.addEventListener("change", (e) => {
  state.charge = e.target.value;
  render();
});
els.source.addEventListener("change", (e) => {
  state.source = e.target.value;
  render();
});
els.sort.addEventListener("change", (e) => {
  state.sort = e.target.value;
  render();
});

async function init() {
  try {
    const res = await fetch("data/wanted.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    people = data.people || [];
    const when = data.updated ? new Date(data.updated) : null;
    els.updated.textContent = when
      ? `List built ${when.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })} · ${people.length} names · 2 sources`
      : `${people.length} names · 2 sources`;
    fillFilters();
    render();
  } catch (err) {
    els.count.textContent = "The list could not load.";
    els.empty.hidden = false;
    els.empty.textContent = "The list file is missing. Run: npm run data";
    console.error(err);
  }
}

init();
