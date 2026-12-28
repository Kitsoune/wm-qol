const assert = require("node:assert");
const { norm, priceOf, mergePrices, globalActive, viewList, parseSession, findSupabase, tagNames, unionTags, siteQuery, historyPrices, countsBefore, learnedLimits, learnedPause, slotDelay, learnedRate, scanOrder } = require("./lib.js");

const item = (id, name, rarity, count = 1) => ({ card_id: id, count, card: { id, wikipedia_title: name, rarity } });
const list = [item("a", "Alpha", "C"), item("b", "Beta", "L", 3), item("c", "Gamma", "SR"), item("d", "Delta", "C")];
const prices = {
  alpha: { name: "Alpha", byRarity: { C: 10 }, ts: 1 },
  beta: { name: "Beta", byRarity: { L: 500 }, ts: 1 },
  gamma: { name: "Gamma", byRarity: { SR: 90 }, ts: 1 },
};
const ids = { a: { count: 1 }, b: { count: 3 }, c: { count: 1 }, d: { count: 1 } };
const names = (v) => viewList(list, prices, ids, { sort: "off", scope: "all", rar: [], dup: false, ...v }).map((it) => it.card.wikipedia_title);

assert.deepStrictEqual(names({ sort: "desc" }), ["Beta", "Gamma", "Alpha", "Delta"]);
assert.deepStrictEqual(names({ sort: "asc" }), ["Alpha", "Gamma", "Beta", "Delta"]);
assert.deepStrictEqual(names({ rar: ["C"] }), ["Alpha", "Delta"]);
assert.deepStrictEqual(names({ dup: true }), ["Beta"]);
assert.deepStrictEqual(names({ sort: "desc", rar: ["C", "SR"] }), ["Gamma", "Alpha", "Delta"]);
assert.strictEqual(viewList(list, prices, ids, { sort: "desc", scope: "all", rar: [], dup: false })[0], list[1]);

assert.strictEqual(globalActive({ sort: "desc", scope: "all", rar: [], dup: false }), true);
assert.strictEqual(globalActive({ sort: "desc", scope: "page", rar: ["L"], dup: true }), false);
assert.strictEqual(globalActive({ sort: "off", scope: "all", rar: [], dup: false }), false);

assert.strictEqual(priceOf(prices, " BETA ", "L"), 500);
assert.strictEqual(priceOf(prices, "Beta", "LEGENDARY"), 500);
assert.ok(Number.isNaN(priceOf({ x: { byRarity: { L: 5, C: 1 } } }, "x", "SR")));
assert.ok(Number.isNaN(priceOf(prices, "Inconnue", "C")));

const m = mergePrices(
  { beta: { name: "Beta", byRarity: { L: 500 }, ts: 5 } },
  { beta: { name: "Beta", byRarity: { L: 450, C: 3 }, prev: { L: 500 }, ts: 9 } }
);
assert.deepStrictEqual(m.beta, { name: "Beta", byRarity: { L: 450, C: 3 }, prev: { L: 500 }, ts: 9 });

const b64url = (s) => Buffer.from(s).toString("base64url");
const sess = { access_token: "tok", expires_at: 2000000000, user: { id: "u1", email: "é@x.fr" } };
const enc = "base64-" + b64url(JSON.stringify(sess));
assert.deepStrictEqual(parseSession(`a=1; sb-abc-auth-token=${enc}; b=2`), sess);
assert.deepStrictEqual(parseSession(`sb-abc-auth-token.1=${enc.slice(30)}; x=y; sb-abc-auth-token.0=${enc.slice(0, 30)}`), sess);
assert.deepStrictEqual(parseSession(`sb-abc-auth-token=${encodeURIComponent(JSON.stringify(sess))}`), sess);
assert.strictEqual(parseSession("a=1; b=2"), null);
assert.strictEqual(parseSession("sb-abc-auth-token=base64-!!!"), null);

const jwt = (payload) => `eyJhbGciOiJIUzI1NiJ9.${b64url(JSON.stringify(payload))}.sig_123`;
const anon = jwt({ role: "anon", iss: "supabase" });
const svc = jwt({ role: "service_role" });
assert.deepStrictEqual(findSupabase(`x="${svc}";a("https://abc123.supabase.co","${anon}")`), { url: "https://abc123.supabase.co", key: anon });
assert.deepStrictEqual(findSupabase(`u="https://abc.supabase.co",k="sb_publishable_AbC-1"`), { url: "https://abc.supabase.co", key: "sb_publishable_AbC-1" });
assert.strictEqual(findSupabase(`u="https://abc.supabase.co",k="${svc}"`), null);
assert.strictEqual(findSupabase("rien"), null);

assert.deepStrictEqual(tagNames({ tags: [{ name: "Poubelle" }, { id: 1 }, "Aéro"] }), ["Poubelle", "Aéro"]);
assert.deepStrictEqual(tagNames({}), []);
assert.deepStrictEqual(unionTags(["Reims", "Aéro"], ["Aéro", "Info"]), ["Aéro", "Info", "Reims"]);
assert.strictEqual(siteQuery("/api/my-collection?sort=rarity&rarity=C&untagged=1&page=3&stats=0"), "sort=rarity&rarity=C&untagged=1");
assert.strictEqual(siteQuery("https://www.wiki-masters.com/api/my-collection?page=0&q=&sort=name"), "sort=name");

const hist = {
  computed_at: "2026-11-27",
  by_rarity: {
    L: { weekly: [{ start: "2026-11-23", avg: 287.4, count: 53 }, { start: "2026-11-02", avg: 272, count: 54 }], monthly: [{ start: "2026-11-01", avg: 282, count: 322 }] },
    ur: { weekly: [{ start: "2026-11-16", avg: 6, count: 13 }, { start: "2026-11-23", avg: 0, count: 0 }] },
    SR: { weekly: [], monthly: [{ start: "2026-10-01", avg: 40, count: 2 }] },
    C: { weekly: [] },
  },
};
assert.deepStrictEqual(historyPrices(hist), { L: 287, UR: 6, SR: 40 });
assert.deepStrictEqual(historyPrices({ by_rarity: {} }), {});
assert.strictEqual(historyPrices({ recent: [] }), null);

const stamps = Array.from({ length: 120 }, (_, i) => 1000000 - i * 500);
assert.deepStrictEqual(countsBefore(stamps, 1000000), { 10000: 20, 60000: 120, 300000: 120, 900000: 120 });
assert.deepStrictEqual(countsBefore(stamps, 1000000, 120000), { 10000: 20, 60000: 120 });
assert.deepStrictEqual(countsBefore(stamps, 1000000, 3000), { 10000: 20 });
assert.strictEqual(learnedLimits([]), null);
const blocks = [
  { counts: { 10000: 20, 60000: 100, 300000: 100, 900000: 100 }, duration: 60000 },
  { counts: { 10000: 30, 60000: 120, 300000: 400, 900000: 400 }, duration: 120000 },
  { counts: { 10000: 25, 60000: 110, 300000: 300, 900000: 300 }, duration: null },
];
assert.deepStrictEqual(learnedLimits(blocks), { 10000: 20, 60000: 88 });
const withActive = blocks.map((b) => ({ ...b, active: 1000000 }));
assert.deepStrictEqual(learnedLimits(withActive), { 10000: 20, 60000: 88, 300000: 240, 900000: 240 });
const early = [
  { active: 120000, counts: { 10000: 20, 60000: 100 } },
  { active: 120000, counts: { 10000: 22, 60000: 110 } },
  { active: 1000000, counts: { 10000: 21, 60000: 105, 300000: 400, 900000: 900 } },
];
assert.deepStrictEqual(learnedLimits(early), { 10000: 16, 60000: 84 });
assert.strictEqual(learnedPause(blocks), 0);
assert.strictEqual(learnedPause([...blocks, { duration: 30000 }]), 60000);
assert.strictEqual(learnedLimits(blocks.slice(0, 2)), null);
assert.deepStrictEqual(learnedLimits(blocks.slice(0, 2), 2), { 10000: 20, 60000: 88 });
assert.strictEqual(learnedPause([{ duration: null }]), 0);
assert.strictEqual(learnedPause([{ duration: null, minDuration: 300000 }], 1), 300000);
assert.strictEqual(slotDelay([], 0, { 10000: 2 }), 0);
assert.strictEqual(slotDelay([1000, 2000], 3000, { 10000: 2 }), 8001);
assert.strictEqual(slotDelay([1000, 2000], 3000, { 10000: 3 }), 0);
assert.strictEqual(slotDelay([1000], 3000, null), 0);
assert.strictEqual(learnedRate({ 10000: 20, 60000: 60 }), 1);

const day = 86400000;
const toScan = [["new", { name: "Autre" }], ["b", { name: "Bêta" }], ["a", { name: "Alpha" }], ["old", { name: "Vieux" }], ["recent", { name: "Gamma" }]];
const shown = new Map([[norm("Gamma"), 0], [norm("Alpha"), 1], [norm("Bêta"), 2]]);
const seenAt = { a: 5 * day, old: 4 * day, recent: 10 * day - 1000 };
assert.deepStrictEqual(scanOrder(toScan, seenAt, shown, 10 * day).map(([id]) => id), ["a", "b", "new", "old", "recent"]);
assert.deepStrictEqual(scanOrder(toScan, seenAt, new Map(), 10 * day).map(([id]) => id), ["new", "b", "old", "a", "recent"]);

console.log("OK");
