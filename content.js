(() => {
  const { norm, rarityCode, entryPrice, priceOf, mergePrices, maxMerge, globalActive, viewList, parseSession, findSupabase, tagNames, unionTags, siteQuery, historyPrices, countsBefore, learnedLimits, learnedPause, slotDelay, learnedRate, MIN_BLOCKS, scanOrder } = WMQ;

  const K = {
    prices: "wmq_prices",
    ids: "wmq_ids2",
    checked: "wmq_checked",
    idsTs: "wmq_ids_full_ts3",
    raw: "wmq_raw",
    view: "wmq_view2",
    settings: "wmq_settings",
    hist: "wmq_hist",
    collapsed: "wmq_collapsed",
    limits: "wmq_limits",
  };
  const VIEW_FLAG = "wmq_view";
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const FOREIGN_PARAM_RE = /^(user|user_?id|username|profile|friend|owner|player|id)$/i;
  const SITE_PARAMS = new Set(["sort", "page", "stats", "limit", "per_page", "pageSize"]);
  const RARITIES = ["L", "UR", "SR", "R", "PC", "C"];
  const COOLDOWN_MS = 10 * 1000;
  const MAX_REFUSALS = 30;
  const PAGE_DELAY_MS = 100;
  const PAGE_CONCURRENCY = 4;
  const FRESH_MS = 10 * 60 * 1000;
  const MAX_PAGES = 5000;
  const IDS_REUSE_MS = 60 * 60 * 1000;
  const OLD_PRICE_MS = 7 * 24 * 3600 * 1000;
  const HIST_DAYS = 90;

  let prices = {};
  let ids = {};
  let checked = {};
  let idsFullTs = 0;
  let raw = { list: [], total: null, pageSize: 0, ts: 0 };
  let view = { sort: "off", scope: "all", rar: [], dup: false };
  let draft = null;
  let viewNote = "";
  let settings = { badges: true, dupBadges: true, compact: false, gentle: false, left: false, highlight: 0, scanCap: 0 };
  let hist = {};
  let collapsed = false;
  let tab = "vue";
  let listQuery = "";
  let listTag = "";
  let listRar = [];
  const NO_TAG = "__none__";
  let scanning = false;
  let stopRequested = false;
  let progress = { text: "", pct: null };
  let visibleTiles = 0;

  const firstLetter = (s) =>
    (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().charAt(0).toUpperCase();
  const toNum = (s) => {
    const d = String(s).replace(/[^\d]/g, "");
    return d ? parseInt(d, 10) : NaN;
  };
  const fmt = (n) => n.toLocaleString("fr-FR");
  const compactFmt = new Intl.NumberFormat("fr-FR", { notation: "compact", maximumFractionDigits: 1 });
  const fmtC = (n) => (Math.abs(n) >= 1000000 ? compactFmt.format(n) : fmt(Math.round(n)));
  const fmtP = (n) => (settings.compact && Math.abs(n) >= 10000 ? compactFmt.format(n) : fmt(n));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const today = () => new Date().toLocaleDateString("sv-SE");

  const hasForeignParam = (search) => [...new URLSearchParams(search).keys()].some((k) => FOREIGN_PARAM_RE.test(k));
  const ownPage = () => location.pathname.replace(/\/+$/, "") === "/collection" && !hasForeignParam(location.search);
  const ownCollectionUrl = (url) => {
    try {
      const u = new URL(url, location.origin);
      return /\/api\/my-collection\/?$/i.test(u.pathname) && !hasForeignParam(u.search);
    } catch (_) {
      return false;
    }
  };

  let saveTimer = null;
  const savePrices = () => {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      flushPrices();
    }, 1500);
  };
  function flushPrices() {
    chrome.storage.local.get(K.prices, (r) => {
      prices = mergePrices(r[K.prices], prices);
      chrome.storage.local.set({ [K.prices]: prices });
    });
  }

  const saveIds = () =>
    chrome.storage.local.get(K.ids, (r) => {
      ids = { ...(r[K.ids] || {}), ...ids };
      chrome.storage.local.set({ [K.ids]: ids });
    });

  let checkedTimer = null;
  function saveChecked() {
    if (checkedTimer) return;
    checkedTimer = setTimeout(() => {
      checkedTimer = null;
      flushChecked();
    }, 1500);
  }
  function flushChecked() {
    chrome.storage.local.get(K.checked, (r) => {
      checked = maxMerge(r[K.checked], checked);
      chrome.storage.local.set({ [K.checked]: checked });
    });
  }

  const saveSettings = () => chrome.storage.local.set({ [K.settings]: settings });

  function nameRarityMap() {
    const m = {};
    for (const info of Object.values(ids)) {
      const k = norm(info.name);
      if (info.rarity && !m[k]) m[k] = info.rarity;
    }
    return m;
  }

  function countMap() {
    const m = {};
    for (const info of Object.values(ids)) {
      const n = Number(info.count) || 1;
      const k = norm(info.name);
      m[`${k}|${info.rarity || ""}`] = (m[`${k}|${info.rarity || ""}`] || 0) + n;
      m[k] = (m[k] || 0) + n;
    }
    return m;
  }

  function setPrice(name, code, avg) {
    if (!name || !code || !Number.isFinite(avg)) return;
    const key = norm(name);
    const e = prices[key] || { name, byRarity: {}, prev: {}, ts: 0 };
    const old = e.byRarity[code];
    if (old != null && old !== avg) (e.prev || (e.prev = {}))[code] = old;
    e.byRarity[code] = avg;
    e.ts = Date.now();
    prices[key] = e;
    savePrices();
    scheduleUI();
  }

  function handleSummary(cardId, node) {
    const info = ids[cardId] || ids[String(cardId).toLowerCase()];
    const found = historyPrices(node);
    if (!info || !found) return false;
    const codes = Object.keys(found);
    for (const code of codes) setPrice(info.name, code, found[code]);
    return codes.length ? "price" : "empty";
  }

  const missingFromList = () => {
    const have = new Set(raw.list.map((it) => it.card.id));
    return Object.keys(ids).filter((id) => !have.has(id));
  };

  let rawTimer = null;
  function mergeIntoRaw(items) {
    if (!raw.list.length) return;
    const have = new Set(raw.list.map((it) => it.card.id));
    let added = false;
    for (const it of items) {
      const c = it?.card;
      if (c?.id && UUID_RE.test(c.id) && typeof c.wikipedia_title === "string" && !have.has(c.id)) {
        have.add(c.id);
        raw.list.push(it);
        added = true;
      }
    }
    if (!added || rawTimer) return;
    rawTimer = setTimeout(() => {
      rawTimer = null;
      chrome.storage.local.set({ [K.raw]: raw });
    }, 3000);
  }

  function collectCollection(data) {
    if (!Array.isArray(data?.collection)) return false;
    const agg = {};
    for (const it of data.collection) {
      const c = it?.card;
      if (!c?.id || !UUID_RE.test(c.id) || typeof c.wikipedia_title !== "string") continue;
      const a = agg[c.id] || (agg[c.id] = { name: c.wikipedia_title, rarity: rarityCode(c.rarity), count: 0, tags: [] });
      a.count += Number(it.count) || 1;
      a.tags = unionTags(a.tags, tagNames(it));
    }
    mergeIntoRaw(data.collection);
    let dirty = false;
    for (const [id, a] of Object.entries(agg)) {
      const cur = ids[id];
      if (!cur || cur.name !== a.name || cur.rarity !== a.rarity || cur.count !== a.count || (cur.tags || []).join("|") !== a.tags.join("|")) {
        ids[id] = a;
        dirty = true;
      }
    }
    return dirty;
  }

  window.addEventListener("message", (e) => {
    if (e.source !== window || e.data?.source !== "wm-qol") return;
    try {
      if (e.data.type === "view-req") return answerView(e.data);
      const url = String(e.data.url || "");
      const m = /cards\/([0-9a-f-]{36})\/price-history/i.exec(url);
      if (m) {
        handleSummary(m[1], e.data.data);
        return;
      }
      if (ownCollectionUrl(url) && ownPage()) noteSiteQuery(url, e.data.data);
      if (ownCollectionUrl(url) && collectCollection(e.data.data)) {
        saveIds();
        schedule();
      }
    } catch (_) {}
  });

  function scanAuctionPanel() {
    if (!ownPage()) return;
    let owned = null;
    for (const el of document.querySelectorAll("div, section, aside")) {
      const t = el.innerText;
      if (!t || t.length > 400 || !/MOYEN/i.test(t) || !/MARCH[ÉE]\s*·/i.test(t)) continue;
      if ([...el.children].some((c) => /MOYEN/i.test(c.innerText || "") && /MARCH[ÉE]\s*·/i.test(c.innerText || ""))) continue;
      const lines = t.split("\n").map((l) => l.trim()).filter(Boolean);
      const iM = lines.findIndex((l) => /^MARCH[ÉE]\s*·/i.test(l));
      const iA = lines.findIndex((l) => /^MOYENNE$/i.test(l));
      if (iM < 1) continue;
      const name = lines[iM - 1];
      owned = owned || nameRarityMap();
      if (!(norm(name) in owned)) continue;
      const code = owned[norm(name)] || firstLetter(lines[iM].split("·")[1]);
      const avg = lines.slice((iA >= 0 ? iA : iM) + 1).map(toNum).find(Number.isFinite);
      if (Number.isFinite(avg)) setPrice(name, code, avg);
    }
  }

  const syncFlag = () => {
    try {
      if (globalActive(view)) localStorage.setItem(VIEW_FLAG, "1");
      else localStorage.removeItem(VIEW_FLAG);
    } catch (_) {}
  };

  const answered = new Set();
  function answerView(req) {
    if (answered.has(req.id)) return;
    answered.add(req.id);
    const reply = (v) => window.postMessage({ source: "wm-qol-cs", id: req.id, view: v }, location.origin);
    const note = (t) => {
      if (viewNote === t) return;
      viewNote = t;
      if (tab === "vue") renderBody();
    };
    if (!globalActive(view) || !ownPage() || !ownCollectionUrl(req.url)) return reply(null);
    const params = new URL(req.url, location.origin).searchParams;
    const siteFilter = [...params].find(([k, v]) => !SITE_PARAMS.has(k) && v && !/^(all|tous|false|0)$/i.test(v));
    if (siteFilter) {
      note(`Vue globale en pause : filtre du site actif (${siteFilter.join(" = ")}).`);
      return reply(null);
    }
    const missing = missingFromList().length;
    const stale = !raw.list.length || missing > 0 || (Number.isFinite(req.total) && Number.isFinite(raw.total) && req.total !== raw.total);
    if (stale && canResync()) {
      reply(null);
      return resync();
    }
    if (!raw.list.length) {
      note("Vue globale indisponible : la liste des cartes n'a pas pu être lue. Lance « Tout rafraîchir ».");
      return reply(null);
    }
    const list = viewList(raw.list, prices, ids, view);
    const size = Number(params.get("limit") || params.get("per_page") || params.get("pageSize")) || raw.pageSize || req.size || 24;
    const page = Math.max(0, parseInt(params.get("page"), 10) || 0);
    note(missing ? `${fmt(missing)} cartes de ton classement sont absentes de la liste lue : lance « Tout rafraîchir ».` : "");
    reply({ items: list.slice(page * size, (page + 1) * size), total: list.length });
  }

  const canResync = () => Date.now() - (Number(sessionStorage.getItem("wmq_resync")) || 0) >= 60000;

  async function resync() {
    if (scanning) return;
    sessionStorage.setItem("wmq_resync", String(Date.now()));
    toast("Ta collection a changé : mise à jour de la liste des cartes…", false);
    if (await scanAll("list")) location.reload();
  }

  function setView(patch) {
    const next = { ...(draft || view), ...patch };
    if (!globalActive(view) && !globalActive(next)) commitView(next, false);
    else {
      draft = JSON.stringify(next) === JSON.stringify(view) ? null : next;
      renderBody();
    }
  }

  async function commitView(next, reload) {
    if (reload && scanning) return toast("Un scan est en cours : applique la vue quand il est terminé.", true);
    view = next;
    draft = null;
    viewNote = "";
    syncFlag();
    await chrome.storage.local.set({ [K.view]: view });
    if (reload && ownPage()) {
      const stale = !raw.list.length || missingFromList().length > 0 || Date.now() - raw.ts > FRESH_MS;
      if (!globalActive(view) || !stale || (await scanAll("list"))) return location.reload();
    }
    renderBody();
    refreshUI();
  }

  let refusals = 0;
  let pauseUntil = 0;
  let okStreak = 0;
  let refusalReason = "";

  const MAX_BLOCKS = 20;
  const KIND_LABELS = { pages: "Pages de collection", prices: "Prix du marché" };
  let limitsData = { blocks: [] };
  let pauseKind = "prices";
  const lanes = {
    pages: { stamps: [], since: 0, chain: Promise.resolve(), blockStart: 0, blockCounts: null, blockActive: 0 },
    prices: { stamps: [], since: 0, chain: Promise.resolve(), blockStart: 0, blockCounts: null, blockActive: 0 },
  };

  const blocksOf = (kind) => (limitsData.blocks || []).filter((b) => b?.kind === kind);
  const curLimits = (kind) => learnedLimits(blocksOf(kind));
  const fmtDur = (sec) => {
    sec = Math.max(0, Math.round(sec));
    if (sec < 90) return `${sec} s`;
    if (sec < 5400) return `${Math.round(sec / 60)} min`;
    const min = Math.round(sec / 60);
    const hh = Math.floor(min / 60);
    const mm = min % 60;
    return mm ? `${hh} h ${String(mm).padStart(2, "0")}` : `${hh} h`;
  };

  function gate(kind) {
    const L = lanes[kind];
    const p = L.chain.then(async () => {
      for (;;) {
        const now = Date.now();
        L.stamps = L.stamps.filter((t) => t > now - 900000);
        const d = slotDelay(L.stamps, now, curLimits(kind));
        if (!d || stopRequested) break;
        if (d > 3000) setProgress(`Rythme appris (${KIND_LABELS[kind].toLowerCase()}) : attente ${fmtDur(d / 1000)} pour rester sous la limite du serveur…`, progress.pct);
        await sleep(Math.min(d, 1000));
      }
      const t = Date.now();
      const lastStamp = L.stamps[L.stamps.length - 1] || 0;
      if (!L.since || t - lastStamp > 60000) L.since = t;
      L.stamps.push(t);
      return t;
    });
    L.chain = p.catch(() => {});
    return p;
  }

  function saveBlock(b) {
    chrome.storage.local.get(K.limits, (r) => {
      const cur = r[K.limits]?.blocks || [];
      limitsData = { blocks: [...cur, b].slice(-MAX_BLOCKS) };
      chrome.storage.local.set({ [K.limits]: limitsData });
    });
  }

  function noteBlocked(kind) {
    const L = lanes[kind];
    if (L.blockStart) return;
    L.blockStart = Date.now();
    L.blockActive = L.since ? L.blockStart - L.since : 0;
    L.blockCounts = countsBefore(L.stamps, L.blockStart, L.blockActive);
  }

  function noteOk(kind, sentAt) {
    const L = lanes[kind];
    if (!L.blockStart || !(sentAt > L.blockStart)) return;
    saveBlock({ kind, at: L.blockStart, active: L.blockActive, counts: L.blockCounts, duration: Date.now() - L.blockStart });
    L.blockStart = 0;
    L.blockCounts = null;
  }

  function closeBlock() {
    for (const [kind, L] of Object.entries(lanes)) {
      if (!L.blockStart) continue;
      saveBlock({ kind, at: L.blockStart, active: L.blockActive, counts: L.blockCounts, duration: null, minDuration: Date.now() - L.blockStart });
      L.blockStart = 0;
      L.blockCounts = null;
    }
  }

  function scanEstimate(kind, n) {
    const rate = learnedRate(curLimits(kind));
    return rate ? fmtDur(n / rate) : null;
  }

  async function onRefusal(res, kind) {
    okStreak = 0;
    noteBlocked(kind);
    pauseKind = kind;
    if (Date.now() < pauseUntil) return true;
    let snippet = "";
    try {
      snippet = (await res.text()).replace(/\s+/g, " ").trim().slice(0, 120);
    } catch (_) {}
    if (++refusals > MAX_REFUSALS) {
      refusalReason = `Le serveur refuse les requêtes (HTTP ${res.status})${snippet ? ` : « ${snippet} »` : ""}`;
      return false;
    }
    const learned = learnedPause(blocksOf(kind));
    pauseUntil = Date.now() + Math.max(COOLDOWN_MS, learned - (Date.now() - lanes[kind].blockStart));
    return true;
  }

  async function waitIfPaused() {
    while (Date.now() < pauseUntil && !stopRequested) {
      const lp = learnedPause(blocksOf(pauseKind));
      setProgress(`Pause ${fmtDur((pauseUntil - Date.now()) / 1000)} : le serveur refuse les ${pauseKind === "pages" ? "pages" : "prix"} (essai ${refusals}/${MAX_REFUSALS}${lp ? `, blocage habituel ≈ ${fmtDur(lp / 1000)}` : ""})…`, progress.pct);
      await sleep(1000);
    }
  }

  async function fetchCollectionPage(page, stats, abort, shouldStop, query = "sort=rarity") {
    let failures = 0;
    while (!shouldStop()) {
      await waitIfPaused();
      if (shouldStop()) return null;
      let res;
      let sentAt = 0;
      try {
        sentAt = await gate("pages");
        if (shouldStop()) return null;
        res = await fetch(`/api/my-collection?${query}&page=${page}&stats=${stats}`, { credentials: "same-origin", headers: { "x-wmq-bypass": "1" } });
      } catch (_) {
        if (++failures >= 5) {
          abort("Erreur réseau répétée");
          return null;
        }
        await sleep(2000);
        continue;
      }
      if (res.status >= 500) {
        if (++failures >= 5) {
          abort(`Erreur serveur (HTTP ${res.status}) en lisant la collection`);
          return null;
        }
        await sleep(3000 * failures);
        continue;
      }
      if (res.status === 401) {
        abort("Session expirée (HTTP 401) : reconnecte-toi");
        return null;
      }
      if (res.status === 403 || res.status === 429) {
        if (!(await onRefusal(res, "pages"))) {
          abort(refusalReason);
          return null;
        }
        continue;
      }
      if (!res.ok) {
        abort(`Lecture de la collection impossible (HTTP ${res.status})`);
        return null;
      }
      noteOk("pages", sentAt);
      try {
        return await res.json();
      } catch (_) {
        abort("Réponse de la collection illisible");
        return null;
      }
    }
    return null;
  }

  async function loadAllPages(abort, shouldStop) {
    const results = new Map();
    const extras = [];
    const seen = new Set();
    let total = null;
    let pageSize = 0;
    const itemsOf = (d) => (Array.isArray(d?.collection) ? d.collection : []);
    const remember = (items) => items.forEach((it) => it?.id && seen.add(it.id));
    const build = (complete) => {
      const found = {};
      const list = [];
      const rows = [...[...results.keys()].sort((a, b) => a - b).flatMap((p) => results.get(p)), ...extras];
      for (const it of rows) {
        const c = it?.card;
        if (!c?.id || !UUID_RE.test(c.id) || typeof c.wikipedia_title !== "string") continue;
        list.push(it);
        const n = Number(it.count) || 1;
        if (found[c.id]) {
          found[c.id].count += n;
          found[c.id].tags = unionTags(found[c.id].tags, tagNames(it));
        } else found[c.id] = { name: c.wikipedia_title, rarity: rarityCode(c.rarity), count: n, tags: unionTags([], tagNames(it)) };
      }
      return { found, list, total, pageSize, complete };
    };
    const runPages = async (from, to, onData) => {
      let next = from;
      const worker = async () => {
        while (!shouldStop() && next <= to) {
          const p = next++;
          const data = await fetchCollectionPage(p, 0, abort, shouldStop);
          if (!data) return;
          onData(p, itemsOf(data));
          await sleep(PAGE_DELAY_MS);
        }
      };
      await Promise.all(Array.from({ length: PAGE_CONCURRENCY }, worker));
    };

    setProgress("Collection : page 1…");
    const first = await fetchCollectionPage(0, 1, abort, shouldStop);
    if (!first) return build(false);
    const firstItems = itemsOf(first);
    if (!firstItems.length) return build(true);
    results.set(0, firstItems);
    remember(firstItems);
    pageSize = firstItems.length;
    if (Number.isFinite(first.total)) total = first.total;

    const lastPage = total > 0 ? Math.min(MAX_PAGES, Math.ceil(total / pageSize)) - 1 : null;
    if (lastPage) {
      await runPages(1, lastPage, (p, items) => {
        results.set(p, items);
        remember(items);
        setProgress(`Collection : ${results.size}/${lastPage + 1} pages…`, results.size / (lastPage + 1));
      });
      if (shouldStop() || results.size < lastPage + 1) return build(false);

      for (let pass = 0; pass < 2 && seen.size < total && !shouldStop(); pass++) {
        const before = seen.size;
        setProgress(`Collection : ${total - seen.size} cartes manquantes, nouvelle lecture…`);
        await runPages(0, lastPage, (p, items) => {
          for (const it of items) {
            if (it?.id && !seen.has(it.id)) {
              seen.add(it.id);
              extras.push(it);
            }
          }
        });
        if (seen.size === before) break;
      }
    }

    let page = (lastPage || 0) + 1;
    let prevFirst = null;
    while (page <= MAX_PAGES && !shouldStop()) {
      setProgress(`Collection : page ${page + 1}…`);
      const data = await fetchCollectionPage(page, 0, abort, shouldStop);
      if (!data) return build(false);
      const items = itemsOf(data);
      if (!items.length) return build(true);
      if (items[0].id === prevFirst) return build(true);
      prevFirst = items[0].id;
      results.set(page, items);
      page++;
      await sleep(PAGE_DELAY_MS);
    }
    return build(false);
  }

  function shownNames() {
    const shown = new Map();
    if (!ownPage()) return shown;
    const owned = countMap();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const el = n.parentElement;
      const key = norm(n.nodeValue);
      if (!el || shown.has(key) || !(key in owned)) continue;
      if (el.closest("#wmq-root, #wmq-stats, .wmq-badge, .wmq-toast") || inModal(el)) continue;
      shown.set(key, shown.size);
    }
    return shown;
  }

  async function scanAll(mode) {
    if (scanning) return false;
    scanning = true;
    stopRequested = false;
    refusals = 0;
    pauseUntil = 0;
    okStreak = 0;
    refusalReason = "";
    let aborted = false;
    let abortReason = "";
    const abort = (reason) => {
      if (!aborted) {
        aborted = true;
        abortReason = reason;
      }
    };
    setProgress("Démarrage…");

    let complete = true;
    const reuse = (mode === "new" || mode === "missing") && raw.list.length && !missingFromList().length && Date.now() - idsFullTs < IDS_REUSE_MS && Object.keys(ids).length > 0;
    if (!reuse) {
      const r = await loadAllPages(abort, () => stopRequested || aborted);
      complete = r.complete;
      if (r.complete) {
        ids = r.found;
        idsFullTs = Date.now();
        raw = { list: r.list, total: r.total, pageSize: r.pageSize, ts: idsFullTs };
        chrome.storage.local.set({ [K.idsTs]: idsFullTs, [K.ids]: ids, [K.raw]: raw }, () => {
          if (chrome.runtime.lastError) toast(`Liste des cartes non enregistrée : ${chrome.runtime.lastError.message}`, true);
        });
      } else {
        Object.assign(ids, r.found);
        saveIds();
      }
    }

    if (mode === "list") {
      closeBlock();
      scanning = false;
      const ok = complete && !aborted && !stopRequested;
      if (aborted) toast(`Lecture de la collection arrêtée : ${abortReason}.`, true);
      setProgress(ok ? "" : "Liste des cartes incomplète");
      refreshUI();
      return ok;
    }

    const candidates = Object.entries(ids).filter(([id, info]) => {
      const c = prices[norm(info.name)];
      const has = c && (info.rarity ? c.byRarity[info.rarity] != null : Object.keys(c.byRarity).length);
      const ck = checked[id] || 0;
      if (mode === "new") return !has && !ck;
      if (mode === "missing") return !has && (!ck || Date.now() - ck >= FRESH_MS);
      const last = Math.max(ck, has ? c.ts : 0);
      return !last || Date.now() - last >= FRESH_MS;
    });
    const queue = scanOrder(candidates, checked, shownNames(), Date.now());
    const cap = Math.floor(settings.scanCap) || 0;
    const capped = mode !== "all" && cap > 0 && queue.length > cap ? queue.length - cap : 0;
    if (capped) queue.length = cap;
    const total = queue.length;
    const t0 = Date.now();
    let idx = 0;
    let done = 0;
    let failures = 0;
    let okCount = 0;
    let skipped = 0;
    let limit = settings.gentle ? 2 : 4;
    const delay = settings.gentle ? 500 : 200;
    let probeMode = false;

    const worker = async (wi) => {
      while (!stopRequested && !aborted && idx < queue.length) {
        await waitIfPaused();
        if (stopRequested || aborted || wi >= limit) break;
        if (probeMode && wi !== 0) {
          await sleep(500);
          continue;
        }
        const item = queue[idx++];
        const [id] = item;
        try {
          const sentAt = await gate("prices");
          if (stopRequested || aborted) {
            queue.push(item);
            break;
          }
          const res = await fetch(`/api/marketplace/cards/${id}/price-history`, { credentials: "same-origin" });
          if (res.status >= 500) {
            failures++;
            if (failures >= 6) {
              abort(`Erreur serveur (HTTP ${res.status})`);
              break;
            }
            queue.push(item);
            await sleep(3000 * failures);
            continue;
          }
          if (res.status === 401) {
            abort("Session expirée (HTTP 401) : reconnecte-toi");
            break;
          }
          if (res.status === 403 || res.status === 429) {
            if (!(await onRefusal(res, "prices"))) {
              abort(refusalReason);
              break;
            }
            limit = Math.min(limit, 2);
            probeMode = true;
            queue.push(item);
            continue;
          }
          if (res.ok || res.status === 404) {
            noteOk("prices", sentAt);
            let r = false;
            if (res.ok) {
              try {
                r = handleSummary(id, await res.json());
              } catch (_) {}
            }
            checked[id] = Date.now();
            saveChecked();
            if (r === "price") okCount++;
            else skipped++;
          } else {
            skipped++;
          }
          probeMode = false;
          if (++okStreak >= 20) refusals = 0;
        } catch (_) {
          if (++failures >= 6) {
            abort("Erreur réseau répétée");
            break;
          }
          queue.push(item);
          await sleep(2000);
          continue;
        }
        done++;
        if (!aborted) {
          const n = Math.min(done, total);
          const rate = learnedRate(curLimits("prices"));
          const left = Math.max(((Date.now() - t0) / n) * (total - n), rate ? ((total - n) / rate) * 1000 : 0) / 1000;
          const eta = fmtDur(left);
          setProgress(`Prix ${n}/${total}${n < total ? ` · reste ≈ ${eta}` : ""}`, n / total);
        }
        await sleep(delay);
      }
    };

    const est = total ? scanEstimate("prices", total) : null;
    if (est) setProgress(`Prix 0/${total} · durée estimée ≈ ${est} (rythme appris)`, 0);
    if (!aborted && !stopRequested) await Promise.all(Array.from({ length: 4 }, (_, i) => worker(i)));
    closeBlock();
    flushPrices();
    flushChecked();
    scanning = false;
    statsTs = 0;

    const nCards = Object.keys(ids).length;
    const remaining = Math.max(total - okCount - skipped, 0);
    if (aborted) {
      setProgress(`Scan arrêté : ${okCount}/${total} prix récupérés`);
      toast(`Scan arrêté — ${abortReason}.\n${nCards} cartes trouvées${complete ? "" : " (collection incomplète)"}, ${okCount}/${total} prix récupérés, ${remaining} restantes. Relance plus tard.`, true);
    } else if (stopRequested) {
      setProgress(`Interrompu : ${okCount}/${total} prix`);
    } else {
      snapshotValue();
      if (skipped > 0) {
        setProgress(`Terminé : ${nCards} cartes, ${skipped} sans prix`);
        toast(`${nCards} cartes analysées. ${skipped} sans prix de marché (probablement jamais vendues).`, false);
      } else setProgress(total ? `Prix à jour ✓ (${total} relevés)` : "Rien de nouveau : tous les prix sont déjà connus ✓");
      if (capped) toast(`Limite de ${fmt(cap)} cartes atteinte : ${fmt(capped)} restent à faire. Relance « Prix manquants » plus tard.`, false);
    }
    refreshUI();
    return complete;
  }

  function snapshotValue() {
    const st = getStats(true);
    if (!st.pricedUnique) return;
    hist[today()] = Math.round(st.total);
    const keep = Object.keys(hist).sort().slice(-HIST_DAYS);
    hist = Object.fromEntries(keep.map((d) => [d, hist[d]]));
    chrome.storage.local.set({ [K.hist]: hist });
  }

  function tileCode(tile, entry, fallback) {
    for (const el of tile.querySelectorAll("*")) {
      if (el.children.length || el.closest(".wmq-badge")) continue;
      const t = el.textContent.trim().toUpperCase();
      if (/^[A-Z]{1,3}$/.test(t) && entry.byRarity[t] != null) return t;
    }
    return fallback || "";
  }

  function inModal(el) {
    for (let cur = el; cur && cur !== document.body; cur = cur.parentElement) {
      if (cur.getAttribute("role") === "dialog" || cur.getAttribute("aria-modal") === "true") return true;
      if (getComputedStyle(cur).position === "fixed") return true;
    }
    return false;
  }

  function findTiles() {
    const known = new Set(Object.keys(prices));
    if (!known.size) return [];
    const byName = nameRarityMap();
    const counts = countMap();
    const tiles = new Map();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const el = n.parentElement;
      if (!el || el.closest("#wmq-root, #wmq-stats, .wmq-badge, .wmq-toast")) continue;
      const key = norm(n.nodeValue);
      if (!known.has(key) || !(key in counts)) continue;
      if (inModal(el)) continue;
      let cur = el;
      let tile = null;
      for (let i = 0; i < 8 && cur && cur.parentElement; i++, cur = cur.parentElement) {
        if (cur.parentElement.children.length >= 3 && cur.querySelector("img")) {
          tile = cur;
          break;
        }
      }
      if (tile && !tiles.has(tile)) {
        const entry = prices[key];
        const code = tileCode(tile, entry, byName[key]);
        const count = counts[`${key}|${code}`] || counts[key] || 1;
        tiles.set(tile, { price: entryPrice(entry, code), prev: entry.prev?.[code], ts: entry.ts, count });
      }
    }
    const all = [...tiles.entries()].filter(([, v]) => Number.isFinite(v.price));
    return all.filter(([t]) => !all.some(([o]) => o !== t && t.contains(o)));
  }

  function clearDecorations() {
    document.querySelectorAll(".wmq-badge").forEach((b) => b.remove());
    document.querySelectorAll(".wmq-hot").forEach((t) => t.classList.remove("wmq-hot"));
    document.querySelectorAll("[data-wmq-order]").forEach((t) => {
      t.style.order = "";
      delete t.dataset.wmqOrder;
    });
  }

  function decorate() {
    const tiles = ownPage() ? findTiles() : [];
    visibleTiles = tiles.length;
    if (!tiles.length) clearDecorations();
    const tileSet = new Set(tiles.map(([t]) => t));
    document.querySelectorAll(".wmq-badge").forEach((b) => {
      if (!tileSet.has(b.parentElement)) b.remove();
    });
    document.querySelectorAll(".wmq-hot").forEach((t) => {
      if (!tileSet.has(t)) t.classList.remove("wmq-hot");
    });
    for (const [tile, v] of tiles) {
      if (getComputedStyle(tile).position === "static") tile.style.position = "relative";
      tile.classList.toggle("wmq-hot", settings.highlight > 0 && v.price >= settings.highlight);

      let b = tile.querySelector(":scope > .wmq-badge:not(.wmq-dup)");
      if (!settings.badges) b?.remove();
      else {
        if (!b) {
          b = document.createElement("div");
          b.className = "wmq-badge";
          tile.appendChild(b);
        }
        const trend = v.prev == null || v.prev === v.price ? "" : v.price > v.prev ? "up" : "down";
        const txt = `⌀ ${fmtP(v.price)}${trend ? (trend === "up" ? " ▲" : " ▼") : ""}`;
        if (b.textContent !== txt) b.textContent = txt;
        b.classList.toggle("up", trend === "up");
        b.classList.toggle("down", trend === "down");
        b.classList.toggle("old", Date.now() - v.ts > OLD_PRICE_MS);
        b.title =
          `Moyenne marché relevée le ${new Date(v.ts).toLocaleString("fr-FR")}` +
          (trend ? ` — avant : ${fmt(v.prev)}` : "") +
          (v.count > 1 ? ` — tu en as ${v.count}` : "");
      }

      let d = tile.querySelector(":scope > .wmq-badge.wmq-dup");
      if (v.count > 1 && settings.dupBadges) {
        if (!d) {
          d = document.createElement("div");
          d.className = "wmq-badge wmq-dup";
          tile.appendChild(d);
        }
        const dt = `×${v.count}`;
        if (d.textContent !== dt) d.textContent = dt;
        d.title = `Tu possèdes ${v.count} exemplaires`;
      } else if (d) d.remove();
    }
    applyPageSort(tiles);
    placeStatsChip();
    updateUI();
  }

  function applyPageSort(tiles) {
    const on = view.scope === "page" && view.sort !== "off";
    for (const parent of new Set(tiles.map(([t]) => t.parentElement))) {
      const priced = new Map(tiles.filter(([t]) => t.parentElement === parent));
      for (const child of parent.children) {
        if (on) {
          const v = priced.get(child);
          child.style.order = String(v ? (view.sort === "desc" ? -v.price : v.price) : 1e9);
          child.dataset.wmqOrder = "1";
        } else if (child.dataset.wmqOrder) {
          child.style.order = "";
          delete child.dataset.wmqOrder;
        }
      }
    }
  }

  function ownedRanking(includeUnpriced = false) {
    const rows = new Map();
    for (const info of Object.values(ids)) {
      const p = priceOf(prices, info.name, info.rarity);
      if (!Number.isFinite(p) && !includeUnpriced) continue;
      const key = `${info.name}|${info.rarity}`;
      const n = Number(info.count) || 1;
      const prev = rows.get(key);
      if (prev) {
        prev.count += n;
        prev.tags = unionTags(prev.tags, info.tags);
      } else rows.set(key, { name: info.name, rarity: info.rarity, price: p, count: n, tags: unionTags([], info.tags) });
    }
    return [...rows.values()].sort((a, b) => (Number.isFinite(b.price) ? b.price : -1) - (Number.isFinite(a.price) ? a.price : -1));
  }

  function computeStats() {
    const rows = ownedRanking(true);
    const priced = rows.filter((r) => Number.isFinite(r.price));
    const totalCards = rows.reduce((t, r) => t + r.count, 0);
    const pricedCards = priced.reduce((t, r) => t + r.count, 0);
    const total = priced.reduce((t, r) => t + r.price * r.count, 0);
    const dupValue = priced.reduce((t, r) => t + r.price * (r.count - 1), 0);
    const mean = pricedCards ? total / pricedCards : 0;
    const asc = [...priced].sort((a, b) => a.price - b.price);
    const valueAt = (k) => {
      let cum = 0;
      for (const r of asc) {
        cum += r.count;
        if (k < cum) return r.price;
      }
      return 0;
    };
    const median = pricedCards ? (valueAt(Math.floor((pricedCards - 1) / 2)) + valueAt(Math.ceil((pricedCards - 1) / 2))) / 2 : 0;
    const byRarity = {};
    for (const r of rows) {
      const b = byRarity[r.rarity || "?"] || (byRarity[r.rarity || "?"] = { cards: 0, value: 0, priced: 0 });
      b.cards += r.count;
      if (Number.isFinite(r.price)) {
        b.value += r.price * r.count;
        b.priced += r.count;
      }
    }
    return {
      unique: rows.length, pricedUnique: priced.length, totalCards, pricedCards,
      total, mean, median, dupValue, top: priced[0] || null,
      byRarity: Object.entries(byRarity).sort((a, b) => b[1].value - a[1].value),
    };
  }

  let statsCache = null;
  let statsTs = 0;
  function getStats(force) {
    if (force || !statsCache || Date.now() - statsTs > 800) {
      statsCache = computeStats();
      statsTs = Date.now();
    }
    return statsCache;
  }

  function valueDelta(total) {
    const day = Object.keys(hist).filter((d) => d < today()).sort().pop();
    return day ? { diff: Math.round(total) - hist[day], day } : null;
  }

  function exportCsv() {
    const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
    const lines = [["Nom", "Rareté", "Quantité", "Prix moyen", "Valeur", "Étiquettes"].map(q).join(";")];
    for (const r of ownedRanking(true)) {
      const p = Number.isFinite(r.price) ? r.price : "";
      lines.push([q(r.name), q(r.rarity), r.count, p, p === "" ? "" : p * r.count, q(r.tags.join(", "))].join(";"));
    }
    const a = h("a", { href: URL.createObjectURL(new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv" })), download: `wiki-masters-collection-${today()}.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === "on") for (const [ev, fn] of Object.entries(v)) e.addEventListener(ev, fn);
      else if (k in e) e[k] = v;
      else e.setAttribute(k, v);
    }
    e.append(...kids.filter((x) => x != null && x !== false));
    return e;
  }

  let chipParts = null;
  function placeStatsChip() {
    let chip = document.getElementById("wmq-stats");
    if (chip && !chipParts) {
      chip.remove();
      chip = null;
    }
    const st = getStats();
    if (!ownPage() || !st.pricedUnique) return chip?.remove();
    const heading = [...document.querySelectorAll("h1, h2")].find((hd) => {
      if (hd.closest("nav, aside, #wmq-root")) return false;
      const own = [...hd.childNodes].filter((n) => n !== chip).map((n) => n.textContent).join("");
      return /^collection$/i.test(norm(own));
    });
    if (!heading) return;
    if (!chip) {
      const stat = (label) => {
        const v = h("b");
        return { box: h("span", { className: "wmq-st" }, h("small", null, label), v), set: (t) => v.textContent !== t && (v.textContent = t) };
      };
      chipParts = { total: stat("Valeur du compte"), mean: stat("Moyenne / carte"), med: stat("Médiane"), cov: stat("Cartes avec prix") };
      chip = h("span", { id: "wmq-stats", on: { click: () => openTab("stats") } }, ...Object.values(chipParts).map((p) => p.box));
    }
    if (chip.parentElement !== heading) heading.appendChild(chip);
    chipParts.total.set(`≈ ${fmtC(st.total)}`);
    chipParts.mean.set(fmtC(st.mean));
    chipParts.med.set(fmtC(st.median));
    const partial = st.pricedUnique < st.unique;
    chipParts.cov.box.style.display = partial ? "" : "none";
    chipParts.cov.set(`${fmtC(st.pricedUnique)} / ${fmtC(st.unique)}`);
    chip.title =
      "Estimation d'après les prix moyens du marché.\nMoyenne : total ÷ nombre de cartes. Médiane : la moitié de tes cartes vaut moins.\n" +
      (partial ? `Seulement ${st.pricedUnique} cartes sur ${st.unique} ont un prix : lance le scan pour compléter.\n` : "") +
      "Clique pour voir le détail.";
  }

  let root, panel, fab, valueEl, deltaEl, statusEl, meterEl, btnScan, btnAll, btnMissing, tabsEl, bodyEl, listEl;
  const TABS = [["vue", "Vue"], ["top", "Top prix"], ["dup", "Doublons"], ["stats", "Stats"], ["tag", "Étiqueter"], ["opts", "Réglages"]];

  function setCollapsed(v) {
    collapsed = v;
    chrome.storage.local.set({ [K.collapsed]: v });
    updateUI();
    if (!v) renderBody();
  }
  function openTab(id) {
    tab = id;
    setCollapsed(false);
  }

  function buildUI() {
    if (root) return;
    const fav = document.querySelector('link[rel~="icon"]')?.href;
    const letter = h("span", null, "W");
    fab = h("button", { className: "wmq-fab", on: { click: () => setCollapsed(!collapsed) } }, letter);
    if (fav) {
      const img = h("img", { src: fav, alt: "" });
      img.addEventListener("load", () => letter.remove());
      img.addEventListener("error", () => img.remove());
      fab.append(img);
    }

    valueEl = h("b", { className: "wmq-value" });
    deltaEl = h("span", { className: "wmq-delta" });
    statusEl = h("div", { className: "wmq-status", role: "status" });
    meterEl = h("div", { className: "wmq-meter" }, h("i"));
    btnScan = h("button", {
      className: "wmq-btn primary",
      title: "Relève le prix des cartes jamais vérifiées (Alt+Maj+S)",
      on: { click: toggleScan },
    });
    btnMissing = h("button", {
      className: "wmq-btn",
      title: "Redemande le prix des cartes qui n'en ont pas, celles de la page affichée en premier",
      on: { click: () => scanAll("missing") },
    }, "Prix manquants");
    btnAll = h("button", {
      className: "wmq-btn",
      title: "Relit ta collection et redemande les prix de plus de 10 min",
      on: { click: () => scanAll("all") },
    }, "Tout rafraîchir");
    tabsEl = h("div", { className: "wmq-tabs", role: "tablist" });
    for (const [id, label] of TABS) {
      tabsEl.append(h("button", { role: "tab", "data-tab": id, on: { click: () => { tab = id; listQuery = ""; updateUI(); renderBody(); } } }, label));
    }
    bodyEl = h("div", { className: "wmq-body" });
    panel = h("section", { className: "wmq-panel", "aria-label": "Wiki Masters QoL" },
      h("header", null,
        h("div", { className: "wmq-head" },
          h("small", null, "Valeur du compte"),
          h("div", null, valueEl, deltaEl)),
        h("button", { className: "wmq-x", title: "Replier (Alt+Maj+Q)", "aria-label": "Replier", on: { click: () => setCollapsed(true) } }, "✕")),
      statusEl, meterEl,
      h("div", { className: "wmq-actions" }, btnScan, btnMissing, btnAll),
      tabsEl, bodyEl);
    root = h("div", { id: "wmq-root" }, panel, fab);
    document.body.appendChild(root);
    renderBody();
  }

  function toggleScan() {
    if (scanning) {
      stopRequested = true;
      flushPrices();
      flushChecked();
    } else scanAll("new");
  }

  function setProgress(text, pct = null) {
    progress = { text, pct };
    updateUI();
  }

  function updateUI() {
    buildUI();
    root.classList.toggle("collapsed", collapsed);
    root.classList.toggle("left", settings.left);
    fab.classList.toggle("busy", scanning);
    fab.classList.toggle("view", globalActive(view));
    fab.title = collapsed ? "Ouvrir Wiki Masters QoL (Alt+Maj+Q)" : "Replier";
    fab.setAttribute("aria-expanded", String(!collapsed));

    const st = getStats();
    valueEl.textContent = st.pricedUnique ? `≈ ${fmtC(st.total)}` : "—";
    const d = st.pricedUnique ? valueDelta(st.total) : null;
    deltaEl.textContent = d && d.diff ? `${d.diff > 0 ? "▲" : "▼"} ${fmtC(Math.abs(d.diff))}` : "";
    deltaEl.className = `wmq-delta ${d && d.diff < 0 ? "down" : "up"}`;
    if (d) deltaEl.title = `Depuis le relevé du ${new Date(d.day).toLocaleDateString("fr-FR")}`;

    statusEl.textContent =
      progress.text ||
      `${fmt(st.unique)} cartes · ${fmt(st.pricedUnique)} avec prix` + (ownPage() ? ` · ${visibleTiles} à l'écran` : "");
    meterEl.style.display = scanning && progress.pct != null ? "" : "none";
    meterEl.firstChild.style.width = `${Math.round((progress.pct || 0) * 100)}%`;
    btnScan.textContent = scanning ? "Arrêter" : "Scanner les nouvelles";
    btnScan.classList.toggle("stop", scanning);
    btnAll.disabled = scanning;
    btnMissing.disabled = scanning;
    if (!scanning) {
      const missing = Math.max(0, st.unique - st.pricedUnique);
      btnMissing.textContent = missing ? `Prix manquants (${fmtC(missing)})` : "Prix manquants";
    }
    for (const b of tabsEl.children) {
      const on = b.dataset.tab === tab;
      b.classList.toggle("on", on);
      b.setAttribute("aria-selected", String(on));
    }
  }

  function seg(options, current, onPick, disabled) {
    return h("div", { className: "wmq-seg" }, ...options.map(([val, label, title]) =>
      h("button", { className: val === current ? "on" : "", "aria-pressed": String(val === current), disabled: !!disabled, title: title || "", on: { click: () => onPick(val) } }, label)));
  }
  const field = (label, ...kids) => h("div", { className: "wmq-field" }, h("small", null, label), ...kids);

  function renderBody() {
    if (!bodyEl || collapsed) return;
    listEl = null;
    if (tab === "vue") return bodyEl.replaceChildren(...buildVue());
    if (tab === "stats") return bodyEl.replaceChildren(buildEstimate(getStats(true)));
    if (tab === "opts") return bodyEl.replaceChildren(...buildOpts());
    if (tab === "tag") return bodyEl.replaceChildren(...buildTag());
    listEl = h("ol", { className: "wmq-list" });
    const search = h("input", {
      type: "search", className: "wmq-search", placeholder: "Filtrer par nom…", value: listQuery, "aria-label": "Filtrer par nom",
      on: { input: (e) => { listQuery = e.target.value; fillList(); } },
    });
    const infos = Object.values(ids);
    const allTags = unionTags([], infos.flatMap((i) => i.tags || []));
    if (listTag && listTag !== NO_TAG && !allTags.includes(listTag)) listTag = "";
    const tagSel = h("select", { className: "wmq-search", "aria-label": "Filtrer par étiquette", on: { change: (e) => { listTag = e.target.value; fillList(); } } },
      h("option", { value: "", selected: !listTag }, "Toutes les étiquettes"),
      h("option", { value: NO_TAG, selected: listTag === NO_TAG }, "Sans étiquette"),
      ...allTags.map((t) => h("option", { value: t, selected: t === listTag }, t)));
    const chips = h("div", { className: "wmq-chips" }, ...RARITIES.map((r) =>
      h("button", {
        className: `wmq-rar${listRar.includes(r) ? " on" : ""}`, "data-r": r, "aria-pressed": String(listRar.includes(r)),
        on: { click: (e) => {
          listRar = RARITIES.filter((x) => (x === r) !== listRar.includes(x));
          e.currentTarget.classList.toggle("on", listRar.includes(r));
          e.currentTarget.setAttribute("aria-pressed", String(listRar.includes(r)));
          fillList();
        } },
      }, r)));
    const noTags = infos.length && !infos.some((i) => Array.isArray(i.tags));
    bodyEl.replaceChildren(search, tagSel, chips,
      noTags && h("p", { className: "wmq-note warn" }, "Étiquettes pas encore chargées : clique sur « Relire les étiquettes » dans l'onglet Étiqueter."),
      h("div", { className: "wmq-list-head" }), listEl);
    fillList();
  }

  const listFiltered = () => !!listTag || listRar.length > 0;
  const listFilter = (r) =>
    (!listRar.length || listRar.includes(r.rarity)) && (!listTag || (listTag === NO_TAG ? !r.tags.length : r.tags.includes(listTag)));

  function buildVue() {
    const v = draft || view;
    const all = v.scope === "all";
    const out = [
      field("Trier par prix", seg([["off", "Ordre du site"], ["desc", "Plus chères ▼"], ["asc", "Moins chères ▲"]], v.sort, (sort) => setView({ sort }))),
      field("Sur", seg([
        ["all", "Toute la collection", "Le site affiche tes vraies cartes dans le nouvel ordre, toutes pages confondues"],
        ["page", "Page affichée", "Réordonne seulement les cartes déjà à l'écran, sans rechargement"],
      ], v.scope, (scope) => setView({ scope }))),
      field("Raretés (toute la collection)", h("div", { className: "wmq-chips" }, ...RARITIES.map((r) =>
        h("button", {
          className: `wmq-rar${v.rar.includes(r) ? " on" : ""}`, "data-r": r, "aria-pressed": String(v.rar.includes(r)), disabled: !all,
          on: { click: () => setView({ rar: RARITIES.filter((x) => (x === r) !== v.rar.includes(x)) }) },
        }, r)),
        h("button", { className: `wmq-rar dup${v.dup ? " on" : ""}`, "aria-pressed": String(v.dup), disabled: !all, on: { click: () => setView({ dup: !v.dup }) } }, "Doublons ×2+"))),
    ];
    if (draft) {
      out.push(h("div", { className: "wmq-apply" },
        h("button", { className: "wmq-btn primary", on: { click: () => commitView(draft, true) } }, ownPage() ? "Appliquer (recharge la page)" : "Appliquer"),
        h("button", { className: "wmq-btn", on: { click: () => { draft = null; renderBody(); } } }, "Annuler")));
    } else if (globalActive(view)) {
      out.push(h("div", { className: "wmq-apply" },
        h("span", { className: "wmq-pill" }, "Vue globale active"),
        h("button", { className: "wmq-btn", on: { click: () => commitView({ sort: "off", scope: "all", rar: [], dup: false }, true) } }, "Revenir à l'ordre du site")));
    }
    if (raw.list.length) {
      const missing = missingFromList().length;
      out.push(h("p", { className: "wmq-note" }, `Liste lue : ${fmt(raw.list.length)} / ${fmt(raw.total || 0)} cartes${missing ? ` · ${fmt(missing)} du classement absentes` : ""}`));
    }
    if (viewNote) out.push(h("p", { className: "wmq-note warn" }, viewNote));
    if (!Object.keys(prices).length) out.push(h("p", { className: "wmq-note" }, "Aucun prix pour l'instant : clique sur « Scanner les nouvelles »."));
    else if (!ownPage()) out.push(h("p", { className: "wmq-note" }, "Badges et tri ne s'affichent que sur ta page Collection."));
    return out;
  }

  function fillList() {
    if (!listEl) return;
    const dupMode = tab === "dup";
    const all = ownedRanking(dupMode).filter((r) => (!dupMode || r.count > 1) && listFilter(r));
    const q = norm(listQuery);
    const rows = q ? all.filter((r) => norm(r.name).includes(q)) : all;
    const head = listEl.previousSibling;
    if (dupMode) {
      const extras = all.reduce((t, r) => t + (r.count - 1), 0);
      const surplus = all.reduce((t, r) => t + (Number.isFinite(r.price) ? r.price * (r.count - 1) : 0), 0);
      head.textContent = `${fmt(all.length)} cartes en double · ${fmt(extras)} en trop · ≈ ${fmtC(surplus)}`;
    } else head.textContent = `${fmt(all.length)} cartes avec prix` + (listFiltered() ? " (filtrées)" : ` sur ${fmt(Object.keys(ids).length)}`);
    const keep = bodyEl.scrollTop;
    if (!rows.length) {
      listEl.replaceChildren(h("li", { className: "wmq-empty" },
        q || listFiltered() ? "Aucune carte ne correspond." : dupMode ? "Aucun doublon détecté. Clique sur « Tout rafraîchir » pour relire ta collection." : "Aucun prix pour l'instant : clique sur « Scanner les nouvelles »."));
      return;
    }
    const MAX = 100;
    listEl.replaceChildren(...rows.slice(0, MAX).map((r, i) =>
      h("li", null,
        h("span", { className: "wmq-rank" }, String(i + 1)),
        h("span", { className: "wmq-rar on", "data-r": r.rarity }, r.rarity || "?"),
        h("span", { className: "wmq-name", title: r.name }, r.name),
        r.count > 1 && h("span", { className: "wmq-x2" }, `×${r.count}`),
        h("span", { className: "wmq-price" }, Number.isFinite(r.price) ? fmt(r.price) : "—"))));
    if (rows.length > MAX) listEl.append(h("li", { className: "wmq-empty" }, `+ ${fmt(rows.length - MAX)} autres : affine avec le filtre ou exporte en CSV (Réglages).`));
    bodyEl.scrollTop = keep;
  }

  function buildEstimate(st) {
    const wrap = h("div", { className: "wmq-est" });
    if (!st.pricedUnique) {
      wrap.append(h("p", { className: "wmq-note" }, "Aucun prix pour l'instant : clique sur « Scanner les nouvelles »."));
      return wrap;
    }
    const card = (label, value, hint, tip) => h("div", { className: "wmq-est-card", title: tip || hint }, h("small", null, label), h("b", null, value), h("em", null, hint));
    wrap.append(h("div", { className: "wmq-est-grid" },
      card("Moyenne", fmtC(st.mean), "par carte", "Moyenne par carte : valeur totale ÷ nombre de cartes avec prix"),
      card("Médiane", fmtC(st.median), "50 % en dessous", "Médiane : la moitié de tes cartes vaut moins que ce prix, l'autre moitié vaut plus"),
      card("Plus chère", st.top ? fmtC(st.top.price) : "—", st.top ? st.top.name : "")));

    const days = Object.keys(hist).sort();
    if (days.length > 1) {
      const vals = days.map((d) => hist[d]);
      const min = Math.min(...vals);
      const span = Math.max(...vals) - min || 1;
      const pts = vals.map((v, i) => `${((i / (vals.length - 1)) * 100).toFixed(1)},${(30 - ((v - min) / span) * 28).toFixed(1)}`).join(" ");
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 100 32");
      svg.setAttribute("preserveAspectRatio", "none");
      const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
      line.setAttribute("points", pts);
      svg.append(line);
      wrap.append(field(`Valeur du compte · ${days.length} relevés depuis le ${new Date(days[0]).toLocaleDateString("fr-FR")}`, h("div", { className: "wmq-spark" }, svg)));
    }

    const pct = st.unique ? Math.round((st.pricedUnique / st.unique) * 100) : 0;
    const fill = h("i");
    fill.style.width = `${pct}%`;
    wrap.append(field("Couverture des prix", h("div", { className: "wmq-meter" }, fill),
      h("p", { className: "wmq-note" }, `${fmt(st.pricedUnique)} cartes sur ${fmt(st.unique)} ont un prix (${pct} %)` + (pct < 100 ? ". Les autres comptent 0 : lance le scan pour compléter." : "."))));

    const facts = h("div", { className: "wmq-est-facts" });
    const fact = (l, v) => facts.append(h("span", null, l), h("b", null, v));
    fact("Exemplaires possédés", fmt(st.totalCards));
    fact("Cartes différentes", fmt(st.unique));
    if (st.dupValue > 0) fact("Valeur des doublons", `≈ ${fmtC(st.dupValue)}`);
    wrap.append(facts);

    const table = h("div", { className: "wmq-est-table" }, ...["Rareté", "Exemplaires", "Valeur", "Moyenne"].map((t) => h("small", null, t)));
    for (const [rar, b] of st.byRarity.slice(0, 8)) {
      table.append(
        h("span", { className: "wmq-rar on", "data-r": rar }, rar),
        h("span", null, fmt(b.cards)),
        h("span", null, b.value ? fmtC(b.value) : "—"),
        h("span", null, b.priced ? fmtC(b.value / b.priced) : "—"));
    }
    wrap.append(table);
    return wrap;
  }

  function buildOpts() {
    const toggle = (key, label, hint) =>
      h("label", { className: "wmq-toggle", title: hint || "" },
        h("input", { type: "checkbox", checked: !!settings[key], on: { change: (e) => { settings[key] = e.target.checked; saveSettings(); refreshUI(); } } }),
        h("span", null, label));
    return [
      toggle("badges", "Badge de prix sur les cartes"),
      toggle("dupBadges", "Badge ×N sur les doublons"),
      toggle("compact", "Prix abrégés (12 k au lieu de 12 000)"),
      toggle("gentle", "Scan doux", "Deux fois moins de requêtes en parallèle : plus lent, moins de refus du serveur"),
      h("label", { className: "wmq-toggle", title: "Nombre maximum de prix demandés par « Scanner les nouvelles » ou « Prix manquants ». Vide = pas de limite." },
        h("span", null, "Cartes max par scan"),
        h("input", {
          type: "number", min: "0", step: "100", className: "wmq-num", value: settings.scanCap || "", placeholder: "illimité", "aria-label": "Nombre maximum de cartes par scan",
          on: { change: (e) => { settings.scanCap = Math.max(0, Math.floor(Number(e.target.value)) || 0); saveSettings(); } },
        })),
      toggle("left", "Panneau à gauche"),
      h("label", { className: "wmq-toggle" },
        h("span", null, "Surligner les cartes à partir de"),
        h("input", {
          type: "number", min: "0", step: "100", className: "wmq-num", value: settings.highlight || "", placeholder: "prix", "aria-label": "Prix à partir duquel surligner une carte",
          on: { change: (e) => { settings.highlight = Math.max(0, Number(e.target.value) || 0); saveSettings(); refreshUI(); } },
        })),
      buildLimits(),
      h("div", { className: "wmq-apply" },
        h("button", { className: "wmq-btn", title: "Toutes tes cartes avec quantité, prix et valeur", on: { click: exportCsv } }, "Exporter en CSV"),
        h("button", { className: "wmq-btn danger", title: "Efface les prix mémorisés", on: { click: clearPrices } }, "Effacer les prix")),
      h("p", { className: "wmq-note" }, "Raccourcis : Alt+Maj+S lance ou arrête le scan · Alt+Maj+Q ouvre ou replie ce panneau."),
    ];
  }

  function buildLimits() {
    const kids = [h("small", null, "Limites du serveur (apprises)")];
    const all = limitsData.blocks || [];
    for (const kind of ["pages", "prices"]) {
      const blocks = blocksOf(kind);
      const lim = curLimits(kind);
      const rate = learnedRate(lim);
      const pause = learnedPause(blocks);
      let text;
      if (!blocks.length) text = "aucun blocage rencontré pour l'instant.";
      else if (!rate) text = `${blocks.length} blocage${blocks.length > 1 ? "s" : ""} observé${blocks.length > 1 ? "s" : ""} sur ${MIN_BLOCKS} nécessaires avant d'appliquer un rythme (un seul blocage peut venir de ta navigation sur le site).`;
      else {
        const last = blocks[blocks.length - 1];
        text =
          `${blocks.length} blocage${blocks.length > 1 ? "s" : ""} (dernier le ${new Date(last.at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}). ` +
          `Rythme gardé ≈ ${fmt(Math.round(rate * 60))} requêtes/min` +
          (lim[60000] ? ` (max ${fmt(lim[60000])}/min, ${fmt(lim[900000] || 0)}/15 min)` : "") + "." +
          (pause ? ` Blocage ≈ ${fmtDur(pause / 1000)}.` : "") +
          (kind === "prices" ? ` 1 000 cartes ≈ ${scanEstimate("prices", 1000)}.` : ` 500 pages ≈ ${scanEstimate("pages", 500)}.`);
      }
      kids.push(h("p", { className: "wmq-note" }, h("b", null, `${KIND_LABELS[kind]} : `), text));
    }
    if (!all.some((b) => b?.kind)) {
      kids.push(h("p", { className: "wmq-note" }, `À chaque refus du serveur, l'extension note combien de requêtes ont été faites juste avant et combien de temps dure le blocage, séparément pour les pages et pour les prix. Après ${MIN_BLOCKS} blocages, elle se cale sur la valeur médiane et ralentit d'elle-même sous cette limite.`));
    } else {
      kids.push(h("div", { className: "wmq-apply" },
        h("button", { className: "wmq-btn", title: "Efface les limites apprises : l'extension repartira à pleine vitesse", disabled: scanning, on: { click: forgetLimits } }, "Oublier les limites")));
    }
    return h("div", { className: "wmq-field" }, ...kids);
  }

  function forgetLimits() {
    if (scanning || !confirm("Oublier les limites apprises ? Le prochain scan repartira à pleine vitesse jusqu'au prochain blocage.")) return;
    limitsData = { blocks: [] };
    chrome.storage.local.remove(K.limits);
    renderBody();
  }

  function clearPrices() {
    if (scanning || !confirm("Effacer tous les prix mémorisés ?")) return;
    prices = {};
    checked = {};
    clearTimeout(saveTimer);
    saveTimer = null;
    chrome.storage.local.remove([K.prices, K.checked]);
    refreshUI();
  }

  const TAG_CHUNK = 500;
  const NEW_TAG = "__new__";
  const PARAM_LABELS = { rarity: "Rareté", untagged: "Sans étiquette", sort: "Tri", tag_id: "Étiquette", q: "Recherche" };
  let tagForm = { tagId: "", newName: "Poubelle", from: 1, to: 0, onlyUntagged: true, keepStarred: true, keepShiny: true };
  let siteFilter = null;
  let tagInfo = null;
  let tagInfoLoading = false;
  let sbConf = null;

  function noteSiteQuery(url, data) {
    const query = siteQuery(url);
    const len = Array.isArray(data?.collection) ? data.collection.length : 0;
    const size = Math.max(siteFilter?.query === query ? siteFilter.size : 0, len, 1);
    const changed = siteFilter?.query !== query;
    siteFilter = { query, size: len ? size : siteFilter?.size || 50 };
    if (!changed) return;
    tagInfo = null;
    tagForm.from = 1;
    tagForm.to = 0;
    if (tab === "tag" && !collapsed && !scanning && !bodyEl?.contains(document.activeElement)) renderBody();
  }

  async function supabaseConf() {
    if (sbConf) return sbConf;
    const urls = new Set([...document.scripts].map((s) => s.src).filter(Boolean));
    for (const e of performance.getEntriesByType("resource")) urls.add(e.name);
    for (const u of urls) {
      try {
        const x = new URL(u);
        if (!/\.js$/i.test(x.pathname) || !/(^|\.)wiki-masters\.com$/i.test(x.hostname)) continue;
        const found = findSupabase(await (await fetch(u)).text());
        if (found) return (sbConf = found);
      } catch (_) {}
    }
    throw new Error("configuration Supabase introuvable dans les scripts du site");
  }

  function session() {
    const s = parseSession(document.cookie);
    if (!s?.access_token || !s.user?.id) throw new Error("session introuvable, recharge la page ou reconnecte-toi");
    if (s.expires_at && s.expires_at * 1000 < Date.now() + 30000) throw new Error("session expirée, recharge la page puis relance");
    return s;
  }

  async function sbFetch(path, init = {}) {
    const { url, key } = await supabaseConf();
    const s = session();
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(`${url}/rest/v1/${path}`, {
        ...init,
        headers: { apikey: key, Authorization: `Bearer ${s.access_token}`, "Content-Type": "application/json", ...init.headers },
      });
      if ((res.status === 429 || res.status >= 500) && attempt < 4) {
        await sleep(2000 * attempt);
        continue;
      }
      return res;
    }
  }

  async function httpError(res, what) {
    if (res.status === 401) return new Error(`${what} : session expirée (HTTP 401), recharge la page puis relance`);
    let msg = "";
    try {
      const j = await res.json();
      msg = j.message || j.error || "";
    } catch (_) {}
    return new Error(`${what} impossible (HTTP ${res.status})${msg ? ` : ${msg}` : ""}`);
  }

  async function collectionStats(query) {
    const res = await fetch(`/api/my-collection/stats?${query || "sort=rarity"}`, { credentials: "same-origin" });
    if (!res.ok) throw await httpError(res, "Comptage");
    return res.json();
  }

  async function loadTagInfo(force) {
    const query = siteFilter?.query ?? null;
    if (tagInfoLoading || (!force && tagInfo && tagInfo.query === query && Date.now() - tagInfo.ts < 60000)) return;
    tagInfoLoading = true;
    try {
      const st = await collectionStats(query);
      const tags = (Array.isArray(st?.tagOptions) ? st.tagOptions : []).slice().sort((a, b) => a.name.localeCompare(b.name, "fr"));
      tagInfo = { ts: Date.now(), query, total: query == null ? null : Number(st?.total) || 0, tags };
      if (!tagForm.tagId || (tagForm.tagId !== NEW_TAG && !tags.some((t) => t.id === tagForm.tagId))) {
        tagForm.tagId = tags.find((t) => norm(t.name) === "poubelle")?.id || NEW_TAG;
      }
    } catch (e) {
      tagInfo = { ts: Date.now(), query, total: null, tags: tagInfo?.tags || [], error: `Comptage impossible : ${e.message}` };
    } finally {
      tagInfoLoading = false;
    }
    if (tab === "tag" && !collapsed && !scanning && !bodyEl?.contains(document.activeElement)) renderBody();
  }

  function describeQuery(query, tags) {
    const parts = [];
    for (const [k, v] of new URLSearchParams(query)) {
      if (k === "untagged") {
        if (v === "1" || v === "true") parts.push("Sans étiquette");
        continue;
      }
      const shown = k === "tag_id" ? tags.find((t) => t.id === v)?.name || "?" : k === "q" ? `« ${v} »` : v;
      parts.push(`${PARAM_LABELS[k] || k} ${shown}`);
    }
    return parts.join(" · ") || "aucun filtre";
  }

  async function ensureTag(name, known, uid) {
    const match = (list) => list.find((t) => (t.name || "").trim().toLowerCase() === name.toLowerCase());
    const hit = match(known);
    if (hit) return hit;
    const res = await sbFetch("tags?select=*", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ user_id: uid, name, color: "#6b7280" }),
    });
    if (res.ok) return (await res.json())[0];
    if (res.status === 409) {
      const again = await sbFetch(`tags?select=*&user_id=eq.${encodeURIComponent(uid)}`);
      const t = again.ok && match(await again.json());
      if (t) return t;
    }
    throw await httpError(res, "Création de l'étiquette");
  }

  async function insertLinks(rows) {
    const res = await sbFetch("user_card_tags", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(rows) });
    if (res.ok) return rows.length;
    if (res.status === 409 && rows.length > 1) {
      const mid = rows.length >> 1;
      return (await insertLinks(rows.slice(0, mid))) + (await insertLinks(rows.slice(mid)));
    }
    if (res.status === 409) return 0;
    throw await httpError(res, "Étiquetage");
  }

  function chosenTag() {
    if (tagForm.tagId && tagForm.tagId !== NEW_TAG) {
      const t = tagInfo?.tags.find((x) => x.id === tagForm.tagId);
      return t ? { name: t.name, existing: t } : null;
    }
    const name = tagForm.newName.trim();
    return name && name.length <= 48 ? { name, existing: null } : null;
  }

  const tagOptionsOf = (st) => (Array.isArray(st?.tagOptions) ? st.tagOptions : tagInfo?.tags || []);

  const pageCount = (total, size) => Math.max(0, Math.ceil((total || 0) / (size || 50)));

  async function runTagging() {
    if (scanning) return;
    if (!siteFilter) return toast("Ouvre ta page Collection et règle les filtres du site d'abord.", true);
    const choice = chosenTag();
    if (!choice) return toast("Choisis une étiquette (nom de 1 à 48 caractères).", true);
    const { query, size } = siteFilter;
    scanning = true;
    stopRequested = false;
    refusals = 0;
    pauseUntil = 0;
    okStreak = 0;
    refusalReason = "";
    let reason = "";
    const abort = (r) => {
      reason = reason || r;
    };
    const shouldStop = () => stopRequested || !!reason;
    let done = 0;
    renderBody();
    try {
      const s = session();
      await supabaseConf();
      setProgress("Comptage des cartes du filtre…");
      const st = await collectionStats(query);
      const total = Number(st?.total) || 0;
      const pages = pageCount(total, size);
      if (!pages) return toast("Aucune carte avec ce filtre.", false);
      const from = Math.min(Math.max(1, Math.floor(tagForm.from) || 1), pages);
      const to = Math.min(Math.max(from, Math.floor(tagForm.to) || pages), pages);
      const approx = Math.min(total - (from - 1) * size, (to - from + 1) * size);
      const skips = [tagForm.onlyUntagged && "déjà étiquetées", tagForm.keepStarred && "favoris ★", tagForm.keepShiny && "shiny"].filter(Boolean);
      const msg =
        `Ajouter l'étiquette « ${choice.name} »${choice.existing ? "" : " (nouvelle)"} aux cartes des pages ${from} à ${to} sur ${pages} (≈ ${fmt(approx)} cartes) ?\n` +
        `Filtre du site : ${describeQuery(query, tagOptionsOf(st))}` +
        (skips.length ? `\nCartes ignorées : ${skips.join(", ")}.` : "");
      if (!confirm(msg)) return;

      const wanted = Array.from({ length: to - from + 1 }, (_, i) => from - 1 + i);
      const results = new Map();
      let next = 0;
      const worker = async () => {
        while (!shouldStop() && next < wanted.length) {
          const p = wanted[next++];
          const d = await fetchCollectionPage(p, 0, abort, shouldStop, query);
          if (!d) return;
          results.set(p, Array.isArray(d.collection) ? d.collection : []);
          setProgress(`Lecture des pages ${from} à ${to}… ${fmt(results.size)}/${fmt(wanted.length)}`, results.size / wanted.length);
          await sleep(PAGE_DELAY_MS);
        }
      };
      await Promise.all(Array.from({ length: settings.gentle ? 2 : PAGE_CONCURRENCY }, worker));
      if (shouldStop()) return toast(reason ? `Étiquetage annulé : ${reason}. Aucune carte modifiée.` : "Étiquetage arrêté. Aucune carte modifiée.", !!reason);

      setProgress(`Étiquette « ${choice.name} »…`);
      const tag = choice.existing || (await ensureTag(choice.name, tagOptionsOf(st), s.user.id));
      const targets = new Map();
      for (const it of [...results.values()].flat()) {
        if (!it?.id) continue;
        const has = Array.isArray(it.tags) ? it.tags : [];
        if (tagForm.onlyUntagged && has.length) continue;
        if (has.some((t) => t?.id === tag.id)) continue;
        if (tagForm.keepStarred && it.starred) continue;
        if (tagForm.keepShiny && it.is_shiny) continue;
        targets.set(it.id, it);
      }
      if (!targets.size) return toast("Aucune carte à étiqueter sur ces pages après filtrage.", false);

      const rows = [...targets.keys()].map((id) => ({ user_card_id: id, tag_id: tag.id }));
      let i = 0;
      for (; i < rows.length && !stopRequested; i += TAG_CHUNK) {
        setProgress(`Étiquetage « ${tag.name} »… ${fmt(i)}/${fmt(rows.length)}`, i / rows.length);
        done += await insertLinks(rows.slice(i, i + TAG_CHUNK));
        await sleep(300);
      }
      const stopped = i < rows.length;
      for (const { user_card_id } of rows.slice(0, Math.min(i, rows.length))) {
        const cid = targets.get(user_card_id)?.card?.id;
        if (cid && ids[cid]) ids[cid].tags = unionTags(ids[cid].tags, [tag.name]);
      }
      saveIds();
      const tagged = new Set(rows.slice(0, Math.min(i, rows.length)).map((r) => r.user_card_id));
      let rawDirty = false;
      for (const it of raw.list) {
        if (!tagged.has(it?.id)) continue;
        it.tags = [...(Array.isArray(it.tags) ? it.tags : []), { id: tag.id, name: tag.name, color: tag.color }];
        rawDirty = true;
      }
      if (rawDirty) chrome.storage.local.set({ [K.raw]: raw });
      toast(`${fmt(done)} cartes étiquetées « ${tag.name} »${stopped ? ` sur ${fmt(rows.length)} (arrêté)` : ""}. Recharge la page pour les voir.`, false);
    } catch (e) {
      toast(`Étiquetage interrompu${done ? ` après ${fmt(done)} cartes` : ""} : ${e.message}`, true);
    } finally {
      closeBlock();
      scanning = false;
      stopRequested = false;
      setProgress("");
      tagInfo = null;
      renderBody();
    }
  }

  async function refreshTagsList() {
    const ok = await scanAll("list");
    toast(ok ? `Étiquettes à jour pour ${fmt(Object.keys(ids).length)} cartes (prix conservés).` : "Lecture de la liste incomplète : relance plus tard.", !ok);
    if (tab === "tag") renderBody();
  }

  function buildTag() {
    loadTagInfo(false);
    const tags = tagInfo?.tags || [];
    const out = [];
    const busy = scanning;

    if (!siteFilter) {
      out.push(h("p", { className: "wmq-note warn" }, "Ouvre ta page Collection et règle les filtres du site (rareté, « Sans étiquette », tri…). L'extension étiquettera les pages de ce filtre."));
    } else {
      const pages = tagInfo?.query === siteFilter.query ? pageCount(tagInfo.total, siteFilter.size) : null;
      const desc = describeQuery(siteFilter.query, tags);
      out.push(field("Filtre du site", h("p", { className: "wmq-note" },
        desc + (pages != null ? ` — ${fmt(tagInfo.total)} cartes, ${fmt(pages)} pages` : " — comptage…"))));
      if (globalActive(view)) out.push(h("p", { className: "wmq-note warn" }, "La vue globale de l'extension est active : les pages affichées peuvent différer. Reviens à l'ordre du site dans l'onglet Vue."));

      const select = h("select", { className: "wmq-search", disabled: busy, "aria-label": "Étiquette", on: { change: (e) => { tagForm.tagId = e.target.value; renderBody(); } } },
        ...tags.map((t) => h("option", { value: t.id, selected: t.id === tagForm.tagId }, `${t.name}${Number.isFinite(t.cardCount) ? ` (${fmt(t.cardCount)})` : ""}`)),
        h("option", { value: NEW_TAG, selected: tagForm.tagId === NEW_TAG }, "+ Nouvelle étiquette…"));
      const tagField = [select];
      if (tagForm.tagId === NEW_TAG) {
        tagField.push(h("input", {
          type: "text", className: "wmq-search", value: tagForm.newName, maxLength: 48, placeholder: "Nom de la nouvelle étiquette", disabled: busy, "aria-label": "Nom de la nouvelle étiquette",
          on: { input: (e) => { tagForm.newName = e.target.value; } },
        }));
      }
      out.push(field("Étiquette", ...tagField));

      const num = (key, placeholder, label) => h("input", {
        type: "number", min: "1", step: "1", className: "wmq-num", value: tagForm[key] || "", placeholder, disabled: busy, "aria-label": label,
        on: { input: (e) => { tagForm[key] = Math.max(0, Math.floor(Number(e.target.value)) || 0); } },
      });
      out.push(field("Pages (numéros du site)",
        h("div", { className: "wmq-range" },
          h("span", null, "De"), num("from", "1", "Première page"),
          h("span", null, "à"), num("to", pages ? String(pages) : "fin", "Dernière page"),
          pages != null && h("span", { className: "wmq-note" }, `sur ${fmt(pages)}`))));

      const opt = (key, label, hint) =>
        h("label", { className: "wmq-toggle", title: hint || "" },
          h("input", { type: "checkbox", checked: tagForm[key], disabled: busy, on: { change: (e) => { tagForm[key] = e.target.checked; } } }),
          h("span", null, label));
      out.push(
        opt("onlyUntagged", "Seulement les cartes sans étiquette"),
        opt("keepStarred", "Ignorer les favoris ★"),
        opt("keepShiny", "Ignorer les shiny", "Version brillante d'une carte, quelle que soit sa rareté"));

      out.push(h("div", { className: "wmq-apply" },
        h("button", { className: "wmq-btn primary", disabled: busy || !chosenTag(), on: { click: runTagging } }, busy ? "En cours…" : "Étiqueter ces pages"),
        h("button", { className: "wmq-btn", disabled: busy || tagInfoLoading, title: "Recompter les cartes du filtre", on: { click: () => { tagInfo = null; loadTagInfo(true); renderBody(); } } }, "Recompter"),
        h("button", { className: "wmq-btn", disabled: busy, title: "Relit seulement la liste de tes cartes (1 requête par page de 50), sans toucher aux prix", on: { click: refreshTagsList } }, "Relire les étiquettes")));
      out.push(h("p", { className: "wmq-note" }, "Avec « Sans étiquette » actif sur le site, les cartes étiquetées sortent du filtre : les pages suivantes remontent. Relancer « 1 à 20 » prendra donc les 20 pages d'après."));
    }
    if (tagInfo?.error) out.push(h("p", { className: "wmq-note warn" }, tagInfo.error));
    return out;
  }

  function toast(text, isError) {
    const t = h("div", { className: "wmq-toast" + (isError ? " err" : ""), role: isError ? "alert" : "status", title: "Cliquer pour fermer" }, text);
    t.addEventListener("click", () => t.remove());
    document.body.appendChild(t);
    setTimeout(() => t.remove(), isError ? 20000 : 8000);
  }

  let timer = null;
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      scanAuctionPanel();
      refreshUI();
    }, 400);
  }

  let uiTimer = null;
  function scheduleUI() {
    if (uiTimer) return;
    uiTimer = setTimeout(() => {
      uiTimer = null;
      refreshUI();
    }, 1000);
  }

  function refreshUI() {
    decorate();
    if (collapsed) return;
    if (tab === "top" || tab === "dup") fillList();
    else if (tab === "stats") renderBody();
  }

  document.addEventListener("keydown", (e) => {
    if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return;
    if (e.code === "KeyS") toggleScan();
    else if (e.code === "KeyQ") setCollapsed(!collapsed);
    else return;
    e.preventDefault();
  });

  chrome.storage.local.get(Object.values(K), (r) => {
    collapsed = !!r[K.collapsed];
    prices = r[K.prices] || {};
    checked = r[K.checked] || {};
    idsFullTs = r[K.idsTs] || 0;
    ids = r[K.ids] || {};
    hist = r[K.hist] || {};
    limitsData = r[K.limits]?.blocks ? r[K.limits] : { blocks: [] };
    if (r[K.raw]?.list) raw = r[K.raw];
    view = { ...view, ...r[K.view] };
    settings = { ...settings, ...r[K.settings] };
    for (const e of Object.values(prices)) {
      if (!e.byRarity) {
        e.byRarity = e.avg != null ? { [firstLetter(e.rarity) || "?"]: e.avg } : {};
        delete e.avg;
        delete e.rarity;
      }
    }
    chrome.storage.local.remove(["wmq_card_meta", "wmq_sort"]);
    syncFlag();

    const isOurs = (n) => {
      const el = n && n.nodeType === 1 ? n : n?.parentElement;
      return !!el?.closest?.("#wmq-root, #wmq-stats, .wmq-toast, .wmq-badge");
    };
    const flushNow = () => {
      if (Object.keys(prices).length) chrome.storage.local.set({ [K.prices]: prices });
      if (Object.keys(checked).length) chrome.storage.local.set({ [K.checked]: checked });
    };
    window.addEventListener("pagehide", flushNow);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flushNow();
    });

    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== "local") return;
      if (ch[K.prices]) prices = ch[K.prices].newValue ? mergePrices(ch[K.prices].newValue, prices) : {};
      if (ch[K.ids]?.newValue) ids = ch[K.ids].newValue;
      if (ch[K.checked]) checked = ch[K.checked].newValue ? maxMerge(ch[K.checked].newValue, checked) : {};
      if (ch[K.idsTs]) idsFullTs = ch[K.idsTs].newValue || 0;
      if (ch[K.raw]?.newValue) raw = ch[K.raw].newValue;
      if (ch[K.hist]?.newValue) hist = ch[K.hist].newValue;
      if (ch[K.limits]) limitsData = ch[K.limits].newValue?.blocks ? ch[K.limits].newValue : { blocks: [] };
      if (ch[K.view]?.newValue) view = ch[K.view].newValue;
      if (ch[K.settings]?.newValue) settings = ch[K.settings].newValue;
      if (ch[K.collapsed]) collapsed = !!ch[K.collapsed].newValue;
      if (ch[K.view] || ch[K.settings] || ch[K.collapsed]) {
        updateUI();
        if (tab !== "opts" && tab !== "tag") renderBody();
      }
      if (ch[K.prices] || ch[K.ids] || ch[K.settings]) scheduleUI();
    });

    new MutationObserver((recs) => {
      const foreign = recs.some((rec) => {
        if (isOurs(rec.target)) return false;
        const nodes = [...rec.addedNodes, ...rec.removedNodes];
        return !(nodes.length && nodes.every(isOurs));
      });
      if (foreign) schedule();
    }).observe(document.body, { childList: true, subtree: true });
    schedule();
  });
})();
