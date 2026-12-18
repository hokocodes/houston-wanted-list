// Build the wanted-persons dataset from two official public sources:
//   1. Crime Stoppers of Houston - wanted archive (HPD + Harris County agencies)
//   2. Houston Police Department - Cold Case wanted suspects
// Writes data/wanted.json and downloads suspect photos to public/photos/.
import fs from "node:fs/promises";
import path from "node:path";

const UA = "Mozilla/5.0 (compatible; houston-wanted-list/1.0)";
const ROOT = path.resolve(import.meta.dirname, "..");
const PUBLIC = path.join(ROOT, "public");
const PHOTO_DIR = path.join(PUBLIC, "photos");
const PAGES = 20; // newest archive pages, ~5 entries each

const decode = (s = "") =>
  s
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#8217;|&rsquo;/g, "\u2019")
    .replace(/&#8211;|&ndash;/g, "\u2013")
    .replace(/&#8220;|&#8221;|&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();

async function get(url) {
  const res = await fetch(url, { headers: { "user-agent": UA } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.text();
}

function field(block, label) {
  const re = new RegExp(`<h3>${label}</h3>([\\s\\S]*?)</div>`);
  const m = block.match(re);
  return m ? decode(m[1]) : "";
}

function slug(name, fallback) {
  return (
    decode(name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || fallback
  );
}

/* ---------------- Crime Stoppers of Houston ---------------- */
async function crimeStoppers() {
  const people = [];
  for (let page = 1; page <= PAGES; page++) {
    const url =
      page === 1
        ? "https://crime-stoppers.org/solve-crime/wanted"
        : `https://crime-stoppers.org/solve-crime/wanted/page/${page}/`;
    let html;
    try {
      html = await get(url);
    } catch (err) {
      console.warn(`skip ${url}: ${err.message}`);
      continue;
    }
    const chunks = html.split("<div class='row crime-entry'>").slice(1);
    for (const raw of chunks) {
      const block = raw.split("<div class='crime_links'")[0];
      const link = block.match(/href='([^']+)'/)?.[1] ?? "";
      const name = decode(block.match(/<h2>([\s\S]*?)<\/h2>/)?.[1] ?? "");
      if (!name || !link) continue;
      const photo = block.match(/<img[^>]+src="([^"]+)"/)?.[1] ?? "";
      const summary = decode(block.match(/<div class='desc_p'>([\s\S]*?)<\/div>/)?.[1] ?? "");
      const charge = field(block, "Charge");
      people.push({
        id: `cs-${slug(name, "case")}`,
        name,
        source: "Crime Stoppers of Houston",
        agency: field(block, "Agency") || "Houston PD",
        charge: charge || "Charge not listed",
        dateOfCrime: field(block, "Date of Crime"),
        caseNumber: field(block, "Case #/ Warrant"),
        summary,
        photo,
        photoSource: photo,
        url: link,
        reward: "",
        kind: "fugitive",
      });
    }
  }
  await attachRewards(people);
  return people;
}

/* ---------------- reward amounts (Crime Stoppers post pages) ---------------- */
function rewardFrom(html) {
  const patterns = [
    /REWARD OF UP TO \$([\d,]+)/i,
    /panel panel-default reward[\s\S]{0,300}?REWARD UP TO \$([\d,]+)/i,
    /may pay up to \$([\d,]+)/i,
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m) return `$${m[1]}`;
  }
  return "";
}

// Read each wanted post page, because the archive cards do not show rewards.
async function attachRewards(people) {
  let i = 0;
  const workers = Array.from({ length: 4 }, async () => {
    while (i < people.length) {
      const p = people[i++];
      try {
        const res = await fetch(p.url, { headers: { "user-agent": UA } });
        if (!res.ok) throw new Error(String(res.status));
        p.reward = rewardFrom(await res.text());
        if (!p.reward) console.warn(`no reward on page for ${p.name}`);
      } catch (err) {
        console.warn(`reward failed for ${p.name}: ${err.message}`);
        p.reward = "";
      }
    }
  });
  await Promise.all(workers);
}

/* ---------------- Houston PD cold case wanted suspects ---------------- */
async function hpdColdCases() {
  const url = "https://www.houstontx.gov/police/cold-cases/wanted-suspects";
  const html = await get(url);
  const cards = html.split('<div class="card">').slice(1);
  const people = [];
  for (const card of cards) {
    const text = decode(card);
    const name =
      text.match(/CHARGED SUSPECT NAME:\s*(.+?)\s*(?:CHARGE:|COURT:|$)/)?.[1] ?? "";
    if (!name) continue;
    const charge = text.match(/CHARGE:\s*(.+?)\s*(?:COURT:|CAUSE NO\.|$)/)?.[1] ?? "";
    const caseNumber = text.match(/HPD INCIDENT:\s*#?(\w+)/)?.[1] ?? "";
    const court = text.match(/COURT:\s*(.+?)\s*(?:CAUSE NO\.|$)/)?.[1] ?? "";
    const cause = text.match(/CAUSE NO\.:\s*(.+?)\s*(?:MURDER VICTIM:|$)/)?.[1] ?? "";
    const photoRel =
      card.match(/<img[^>]+src="(\/sites\/default\/files[^"]+)"/)?.[1] ?? "";
    const paragraphs = [...card.matchAll(/<p>([\s\S]*?)<\/p>/g)]
      .map((m) => decode(m[1]))
      .filter((t) => t.length > 80);
    people.push({
      id: `hpd-${slug(name, caseNumber)}`,
      name,
      source: "Houston Police Department",
      agency: "Houston PD (Cold Case)",
      charge: charge || "Murder",
      dateOfCrime: "",
      caseNumber,
      court,
      causeNumber: cause,
      summary: paragraphs[0] ?? "",
      photo: photoRel ? `https://www.houstontx.gov${photoRel}` : "",
      photoSource: photoRel ? `https://www.houstontx.gov${photoRel}` : "",
      url,
      reward: "",
      kind: "cold-case",
    });
  }
  return people;
}

/* ---------------- photos ---------------- */
async function download(people) {
  await fs.mkdir(PHOTO_DIR, { recursive: true });
  let saved = 0;
  for (const p of people) {
    if (!p.photoSource) {
      p.photo = "";
      continue;
    }
    const ext = (p.photoSource.match(/\.(jpe?g|png|webp|gif)(?:\?|$)/i)?.[1] ?? "jpg").toLowerCase();
    const file = `${p.id}.${ext}`;
    try {
      const res = await fetch(p.photoSource, { headers: { "user-agent": UA } });
      if (!res.ok) throw new Error(String(res.status));
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 500) throw new Error("too small");
      await fs.writeFile(path.join(PHOTO_DIR, file), buf);
      p.photo = `photos/${file}`;
      saved++;
    } catch (err) {
      console.warn(`photo failed for ${p.name}: ${err.message}`);
      p.photo = "";
    }
  }
  return saved;
}

/* ---------------- main ---------------- */
const [cs, hpd] = await Promise.all([crimeStoppers(), hpdColdCases()]);

const seen = new Set();
const people = [...cs, ...hpd].filter((p) => {
  const key = p.name.toLowerCase();
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
});

const photos = await download(people);

await fs.mkdir(path.join(PUBLIC, "data"), { recursive: true });
const dataset = {
  updated: new Date().toISOString(),
  counts: {
    total: people.length,
    crimeStoppers: cs.length,
    hpdColdCase: hpd.length,
    withPhoto: people.filter((p) => p.photo).length,
    withReward: people.filter((p) => p.reward).length,
  },
  people,
};
await fs.writeFile(path.join(PUBLIC, "data", "wanted.json"), JSON.stringify(dataset, null, 2) + "\n");

console.log(
  `wrote public/data/wanted.json: ${people.length} people (${cs.length} Crime Stoppers, ${hpd.length} HPD cold case), ${photos} photos downloaded, ${dataset.counts.withReward} with a reward amount`
);
