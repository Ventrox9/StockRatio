/* CryptoRatio – Krypto-Analyse.
   Kennzahlen (Trend, RSI, Momentum, Volatilität …) berechnet stockratio/crypto.py alle 2 Stunden
   (Branch "crypto-data"); Kurse lädt die Seite selbst live:
     Binance (data-api.binance.vision)  alle 15 s  – Kurs + 24 h für alle Coins mit USDT-Paar
     CoinGecko                           alle 2 Min. – Kurse, Marktkap., Volumen für alle Coins
     alternative.me                      Fear & Greed Index
   RSI und Trend werden mit dem Live-Kurs weitergerechnet. */
'use strict';

/* ---------------------------------------------------------------- basics */

const $ = (sel) => document.querySelector(sel);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const NA = '<span class="na">–</span>';
const nf = (d) => new Intl.NumberFormat('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const NF = [nf(0), nf(1), nf(2), nf(3), nf(4), nf(5), nf(6)];
const MOBILE = window.matchMedia('(max-width: 760px)');
const isMobile = () => MOBILE.matches;

const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } },
};

function repoInfo() {
  const gh = location.hostname.endsWith('.github.io');
  const owner = gh ? location.hostname.split('.')[0] : 'Ventrox9';
  const repo = gh ? (location.pathname.split('/')[1] || 'StockRatio') : 'StockRatio';
  return { owner, repo };
}

const CG = 'https://api.coingecko.com/api/v3';
const BN = 'https://data-api.binance.vision/api/v3';
const FNG = 'https://api.alternative.me/fng/?limit=31';

async function getJson(url, timeout = 15000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(url, { signal: ctl.signal, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally { clearTimeout(timer); }
}

/* ---------------------------------------------------------------- state */

const UI_KEY = 'cryptoratio.ui.v1';
const FAV_KEY = 'cryptoratio.favs';
const UI = Object.assign({ chip: 'all', sort: 'mcap', showAll: false, cur: 'USD', range: '1d', shown: 50 },
  store.get(UI_KEY, {}), { shown: 50 });
const saveUi = () => store.set(UI_KEY, { chip: UI.chip, sort: UI.sort, showAll: UI.showAll, cur: UI.cur, range: UI.range });
let FAVS = new Set(store.get(FAV_KEY, ['bitcoin', 'ethereum', 'solana', 'ripple']));
const saveFavs = () => store.set(FAV_KEY, [...FAVS]);

const S = {
  coins: [], byId: {}, core: ['bitcoin', 'ethereum', 'solana', 'ripple'],
  metaT: null, altSeason: null, altN: null,
  global: null, fng: null, eur: null, // EUR per USD
  liveT: null, bnT: null, cgT: null, error: null,
};

/* ---------------------------------------------------------------- formatting */

function priceDigits(v) {
  const a = Math.abs(v);
  if (a >= 1000) return 0;
  if (a >= 1) return 2;
  if (a >= 0.01) return 4;
  if (a === 0) return 2;
  return Math.min(6, Math.max(4, 1 - Math.floor(Math.log10(a)) + 2));
}
const fx = () => (UI.cur === 'EUR' && isNum(S.eur) ? S.eur : 1);
const curSym = () => (UI.cur === 'EUR' && isNum(S.eur) ? '€' : '$');
function money(usd, digits) {
  if (!isNum(usd)) return NA;
  const v = usd * fx();
  const d = digits ?? priceDigits(v);
  if (Math.abs(v) < 1e-6 && v !== 0) return `${v.toExponential(2).replace('.', ',')} ${curSym()}`;
  return `${NF[d].format(v)} ${curSym()}`;
}
function big(usd) {
  if (!isNum(usd)) return NA;
  const v = usd * fx();
  const a = Math.abs(v);
  if (a >= 1e12) return `${NF[2].format(v / 1e12)} Bio. ${curSym()}`;
  if (a >= 1e9) return `${NF[a >= 1e11 ? 0 : 1].format(v / 1e9)} Mrd. ${curSym()}`;
  if (a >= 1e6) return `${NF[0].format(v / 1e6)} Mio. ${curSym()}`;
  return `${NF[0].format(v)} ${curSym()}`;
}
function pct(v, d = 1, signed = true, colored = true) {
  if (!isNum(v)) return NA;
  if (Math.abs(v) * 10 ** (d + 2) < 0.5) v = 0;
  const txt = (signed && v > 0 ? '+' : '') + NF[d].format(v * 100) + ' %';
  if (!colored) return txt;
  return `<span class="${v > 0 ? 'up' : v < 0 ? 'down' : ''}">${txt}</span>`;
}
const pctP = (v, d = 1) => pct(isNum(v) ? v / 100 : null, d); // CoinGecko percentages
function supplyNum(v) {
  if (!isNum(v)) return NA;
  if (v >= 1e9) return `${NF[2].format(v / 1e9)} Mrd.`;
  if (v >= 1e6) return `${NF[2].format(v / 1e6)} Mio.`;
  return NF[0].format(v);
}
const timeFmt = (d) => d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const dateFmt = (iso) => (iso ? new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '–');

/* ---------------------------------------------------------------- derived values (live) */

function rsiNow(c) {
  const st = c.rsiS;
  if (!st || !isNum(c.px)) return c.rsi ?? null;
  const ch = c.px - st.c, n = st.n;
  const g = (st.g * (n - 1) + Math.max(ch, 0)) / n;
  const l = (st.l * (n - 1) + Math.max(-ch, 0)) / n;
  return l === 0 ? 100 : Math.round((100 - 100 / (1 + g / l)) * 10) / 10;
}
// same rule as trend() in stockratio/crypto.py
function trendOf(c) {
  if (!isNum(c.px) || !isNum(c.ma200)) return null;
  const m50 = isNum(c.ma50) ? c.ma50 : c.px;
  if (c.px >= c.ma200) return m50 >= c.ma200 ? 'up' : 'recovery';
  return m50 < c.ma200 ? 'down' : 'weak';
}
const TRENDS = {
  up: ['Aufwärtstrend', 't-up', '↗'],
  recovery: ['Erholung', 't-rec', '↗'],
  weak: ['Schwächephase', 't-weak', '↘'],
  down: ['Abwärtstrend', 't-down', '↘'],
};
// Krypto-Score: 70 % short-term momentum rank + 30 % trend – the combination tested in rank_test()
// (stockratio/crypto_analysis.py, same formula as SCORE_TREND in crypto.py)
const TREND_POINTS = { up: 1, recovery: 0.7, weak: 0.3, down: 0 };
const SCORE_TREND = 0.3;
const cryptoScore = (c) => (isNum(c.mom) && c.trendL && !c.flag
  ? Math.round((1 - SCORE_TREND) * c.mom + SCORE_TREND * 100 * TREND_POINTS[c.trendL]) : null);
const SCORE_LABELS = [[75, 'Kaufkandidat', 'strong'], [60, 'Positiv', 'pos'], [40, 'Neutral', 'neu'], [25, 'Negativ', 'neg'], [0, 'Meiden', 'avoid']];
const scoreLabel = (v) => SCORE_LABELS.find(([min]) => v >= min) || SCORE_LABELS[SCORE_LABELS.length - 1];
function scorePill(v, withLabel = false) {
  if (!isNum(v)) return NA;
  const [, label, cls] = scoreLabel(v);
  return `<span class="cs cs-${cls}" title="Krypto-Score ${v} – ${label}">${v}${withLabel ? ` <small>${label}</small>` : ''}</span>`;
}
function scoreRing(v) {
  if (!isNum(v)) return '';
  const [, label, cls] = scoreLabel(v);
  return `<div class="cr-ring" title="Krypto-Score: ${label}"><div class="ring" style="--p:${v};--c:var(--s-${cls})"><b>${v}</b></div><small class="cs-txt cs-${cls}">${label}</small></div>`;
}

function derive(c) {
  c.rsiL = rsiNow(c);
  c.trendL = trendOf(c) || c.trend || null;
  c.dMa200 = isNum(c.px) && isNum(c.ma200) ? c.px / c.ma200 - 1 : null;
  c.dMa50 = isNum(c.px) && isNum(c.ma50) ? c.px / c.ma50 - 1 : null;
  const ath = Math.max(c.ath || 0, c.px || 0);
  c.dAth = isNum(c.px) && ath ? c.px / ath - 1 : null;
  c.score = cryptoScore(c);
}
const trendBadge = (t, short = false) => {
  if (!t || !TRENDS[t]) return `<span class="trend t-na">${short ? '–' : 'Trend unbekannt'}</span>`;
  const [label, cls, arrow] = TRENDS[t];
  return `<span class="trend ${cls}" title="${label}">${arrow} ${short ? label.replace('Aufwärtstrend', 'Aufwärts').replace('Abwärtstrend', 'Abwärts').replace('Schwächephase', 'Schwäche') : label}</span>`;
};
function rsiBadge(v) {
  if (!isNum(v)) return NA;
  const cls = v < 30 ? 'rsi-low' : v > 70 ? 'rsi-high' : '';
  return `<span class="rsi ${cls}" title="${v < 30 ? 'überverkauft' : v > 70 ? 'überkauft' : 'neutral'}">${NF[0].format(v)}</span>`;
}
function momBadge(v) {
  if (!isNum(v)) return NA;
  const cls = v >= 70 ? 'm-hi' : v <= 30 ? 'm-lo' : 'm-mid';
  return `<span class="mom ${cls}">${NF[0].format(v)}</span>`;
}

/* ---------------------------------------------------------------- data loading */

// without coins.json: recognise stablecoins and wrapped tokens from name/symbol and price behaviour
function guessFlag(c) {
  const name = (c.n || '').toLowerCase();
  if (/wrapped|bridged|staked |liquid staking/.test(name)) return 'wrapped';
  const calm = [c.c24, c.c7, c.c30].every((v) => !isNum(v) || Math.abs(v) < 3);
  if (calm && (/usd|eur|dai|xau|gold|paxg/i.test(c.sym || '') || /usd|dollar|euro|gold/.test(name))) return 'stable';
  return null;
}
function mapMarket(m) {
  const spark = ((m.sparkline_in_7d || {}).price || []).filter((_, i) => i % 4 === 0);
  return {
    spark: spark.length ? spark : undefined,
    id: m.id, sym: (m.symbol || '').toUpperCase(), n: m.name, img: m.image, rank: m.market_cap_rank,
    px: m.current_price, mcap: m.market_cap, fdv: m.fully_diluted_valuation, vol: m.total_volume,
    circ: m.circulating_supply, supply: m.total_supply, max: m.max_supply, ath: m.ath,
    athD: (m.ath_date || '').slice(0, 10) || null,
    c1h: m.price_change_percentage_1h_in_currency,
    c24: m.price_change_percentage_24h_in_currency ?? m.price_change_percentage_24h,
    c7: m.price_change_percentage_7d_in_currency, c30: m.price_change_percentage_30d_in_currency,
    c1y: m.price_change_percentage_1y_in_currency,
  };
}
const MARKETS_URL = (spark = false) => `${CG}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1`
  + `&sparkline=${spark}&price_change_percentage=1h,24h,7d,30d,1y`;

async function loadMetrics() {
  const { owner, repo } = repoInfo();
  const urls = [`https://raw.githubusercontent.com/${owner}/${repo}/crypto-data/coins.json?t=${Math.floor(Date.now() / 300000)}`];
  if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') urls.unshift('data/coins.json');
  for (const url of urls) {
    try {
      const data = await getJson(url, 20000);
      if (data && Array.isArray(data.coins) && data.coins.length) return data;
    } catch { /* next */ }
  }
  return null;
}

async function init() {
  bindTheme();
  bindUi();
  renderAll();
  const metricsP = loadMetrics();
  // sparklines from CoinGecko only when the 2-hourly metrics are missing
  const [metrics, markets] = await Promise.allSettled([metricsP,
    metricsP.then((d) => getJson(MARKETS_URL(!d)))]);
  const data = metrics.status === 'fulfilled' ? metrics.value : null;
  if (data) {
    S.coins = data.coins;
    S.metaT = data.t;
    S.core = data.core || S.core;
    S.altSeason = data.altSeason;
    S.altN = data.altN;
    S.market = data.market || {};
  }
  if (markets.status === 'fulfilled' && Array.isArray(markets.value)) {
    mergeMarkets(markets.value, !data);
    S.cgT = Date.now();
  }
  if (!S.coins.length) {
    // CoinGecko limit reached and no coins.json: at least the big four from Binance
    S.coins = CORE_FALLBACK.map(([id, sym, n]) => ({ id, sym, n, src: `${sym}USDT` }));
    S.limited = true;
    setTimeout(refreshMarkets, 30000);
  }
  S.byId = Object.fromEntries(S.coins.map((c) => [c.id, c]));
  S.coins.forEach(derive);
  renderAll();
  openFromHash();
  await discoverPairs();
  refreshBinance();
  if (!S.metaT) localMetrics(S.core.map((id) => S.byId[id]).filter(Boolean));
  loadGlobal();
  loadFng();
  setInterval(() => { if (!document.hidden) refreshBinance(); }, 15000);
  setInterval(() => { if (!document.hidden) refreshMarkets(); }, 120000);
  setInterval(() => { if (!document.hidden) loadGlobal(); }, 300000);
  setInterval(() => { if (!document.hidden) loadFng(); }, 1800000);
  setInterval(async () => { // new metrics from the 2-hourly workflow
    const fresh = await loadMetrics();
    if (fresh && fresh.t !== S.metaT) applyMetrics(fresh);
  }, 900000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    refreshBinance();
    if (Date.now() - (S.cgT || 0) > 120000) refreshMarkets();
  });
}

function applyMetrics(data) {
  const keep = ['px', 'c24', 'mcap', 'vol', 'pxT'];
  data.coins.forEach((c) => {
    const old = S.byId[c.id];
    if (old) keep.forEach((k) => { if (old[k] != null && (k !== 'px' || old.pxT)) c[k] = old[k]; });
  });
  S.coins = data.coins;
  S.byId = Object.fromEntries(S.coins.map((c) => [c.id, c]));
  S.metaT = data.t;
  S.altSeason = data.altSeason;
  S.altN = data.altN;
  S.market = data.market || {};
  S.coins.forEach(derive);
  renderAll();
}

// CoinGecko markets: fresh market data for every coin; without coins.json it is the only source
function mergeMarkets(list, createAll) {
  if (createAll) {
    S.coins = list.map(mapMarket).map((c) => {
      const flag = guessFlag(c);
      return flag ? { ...c, flag } : c;
    });
    return;
  }
  const byId = Object.fromEntries(S.coins.map((c) => [c.id, c]));
  for (const m of list) {
    const c = byId[m.id];
    if (!c) continue;
    const f = mapMarket(m);
    for (const k of ['mcap', 'fdv', 'vol', 'circ', 'supply', 'max', 'ath', 'athD', 'rank', 'c1h', 'c7', 'c30', 'c1y']) {
      if (f[k] != null) c[k] = f[k];
    }
    // Binance is fresher – CoinGecko only for coins without a Binance pair
    if (!c.bn && isNum(f.px)) {
      c.px = f.px;
      if (f.c24 != null) c.c24 = f.c24;
      c.pxT = m.last_updated ? Date.parse(m.last_updated) : Date.now();
    }
  }
}

// coins.json missing (workflow not run yet): same indicators as stockratio/crypto.py, computed in the browser
// from Binance daily candles – only for the big coins to stay within the rate limits
async function localMetrics(coins) {
  await Promise.all(coins.filter(pairOf).map(async (c) => {
    try {
      const rows = await getJson(`${BN}/klines?symbol=${pairOf(c)}&interval=1d&limit=1000`);
      const closes = rows.slice(0, -1).map((r) => +r[4]); // completed days only
      const n = closes.length;
      if (n < 30) return;
      const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
      if (n >= 50) c.ma50 = avg(closes.slice(-50));
      if (n >= 200) c.ma200 = avg(closes.slice(-200));
      let g = 0, l = 0;
      for (let i = 1; i <= 14; i++) { const d = closes[i] - closes[i - 1]; g += Math.max(d, 0) / 14; l += Math.max(-d, 0) / 14; }
      for (let i = 15; i < n; i++) { const d = closes[i] - closes[i - 1]; g = (g * 13 + Math.max(d, 0)) / 14; l = (l * 13 + Math.max(-d, 0)) / 14; }
      c.rsiS = { g, l, c: closes[n - 1], n: 14 };
      const ret = (d) => (n > d ? (c.px || closes[n - 1]) / closes[n - 1 - d] - 1 : undefined);
      c.r30 = ret(30); c.r90 = ret(90); c.r180 = ret(180);
      const lr = closes.slice(-31).map((v, i, a) => (i ? Math.log(v / a[i - 1]) : null)).slice(1);
      const m = avg(lr);
      c.vol30 = Math.sqrt(lr.reduce((x, v) => x + (v - m) ** 2, 0) / (lr.length - 1)) * Math.sqrt(365);
      const year = closes.slice(-365);
      c.hi1y = Math.max(...year); c.lo1y = Math.min(...year);
      c.days = n;
      // Binance-only mode: performance and all-time high from the same candles
      const pctRet = (d) => (isNum(ret(d)) ? ret(d) * 100 : undefined);
      if (!isNum(c.c7)) c.c7 = pctRet(7);
      if (!isNum(c.c30)) c.c30 = pctRet(30);
      if (!isNum(c.c1y)) c.c1y = pctRet(365);
      if (!isNum(c.ath)) c.ath = Math.max(...rows.map((r) => +r[2]));
      if (!c.spark) c.spark = closes.slice(-7);
      derive(c);
    } catch { /* stays without indicators */ }
  }));
  const btc = S.byId.bitcoin;
  for (const c of coins) {
    for (const d of [30, 90]) {
      if (btc && isNum(c[`r${d}`]) && isNum(btc[`r${d}`])) c[`rb${d}`] = (1 + c[`r${d}`]) / (1 + btc[`r${d}`]) - 1;
    }
  }
  renderAll(true);
}

async function refreshMarkets() {
  try {
    const list = await getJson(MARKETS_URL(!S.metaT && !S.coins.some((c) => c.spark)));
    if (!Array.isArray(list)) return;
    const first = !S.coins.length || S.limited;
    if (S.limited) { S.coins = []; S.limited = false; }
    mergeMarkets(list, first);
    if (first) { // nothing could be loaded at the start – set up like init()
      S.error = null;
      S.byId = Object.fromEntries(S.coins.map((c) => [c.id, c]));
      S.coins.forEach(derive);
      discoverPairs().then(() => {
        refreshBinance();
        if (!S.metaT) localMetrics(S.core.map((id) => S.byId[id]).filter(Boolean));
      });
    }
    if (!S.byId || !Object.keys(S.byId).length) S.byId = Object.fromEntries(S.coins.map((c) => [c.id, c]));
    S.cgT = Date.now();
    S.coins.forEach(derive);
    renderAll(true);
  } catch { /* rate limit – next round */ }
}

const CORE_FALLBACK = [['bitcoin', 'BTC', 'Bitcoin', 1], ['ethereum', 'ETH', 'Ethereum'], ['solana', 'SOL', 'Solana'], ['ripple', 'XRP', 'XRP']];

const pairOf = (c) => {
  const p = c.src && !c.src.startsWith('yahoo:') ? c.src : c.pairG;
  return p && /^[A-Z0-9]+USDT$/.test(p) ? p : null;
};

// coins without a known Binance pair (no coins.json yet, or new in the top 250): look the symbol up once
async function discoverPairs() {
  const todo = S.coins.filter((c) => !pairOf(c) && !(c.src || '').startsWith('yahoo:') && isNum(c.px) && /^[A-Z0-9]+$/.test(c.sym || ''));
  if (!todo.length) return;
  try {
    const all = await getJson(`${BN}/ticker/price`, 15000);
    const px = Object.fromEntries(all.map((t) => [t.symbol, +t.price]));
    for (const c of todo) {
      const p = px[`${c.sym}USDT`];
      // same symbol, different coin? only accept a price close to CoinGecko's
      if (p > 0 && Math.abs(p / c.px - 1) < 0.05) c.pairG = `${c.sym}USDT`;
    }
  } catch { /* CoinGecko prices only */ }
}

async function refreshBinance() {
  const coins = S.coins.filter(pairOf);
  if (!coins.length) return;
  const pairs = [...new Set(coins.map(pairOf)), 'EURUSDT']; // EURUSDT: exchange rate for the € view
  try {
    const parts = [];
    for (let i = 0; i < pairs.length; i += 100) parts.push(pairs.slice(i, i + 100));
    const res = await Promise.all(parts.map((p) =>
      getJson(`${BN}/ticker/24hr?type=MINI&symbols=${encodeURIComponent(JSON.stringify(p))}`, 10000)));
    const tick = {};
    res.flat().forEach((t) => { tick[t.symbol] = t; });
    if (tick.EURUSDT && +tick.EURUSDT.lastPrice > 0) {
      const first = !isNum(S.eur);
      S.eur = 1 / +tick.EURUSDT.lastPrice;
      if (first) updateCurBtn();
    }
    for (const c of coins) {
      const t = tick[pairOf(c)];
      if (!t) continue;
      const px = +t.lastPrice, open = +t.openPrice;
      // symbol clashes / delisted pairs: ignore prices far away from CoinGecko's
      if (!(px > 0) || (isNum(c.px) && !c.bn && Math.abs(px / c.px - 1) > 0.25)) continue;
      c.px = px;
      if (open > 0) c.c24 = (px / open - 1) * 100;
      c.pxT = +t.closeTime || Date.now();
      c.bn = true;
      derive(c);
    }
    S.bnT = Date.now();
    renderAll(true);
  } catch { /* next round */ }
}

async function loadGlobal(retry = true) {
  try {
    const g = await getJson(`${CG}/global`);
    S.global = g && g.data;
    S.globalErr = false;
  } catch {
    // CoinGecko's free limit (shared by everyone behind the same IP) – try again in a minute
    S.globalErr = !S.global;
    if (retry) setTimeout(() => loadGlobal(false), 60000);
  }
  renderMarket();
}

async function loadFng() {
  try {
    const d = await getJson(FNG);
    S.fng = (d.data || []).map((x) => ({ v: +x.value, label: x.value_classification, t: +x.timestamp }));
    renderMarket();
  } catch { /* keep last */ }
}

/* ---------------------------------------------------------------- rendering: header & market */

const FNG_DE = {
  'Extreme Fear': 'Extreme Angst', Fear: 'Angst', Neutral: 'Neutral', Greed: 'Gier', 'Extreme Greed': 'Extreme Gier',
};
const fngClass = (v) => (v < 25 ? 'f-xfear' : v < 45 ? 'f-fear' : v <= 55 ? 'f-neu' : v <= 75 ? 'f-greed' : 'f-xgreed');

function renderMeta() {
  const live = S.bnT || S.cgT;
  const parts = [];
  if (live) parts.push(`Kurse live · <b>${timeFmt(new Date(live))}</b>`);
  if (S.metaT) parts.push(`Kennzahlen ${new Date(S.metaT).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`);
  if (S.limited) parts.push('CoinGecko gerade nicht erreichbar – nur die großen 4');
  const txt = parts.join(' · ') || (S.error ? 'Keine Daten' : 'Lade Kurse …');
  $('#meta').innerHTML = txt;
  $('#metaMob').innerHTML = live ? `Live · ${timeFmt(new Date(live))}` : txt;
}

function miniLine(vals, w = 120, h = 34, cls = '') {
  const v = (vals || []).filter(isNum);
  if (v.length < 2) return '';
  const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
  const pts = v.map((p, i) => `${((i / (v.length - 1)) * w).toFixed(1)},${(h - 2 - ((p - lo) / span) * (h - 4)).toFixed(1)}`).join(' ');
  const up = v[v.length - 1] >= v[0];
  return `<svg class="spark ${cls}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <polyline points="${pts}" fill="none" stroke="${up ? 'var(--pos)' : 'var(--neg)'}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`;
}

function breadth() {
  const real = S.coins.filter((c) => !c.flag && isNum(c.dMa200)).slice(0, 100);
  if (real.length < 20) return null;
  return { share: real.filter((c) => c.dMa200 > 0).length / real.length, n: real.length };
}

function renderMarket() {
  const box = $('#market');
  const g = S.global;
  const tiles = [];
  if (g) {
    const mc = g.total_market_cap && g.total_market_cap.usd;
    tiles.push(`<div class="cr-tile"><small>Gesamter Kryptomarkt</small><b>${big(mc)}</b>
      <span>${pct((g.market_cap_change_percentage_24h_usd || 0) / 100, 1)} in 24 h</span></div>`);
    const p = g.market_cap_percentage || {};
    tiles.push(`<div class="cr-tile"><small>Bitcoin-Dominanz</small><b>${NF[1].format(p.btc || 0)} %</b>
      <span class="muted">Ethereum ${NF[1].format(p.eth || 0)} %</span></div>`);
  } else if (S.globalErr && S.coins.length > 50) {
    // CoinGecko throttled: approximation from the 250 largest coins
    const list = S.coins.filter((c) => isNum(c.mcap));
    const total = list.reduce((a, c) => a + c.mcap, 0);
    const prev = list.reduce((a, c) => a + (isNum(c.c24) ? c.mcap / (1 + c.c24 / 100) : c.mcap), 0);
    const share = (id) => ((S.byId[id] || {}).mcap || 0) / total * 100;
    tiles.push(`<div class="cr-tile"><small>Kryptomarkt (Top ${list.length})</small><b>${big(total)}</b>
      <span>${pct(total / prev - 1, 1)} in 24 h</span></div>`);
    tiles.push(`<div class="cr-tile"><small>Bitcoin-Dominanz (Top ${list.length})</small><b>${NF[1].format(share('bitcoin'))} %</b>
      <span class="muted">Ethereum ${NF[1].format(share('ethereum'))} %</span></div>`);
  } else {
    const st = S.globalErr ? 'gerade nicht verfügbar' : 'lädt';
    tiles.push(`<div class="cr-tile load"><small>Gesamter Kryptomarkt</small><b>…</b><span class="muted">${st}</span></div>`);
    tiles.push(`<div class="cr-tile load"><small>Bitcoin-Dominanz</small><b>…</b><span class="muted">${st}</span></div>`);
  }
  if (S.fng && S.fng.length) {
    const [now] = S.fng;
    const ago = (d) => S.fng[d] && S.fng[d].v;
    const hist = S.fng.slice().reverse().map((x) => x.v);
    tiles.push(`<div class="cr-tile fng ${fngClass(now.v)}"><small>Fear &amp; Greed Index</small>
      <b>${now.v} <em>${esc(FNG_DE[now.label] || now.label)}</em></b>
      <span class="muted">vor 7 T: ${ago(7) ?? '–'} · vor 30 T: ${ago(30) ?? '–'}</span>
      <div class="fng-bar" aria-hidden="true"><i style="left:${now.v}%"></i></div>
      ${miniLine(hist, 120, 26, 'fng-spark')}</div>`);
  } else {
    tiles.push('<div class="cr-tile load"><small>Fear &amp; Greed Index</small><b>…</b><span class="muted">lädt</span></div>');
  }
  if (isNum(S.altSeason)) {
    const v = S.altSeason;
    const lab = v >= 75 ? 'Altcoin-Saison' : v <= 25 ? 'Bitcoin-Saison' : 'Gemischt';
    tiles.push(`<div class="cr-tile"><small>Altcoin-Saison-Index</small><b>${v} <em>${lab}</em></b>
      <span class="muted">${Math.round((v / 100) * (S.altN || 50))} von ${S.altN || 50} großen Coins schlagen BTC (90 T)</span></div>`);
  }
  const cyc = (S.market || {}).btc, btcC = S.byId.bitcoin;
  if (btcC && isNum(btcC.px) && isNum(btcC.ma200)) {
    const may = btcC.px / btcC.ma200;
    const d200w = cyc && isNum(cyc.ma200w) ? btcC.px / cyc.ma200w - 1 : null;
    const pLab = btcC.may ? (btcC.may.p < 0.5 ? `günstiger als an ${winPct(1 - btcC.may.p)} der Tage` : `teurer als an ${winPct(btcC.may.p)} der Tage`) : '';
    tiles.push(`<div class="cr-tile"><small>Bitcoin-Zyklus · Mayer-Multiple</small><b>${NF[2].format(may)} <em>${may < 0.8 ? 'tief' : may > 2.4 ? 'überhitzt' : 'normal'}</em></b>
      <span class="muted">${pLab}${d200w != null ? ` · 200-Wochen-Linie ${pct(d200w, 0, true, false)}` : ''}${cyc && isNum(cyc.pi) ? ` · Pi-Cycle ${cyc.pi >= 1 ? '⚠ Top-Signal' : 'kein Top-Signal'}` : ''}</span></div>`);
  }
  const b = breadth();
  if (b) {
    const lab = b.share >= 0.6 ? 'breiter Aufwärtstrend' : b.share <= 0.3 ? 'breiter Abwärtstrend' : 'gemischt';
    tiles.push(`<div class="cr-tile"><small>Marktbreite</small><b>${NF[0].format(b.share * 100)} % <em>${lab}</em></b>
      <span class="muted">der Top ${b.n} über der 200-Tage-Linie</span></div>`);
  }
  box.innerHTML = tiles.join('');
}

/* ---------------------------------------------------------------- evidence: what worked in the past */

const yearOf = (iso) => (iso ? iso.slice(0, 4) : '–');
const SIG_NAMES = {
  rsi: ['RSI fällt unter 30', '„überverkauft“'],
  ma: ['Kurs steigt über die 200-Tage-Linie', 'Trendwende'],
  gc: ['Golden Cross', '50- über 200-Tage-Linie'],
  may: ['Mayer-Multiple unter 0,8', 'Kurs 20 % unter der 200-Tage-Linie'],
};
const winPct = (v) => (isNum(v) ? `${NF[0].format(v * 100)} %` : '–');
function verdict(win, base) {
  if (!isNum(win) || !isNum(base)) return ['', ''];
  if (win >= base + 0.03) return ['besser als ein beliebiger Tag', 'up'];
  if (win <= base - 0.03) return ['schlechter als ein beliebiger Tag', 'down'];
  return ['kein Vorteil', 'muted'];
}
function cumBars(r) {
  const rows = [['Höchster Score (stärkste 20 %)', r.cumStrong, 'strong'], ['Alle Coins', r.cumAvg, 'avg'], ['Niedrigster Score (schwächste 20 %)', r.cumWeak, 'weak']];
  const max = Math.max(...rows.map((x) => Math.abs(x[1] || 0)), 0.01);
  return `<div class="ev-bars">${rows.map(([label, v, cls]) => `<div class="ev-bar ${cls}">
      <span>${label}</span><i style="--w:${Math.max(2, (Math.abs(v || 0) / max) * 100)}%" class="${v >= 0 ? 'pos' : 'neg'}"></i><b>${pct(v, 0)}</b></div>`).join('')}</div>`;
}

function renderEvidence() {
  const box = $('#evidence');
  if (!box) return;
  const ev = (S.market || {}).evidence;
  if (!ev) {
    box.innerHTML = `<p class="muted cr-ev-wait">Die Auswertung entsteht beim nächsten Lauf des Workflows „Krypto-Kennzahlen aktualisieren“ (alle 2 Stunden).</p>`;
    return;
  }
  const cards = [];
  const rk = ev.rank || {};
  const sc = rk.score23 || rk.score;
  if (sc) {
    const full = rk.score;
    cards.push(`<article class="ev-card ev-main"><h3><span class="ev-ok">✓ bewährt</span> Krypto-Score: Momentum + Trend</h3>
      <p>Jede Woche alle Coins nach Score sortiert und eine Woche gehalten: Die 20 % mit dem höchsten Score lagen in
        <b>${winPct(sc.won)} der Wochen</b> vor den 20 % mit dem niedrigsten. Ergebnis seit ${sc.from.slice(0, 4)}:</p>
      ${cumBars(sc)}
      ${full && full !== sc ? `<p class="muted">Seit ${yearOf(full.from)}: höchster Score ${pct(full.cumStrong, 0)}, alle Coins ${pct(full.cumAvg, 0)}, niedrigster ${pct(full.cumWeak, 0)} – in ${winPct(full.won)} der Wochen vorn.</p>` : ''}
      <p class="muted ev-note">Ohne Gebühren; Coins, die heute nicht mehr unter den Top 250 sind, fehlen – die absoluten Zahlen sind deshalb zu hoch, aussagekräftig ist der Abstand zwischen stark und schwach.</p></article>`);
  }
  if (ev.bt) {
    const b = ev.bt;
    cards.push(`<article class="ev-card"><h3><span class="ev-ok">✓ bewährt</span> Trendfolge mit der 200-Tage-Linie</h3>
      <p>Nur investiert, solange der Kurs über seiner 200-Tage-Linie liegt, sonst in US-Dollar – getestet an ${b.n} Coins:</p>
      <div class="ev-nums">
        <div><b>${b.lessDD} von ${b.n}</b><small>mit kleinerem größten Verlust</small></div>
        <div><b>${b.better} von ${b.n}</b><small>mit mehr Rendite</small></div>
      </div>
      <p class="muted">Typischer größter Verlust ${pct(b.stDD, 0, false, false)} statt ${pct(b.bhDD, 0, false, false)} beim reinen Halten.
        Schützt vor den ganz großen Einbrüchen – Zickzack-Phasen kosten dafür Rendite.</p></article>`);
  }
  const sig = ev.sig || {};
  const base90 = sig.all && sig.all['90'], base365 = sig.all && sig.all['365'];
  if (base90) {
    let better = 0, total = 0;
    const rows = Object.entries(SIG_NAMES).filter(([k]) => sig[k] && sig[k]['90']).map(([k, [name, sub]]) => {
      const s90 = sig[k]['90'], s365 = sig[k]['365'];
      const [txt, cls] = verdict(s90[2], base90[2]);
      total += 1;
      if (cls === 'up') better += 1;
      return `<tr><td>${name}<small>${sub} · ${NF[0].format(s90[0])}×</small></td><td class="num">${winPct(s90[2])}</td>
        <td class="num">${s365 ? winPct(s365[2]) : '–'}</td><td class="${cls}">${txt}</td></tr>`;
    }).join('');
    const head = better === 0 ? '<span class="ev-no">✗ nicht bewährt</span>' : better < total / 2 ? '<span class="ev-mid">≈ gemischt</span>' : '<span class="ev-ok">✓ bewährt</span>';
    cards.push(`<article class="ev-card"><h3>${head} Klassische Kaufsignale</h3>
      <p>Wie oft lag ein Coin nach dem Signal im Plus? Alle Signale aller Coins zusammen:</p>
      <table class="ev-table"><thead><tr><th>Signal</th><th class="num">nach 90 T</th><th class="num">nach 1 J</th><th></th></tr></thead>
      <tbody>${rows}<tr class="base"><td>Zum Vergleich: beliebiger Tag</td><td class="num">${winPct(base90[2])}</td><td class="num">${base365 ? winPct(base365[2]) : '–'}</td><td></td></tr></tbody></table>
      <p class="muted">${better < total / 2 ? 'Höchstens kleine Vorteile – bei den meisten Coins fallen gefallene Kurse oft weiter, ein tiefer Kurs allein ist kein Kaufgrund.' : 'Diese Signale lagen häufiger im Plus als ein beliebiger Tag.'}</p></article>`);
  }
  const fng = (S.market || {}).fng;
  if (fng && fng.zones) {
    const z = fng.zones, cur = S.fng && S.fng[0] ? S.fng[0].v : null;
    const zoneOf = (v) => (v < 25 ? 'xfear' : v < 47 ? 'fear' : v < 55 ? 'neutral' : v < 76 ? 'greed' : 'xgreed');
    const names = { xfear: 'Extreme Angst', fear: 'Angst', neutral: 'Neutral', greed: 'Gier', xgreed: 'Extreme Gier' };
    const rows = Object.keys(names).filter((k) => z[k] && z[k]['90']).map((k) => `<tr class="${cur != null && zoneOf(cur) === k ? 'now' : ''}">
      <td>${names[k]}${cur != null && zoneOf(cur) === k ? ' <small>← heute</small>' : ''}</td>
      <td class="num">${winPct(z[k]['90'][3])}</td><td class="num">${pct(z[k]['90'][2], 0)}</td>
      <td class="num">${z[k]['180'] ? winPct(z[k]['180'][3]) : '–'}</td></tr>`).join('');
    const all = z.all || {};
    cards.push(`<article class="ev-card"><h3>Fear &amp; Greed: Was folgte für Bitcoin?</h3>
      <p>Bitcoin nach jeder Stimmungslage seit ${yearOf(fng.from)} (Anteil im Plus, Median):</p>
      <table class="ev-table"><thead><tr><th>Stimmung</th><th class="num">im Plus 90 T</th><th class="num">Median 90 T</th><th class="num">im Plus 180 T</th></tr></thead>
      <tbody>${rows}${all['90'] ? `<tr class="base"><td>Alle Tage</td><td class="num">${winPct(all['90'][3])}</td><td class="num">${pct(all['90'][2], 0)}</td><td class="num">${all['180'] ? winPct(all['180'][3]) : '–'}</td></tr>` : ''}</tbody></table>
      <p class="muted">${fngNote(z)}</p></article>`);
  }
  box.innerHTML = cards.join('');
}

function fngNote(z) {
  const xf = z.xfear && z.xfear['90'], all = z.all && z.all['90'];
  if (!xf || !all) return '';
  if (xf[3] < all[3] - 0.03) return '„Kaufen bei extremer Angst“ war bei Bitcoin kein verlässlicher Vorteil – extreme Angst tritt meist mitten in Abwärtstrends auf.';
  if (xf[3] > all[3] + 0.03) return 'Nach extremer Angst lag Bitcoin häufiger im Plus als an einem beliebigen Tag.';
  return 'Nach extremer Angst lag Bitcoin kaum häufiger im Plus als an einem beliebigen Tag.';
}

function equityChart(eq) {
  if (!eq || !eq.bh || eq.bh.length < 2) return '';
  const W = 320, H = 90, all = eq.bh.concat(eq.st).filter((v) => v > 0);
  const lo = Math.log(Math.min(...all)), hi = Math.log(Math.max(...all)), span = hi - lo || 1;
  const line = (arr) => arr.map((v, i) => `${i ? 'L' : 'M'}${((i / (arr.length - 1)) * W).toFixed(1)},${(H - 4 - ((Math.log(Math.max(v, 1e-9)) - lo) / span) * (H - 8)).toFixed(1)}`).join('');
  return `<svg class="ev-eq" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    <path d="${line(eq.bh)}" class="eq-bh"/><path d="${line(eq.st)}" class="eq-st"/></svg>
    <div class="cr-legend"><span><i class="l-st"></i>nur über der 200-Tage-Linie</span><span><i class="l-bh"></i>immer gehalten</span><span class="muted">logarithmisch</span></div>`;
}

function historyTestHtml(c) {
  if (c.flag || (!c.bt && !c.sig && !c.may)) return '';
  const parts = [];
  if (c.bt) {
    const b = c.bt;
    parts.push(`<div class="ht-bt">
      <p class="muted">Seit ${dateFmt(b.from)} (${NF[1].format(b.y)} Jahre):</p>
      <table class="ev-table"><thead><tr><th></th><th class="num">pro Jahr</th><th class="num">größter Verlust</th></tr></thead><tbody>
        <tr><td>Immer gehalten</td><td class="num">${pct(b.bhC, 0)}</td><td class="num">${pct(b.bhDD, 0)}</td></tr>
        <tr><td>Nur über der 200-Tage-Linie<small>${winPct(b.inM)} der Zeit investiert · ${b.tr} Käufe/Verkäufe</small></td><td class="num">${pct(b.stC, 0)}</td><td class="num">${pct(b.stDD, 0)}</td></tr>
      </tbody></table>
      ${equityChart(b.eq)}
      <p class="ht-now">Nach dieser Regel heute: <b>${b.now ? 'investiert' : 'nicht investiert'}</b>${isNum(c.dMa200) ? ` (Kurs ${NF[0].format(Math.abs(c.dMa200) * 100)} % ${c.dMa200 >= 0 ? 'über' : 'unter'} der Linie)` : ''}.</p>
    </div>`);
  }
  if (c.sig && c.sig.all && c.sig.all['90']) {
    const base = c.sig.all;
    const rows = Object.entries(SIG_NAMES).filter(([k]) => c.sig[k] && c.sig[k].n).map(([k, [name]]) => {
      const x = c.sig[k], s90 = x['90'];
      return `<tr><td>${name}<small>${x.n}× · zuletzt ${x.last ? dateFmt(x.last) : '–'}</small></td>
        <td class="num">${s90 ? winPct(s90[3]) : '–'}</td><td class="num">${s90 ? pct(s90[2], 0) : '–'}</td></tr>`;
    }).join('');
    parts.push(`<div><p class="muted">Signale bei ${esc(c.n)} – was folgte nach 90 Tagen?</p>
      <table class="ev-table"><thead><tr><th>Signal</th><th class="num">im Plus</th><th class="num">Median</th></tr></thead>
      <tbody>${rows}<tr class="base"><td>Beliebiger Tag</td><td class="num">${winPct(base['90'][3])}</td><td class="num">${pct(base['90'][2], 0)}</td></tr></tbody></table></div>`);
  }
  if (c.may && isNum(c.ma200) && isNum(c.px)) {
    const v = c.px / c.ma200;
    parts.push(`<p class="ht-may">Mayer-Multiple (Kurs ÷ 200-Tage-Linie) <b>${NF[2].format(v)}</b> – ${c.may.p < 0.5
      ? `niedriger als an ${winPct(1 - c.may.p)} aller Tage seit ${yearOf(c.since)}`
      : `höher als an ${winPct(c.may.p)} aller Tage seit ${yearOf(c.since)}`} (Spanne ${NF[2].format(c.may.lo)} bis ${NF[2].format(c.may.hi)}).</p>`);
  }
  return `<section class="card full ht"><h3>Test an der eigenen Kurshistorie</h3><div class="ht-grid">${parts.join('')}</div></section>`;
}

/* ---------------------------------------------------------------- rendering: core coins */

function sparkWithLive(c) {
  const s = (c.spark || []).slice();
  if (s.length && isNum(c.px)) s.push(c.px);
  return s;
}

function coreCard(c) {
  const fav = FAVS.has(c.id);
  return `<article class="cr-card" data-id="${esc(c.id)}" tabindex="0" role="button" aria-label="${esc(c.n)} Details">
    <div class="cr-card-head">
      ${logo(c, 'lg')}
      <div class="cr-card-name"><b>${esc(c.n)}</b><span class="muted">${esc(c.sym)}${c.rank ? ` · #${c.rank}` : ''}</span></div>
      ${scoreRing(c.score)}
      ${favBtn(c, fav)}
    </div>
    <div class="cr-card-px"><b>${money(c.px)}</b> ${pctP(c.c24, 2)} <span class="muted">24 h</span></div>
    <div class="cr-card-spark">${miniLine(sparkWithLive(c), 300, 56)}<span class="muted">7 Tage ${pctP(c.c7)}</span></div>
    <div class="cr-card-tags">${trendBadge(c.trendL)}</div>
    <dl class="cr-kv">
      <div><dt>RSI 14</dt><dd>${rsiBadge(c.rsiL)}</dd></div>
      <div><dt>vs. 200-T-Linie</dt><dd>${pct(c.dMa200)}</dd></div>
      <div><dt>vom Allzeithoch</dt><dd>${pct(c.dAth, 0)}</dd></div>
      <div><dt>30 Tage</dt><dd>${pctP(c.c30)}</dd></div>
      <div><dt>1 Jahr</dt><dd>${pctP(c.c1y, 0)}</dd></div>
      <div><dt>Momentum-Rang</dt><dd>${momBadge(c.mom)}</dd></div>
    </dl>
  </article>`;
}

function renderCore() {
  const box = $('#core');
  const coins = S.core.map((id) => S.byId[id]).filter(Boolean);
  if (!coins.length) {
    box.innerHTML = S.error ? `<p class="empty">${esc(S.error)}</p>`
      : S.core.map(() => '<article class="cr-card skel"><div></div><div></div><div></div></article>').join('');
    return;
  }
  box.innerHTML = coins.map(coreCard).join('');
}

/* ---------------------------------------------------------------- rendering: list */

const LOGO_FAIL = new Set();
function logo(c, size = '') {
  const mono = `<span class="cr-logo mono ${size}" aria-hidden="true">${esc((c.sym || '?').slice(0, 3))}</span>`;
  if (!c.img || LOGO_FAIL.has(c.img)) return mono;
  const src = c.img.replace('/large/', size === 'lg' ? '/small/' : '/thumb/');
  return `<img class="cr-logo ${size}" src="${esc(src)}" alt="" loading="lazy" decoding="async" data-mono="${esc((c.sym || '?').slice(0, 3))}" data-src="${esc(c.img)}">`;
}
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.classList.contains('cr-logo')) return;
  LOGO_FAIL.add(img.dataset.src);
  const span = document.createElement('span');
  span.className = img.className + ' mono';
  span.textContent = img.dataset.mono || '?';
  img.replaceWith(span);
}, true);

const favBtn = (c, on) => `<button class="cr-fav" type="button" data-fav="${esc(c.id)}" aria-pressed="${on}"
  aria-label="${on ? 'Aus Favoriten entfernen' : 'Zu Favoriten'}" title="${on ? 'Favorit' : 'Zu Favoriten'}">${on ? '★' : '☆'}</button>`;

const CHIPS = [
  ['all', 'Alle', () => true],
  ['fav', '★ Favoriten', (c) => FAVS.has(c.id)],
  ['buy', 'Kaufkandidaten (Score ≥ 75)', (c) => isNum(c.score) && c.score >= 75],
  ['up', 'Aufwärtstrend', (c) => c.trendL === 'up' || c.trendL === 'recovery'],
  ['oversold', 'Überverkauft (RSI < 30)', (c) => isNum(c.rsiL) && c.rsiL < 30],
  ['overbought', 'Überkauft (RSI > 70)', (c) => isNum(c.rsiL) && c.rsiL > 70],
  ['btc', 'Stärker als BTC (90 T)', (c) => isNum(c.rb90) && c.rb90 > 0 && c.id !== 'bitcoin'],
  ['mom', 'Top-Momentum', (c) => isNum(c.mom) && c.mom >= 75],
  ['ath', 'Nahe Allzeithoch', (c) => isNum(c.dAth) && c.dAth > -0.2],
  ['top20', 'Top 20', (c) => isNum(c.rank) && c.rank <= 20],
];
const SORTS = [
  ['mcap', 'Marktkapitalisierung', (c) => c.mcap, -1],
  ['score', 'Krypto-Score', (c) => c.score, -1],
  ['mom', 'Momentum-Rang', (c) => c.mom, -1],
  ['c24', '24 h', (c) => c.c24, -1],
  ['c7', '7 Tage', (c) => c.c7, -1],
  ['c30', '30 Tage', (c) => c.c30, -1],
  ['c1y', '1 Jahr', (c) => c.c1y, -1],
  ['rb90', 'vs. Bitcoin (90 T)', (c) => c.rb90, -1],
  ['rsi', 'RSI (niedrigster zuerst)', (c) => c.rsiL, 1],
  ['ma', 'Abstand 200-T-Linie', (c) => c.dMa200, -1],
  ['ath', 'Abstand Allzeithoch', (c) => c.dAth, -1],
  ['vola', 'Volatilität (niedrigste zuerst)', (c) => c.vol30, 1],
  ['volm', 'Handelsvolumen', (c) => c.vol, -1],
];

function filtered() {
  const q = $('#q').value.trim().toLowerCase();
  const chip = CHIPS.find((x) => x[0] === UI.chip) || CHIPS[0];
  const sort = SORTS.find((x) => x[0] === UI.sort) || SORTS[0];
  const base = S.coins.filter((c) => (UI.showAll || !c.flag || FAVS.has(c.id) && UI.chip === 'fav'));
  const list = base.filter((c) => chip[2](c) && (!q || (c.n || '').toLowerCase().includes(q) || (c.sym || '').toLowerCase() === q
    || (c.sym || '').toLowerCase().startsWith(q)));
  const [, , key, dir] = sort;
  list.sort((a, b) => {
    const x = key(a), y = key(b);
    if (!isNum(x) && !isNum(y)) return (a.rank || 1e9) - (b.rank || 1e9);
    if (!isNum(x)) return 1;
    if (!isNum(y)) return -1;
    return dir * (x - y);
  });
  return { list, base };
}

function rowHtml(c) {
  const fav = FAVS.has(c.id);
  return `<div class="cr-row" role="listitem" data-id="${esc(c.id)}" tabindex="0">
    <span class="c-rank muted">${c.rank || ''}</span>
    <span class="c-name">${logo(c)}<span><b>${esc(c.n)}</b><small class="muted">${esc(c.sym)}${c.flag ? ` · ${c.flag === 'stable' ? 'Stablecoin' : 'Wrapped'}` : ''}</small></span></span>
    <span class="c-px num">${money(c.px)}</span>
    <span class="c-24 num">${pctP(c.c24)}</span>
    <span class="c-7 num">${pctP(c.c7)}</span>
    <span class="c-30 num">${pctP(c.c30)}</span>
    <span class="c-1y num">${pctP(c.c1y, 0)}</span>
    <span class="c-spark">${miniLine(sparkWithLive(c), 100, 28)}</span>
    <span class="c-trend">${trendBadge(c.trendL, true)}</span>
    <span class="c-score num">${scorePill(c.score)}</span>
    <span class="c-rsi num">${rsiBadge(c.rsiL)}</span>
    <span class="c-mom num">${momBadge(c.mom)}</span>
    <span class="c-ath num">${pct(c.dAth, 0)}</span>
    <span class="c-mcap num">${big(c.mcap)}</span>
    <span class="c-fav">${favBtn(c, fav)}</span>
    <span class="c-mob"><span>Score ${scorePill(c.score, true)}</span>${trendBadge(c.trendL, true)}<span>RSI ${rsiBadge(c.rsiL)}</span><span>7 T ${pctP(c.c7)}</span><span>Mom. ${momBadge(c.mom)}</span></span>
  </div>`;
}
const LIST_HEAD = `<div class="cr-row cr-head" aria-hidden="true">
  <span class="c-rank">#</span><span class="c-name">Coin</span><span class="c-px num">Kurs</span><span class="c-24 num">24 h</span>
  <span class="c-7 num">7 T</span><span class="c-30 num">30 T</span><span class="c-1y num">1 J</span><span class="c-spark">7 Tage</span>
  <span class="c-trend">Trend</span><span class="c-score num" title="Krypto-Score 0–100">Score</span><span class="c-rsi num" title="RSI 14 Tage">RSI</span><span class="c-mom num" title="Momentum-Rang 0–100">Mom.</span>
  <span class="c-ath num">vom ATH</span><span class="c-mcap num">Marktkap.</span><span class="c-fav"></span></div>`;

function renderChips(base) {
  $('#chips').innerHTML = CHIPS.map(([id, label, fn]) => {
    const n = base.filter(fn).length;
    return `<button class="chip" type="button" data-chip="${id}" aria-pressed="${UI.chip === id}">${label}${id === 'all' ? '' : `<small>${n}</small>`}</button>`;
  }).join('');
}

function renderList() {
  const { list, base } = filtered();
  renderChips(base);
  const shown = list.slice(0, UI.shown);
  $('#list').innerHTML = S.coins.length ? LIST_HEAD + shown.map(rowHtml).join('') : '';
  $('#count').textContent = S.coins.length ? `${list.length} Coins` : '';
  $('#empty').hidden = !S.coins.length || list.length > 0;
  const more = $('#more');
  more.hidden = list.length <= UI.shown;
  more.textContent = `Weitere ${Math.min(50, list.length - UI.shown)} von ${list.length - UI.shown} anzeigen`;
}

let renderQueued = false;
function renderAll(live = false) {
  if (live) { // throttle live updates to one frame
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => { renderQueued = false; doRender(true); });
    return;
  }
  doRender(false);
}
function doRender(live) {
  renderMeta();
  renderMarket();
  renderCore();
  renderEvidence();
  // keep the list stable while the user hovers/focuses it
  if (!live || !document.querySelector('.cr-list:hover')) renderList();
  if ($('#detail').open && DETAIL.id) renderDetailLive();
}

/* ---------------------------------------------------------------- detail */

const DETAIL = { id: null };
const RANGES = [
  ['1d', '1 T', '5m', 288, 1], ['7d', '7 T', '1h', 168, 7], ['1m', '1 M', '4h', 180, 30],
  ['3m', '3 M', '1d', 90, 90], ['1y', '1 J', '1d', 365, 365], ['max', 'Max', '1w', 1000, 'max'],
];
const RANGE_NAMES = { '1d': '24 Stunden', '7d': '7 Tage', '1m': '1 Monat', '3m': '3 Monate', '1y': '1 Jahr', max: 'gesamt' };
if (!RANGES.some((r) => r[0] === UI.range)) UI.range = '1d';
const CHART_CACHE = {};

function reasons(c) {
  const out = []; // [+1|-1|0, text]
  if (c.flag === 'stable') out.push([0, 'Stablecoin: an eine Währung oder Gold gekoppelt – keine Kurschance, dient zum Parken oder Handeln.']);
  if (c.flag === 'wrapped') out.push([0, 'Wrapped/Staked-Token: bildet einen anderen Coin ab – Kurs folgt dem Original.']);
  const t = c.trendL;
  if (t === 'up') out.push([1, `Aufwärtstrend: Kurs ${pct(c.dMa200, 0, true, false)} über der 200-Tage-Linie, 50-Tage-Linie darüber.`]);
  if (t === 'recovery') out.push([1, 'Kurs wieder über der 200-Tage-Linie – Erholung, aber noch nicht bestätigt (50-Tage-Linie darunter).']);
  if (t === 'weak') out.push([-1, 'Kurs unter die 200-Tage-Linie gefallen – der Aufwärtstrend wackelt.']);
  if (t === 'down') out.push([-1, `Abwärtstrend: Kurs ${NF[0].format(Math.abs(c.dMa200 || 0) * 100)} % unter der 200-Tage-Linie, 50-Tage-Linie darunter.`]);
  if (isNum(c.rsiL)) {
    if (c.rsiL < 30) out.push([t === 'down' ? 0 : 1, `RSI ${NF[0].format(c.rsiL)}: überverkauft – Gegenbewegungen sind häufig${t === 'down' ? ', im Abwärtstrend aber kein verlässliches Kaufsignal' : ''}.`]);
    else if (c.rsiL > 70) out.push([-1, `RSI ${NF[0].format(c.rsiL)}: überkauft – nach starkem Anstieg sind Rücksetzer wahrscheinlicher.`]);
  }
  if (isNum(c.score)) {
    const [, label] = scoreLabel(c.score);
    out.unshift([c.score >= 60 ? 1 : c.score < 40 ? -1 : 0, `Krypto-Score ${c.score} (${label}) aus kurzfristigem Momentum und Trend – die Kombination, die sich im Test über alle Coins bewährt hat. Wöchentlich neu prüfen.`]);
  }
  if (isNum(c.mom)) {
    if (c.mom >= 70) out.push([1, `Momentum-Rang ${c.mom}: in den letzten 2–4 Wochen stärker als ${c.mom} % der Coins – solche Coins lagen auch in der Folgewoche häufiger vorn.`]);
    else if (c.mom <= 30) out.push([-1, `Momentum-Rang ${c.mom}: in den letzten 2–4 Wochen schwächer als ${100 - c.mom} % der Coins.`]);
  }
  const btc = S.byId.bitcoin;
  if (btc && btc.trendL === 'down' && c.id !== 'bitcoin' && !c.flag) {
    out.push([-1, 'Gegenwind: Bitcoin ist im Abwärtstrend – in solchen Phasen fallen meist auch die meisten anderen Coins.']);
  }
  if (c.bt && !c.flag) {
    const b = c.bt;
    const helped = b.stDD > b.bhDD;
    out.push([0, `Test seit ${yearOf(b.from)}: Nur über der 200-Tage-Linie investiert ${helped ? 'wäre der größte Verlust' : 'hätte den größten Verlust nicht verringert'} (${pct(b.stDD, 0, false, false)} statt ${pct(b.bhDD, 0, false, false)}), Rendite ${pct(b.stC, 0, true, false)} statt ${pct(b.bhC, 0, true, false)} pro Jahr.`]);
  }
  if (isNum(c.rb90) && c.id !== 'bitcoin') {
    if (c.rb90 > 0.1) out.push([1, `Schlägt Bitcoin in 90 Tagen um ${pct(c.rb90, 0, false, false)}.`]);
    else if (c.rb90 < -0.2) out.push([-1, `${pct(-c.rb90, 0, false, false)} schwächer als Bitcoin in 90 Tagen – dann wäre Bitcoin die bessere Wahl gewesen.`]);
  }
  if (isNum(c.dAth) && !c.flag) {
    if (c.dAth > -0.1) out.push([1, 'Nahe am Allzeithoch – keine Verkäufer, die „auf Einstand“ warten.']);
    else if (c.dAth < -0.85) out.push([-1, `${pct(-c.dAth, 0, false, false)} unter dem Allzeithoch – viele Coins erholen sich davon nie.`]);
  }
  if (isNum(c.vol30) && !c.flag) {
    if (c.vol30 > 1.2) out.push([-1, `Sehr hohe Schwankung: ${NF[0].format(c.vol30 * 100)} % aufs Jahr gerechnet.`]);
    else if (c.vol30 < 0.45) out.push([1, `Für Krypto ruhige Schwankung (${NF[0].format(c.vol30 * 100)} % p. a.).`]);
  }
  if (isNum(c.mcap) && isNum(c.fdv) && c.fdv > 0 && c.mcap / c.fdv < 0.6 && !c.flag) {
    out.push([-1, `Erst ${NF[0].format((c.mcap / c.fdv) * 100)} % der Coins im Umlauf – künftige Freigaben verwässern und können den Kurs drücken.`]);
  }
  if (isNum(c.vol) && isNum(c.mcap) && c.mcap > 0 && c.vol / c.mcap < 0.01 && !c.flag) {
    out.push([-1, `Wenig Handel: Tagesvolumen nur ${NF[1].format((c.vol / c.mcap) * 100)} % der Marktkapitalisierung.`]);
  }
  if (isNum(c.days) && c.days < 365) out.push([-1, `Kurze Kurshistorie (${c.days} Tage) – Kennzahlen weniger aussagekräftig.`]);
  if (c.id === 'bitcoin') out.push([0, 'Bitcoin ist der Leitwert: fällt Bitcoin, fallen meist auch die anderen Coins.']);
  return out;
}

function detailStatsHtml(c) {
  const supplyShare = isNum(c.circ) && isNum(c.max) && c.max > 0 ? ` (${NF[0].format((c.circ / c.max) * 100)} % vom Maximum)` : '';
  return `<section class="card"><h3>Kursentwicklung</h3>
      <div class="kv">
        <span>1 Stunde</span><span>${pctP(c.c1h, 2)}</span>
        <span>24 Stunden</span><span>${pctP(c.c24, 2)}</span>
        <span>7 Tage</span><span>${pctP(c.c7)}</span>
        <span>30 Tage</span><span>${pctP(c.c30)}</span>
        <span>90 Tage</span><span>${pct(c.r90)}</span>
        <span>180 Tage</span><span>${pct(c.r180)}</span>
        <span>1 Jahr</span><span>${pctP(c.c1y, 0)}</span>
        ${c.id !== 'bitcoin' ? `<span>vs. Bitcoin 30 / 90 T</span><span>${pct(c.rb30, 0)} / ${pct(c.rb90, 0)}</span>` : ''}
      </div></section>
    <section class="card"><h3>Technik</h3>
      <div class="kv">
        <span>Trend</span><span>${trendBadge(c.trendL)}</span>
        <span>RSI 14 Tage</span><span>${rsiBadge(c.rsiL)}</span>
        <span>50-Tage-Linie</span><span>${money(c.ma50)} <small class="muted">${pct(c.dMa50, 0, true, false)}</small></span>
        <span>200-Tage-Linie</span><span>${money(c.ma200)} <small class="muted">${pct(c.dMa200, 0, true, false)}</small></span>
        <span>Momentum-Rang</span><span>${momBadge(c.mom)}</span>
        <span>Volatilität (30 T, p. a.)</span><span>${isNum(c.vol30) ? NF[0].format(c.vol30 * 100) + ' %' : NA}</span>
        <span>1-Jahres-Hoch / -Tief</span><span>${money(c.hi1y)} / ${money(c.lo1y)}</span>
        <span>Allzeithoch</span><span>${money(c.ath)} <small class="muted">${dateFmt(c.athD)}</small></span>
        <span>Abstand zum Allzeithoch</span><span>${pct(c.dAth, 0)}</span>
      </div></section>
    <section class="card"><h3>Markt</h3>
      <div class="kv">
        <span>Rang</span><span>${c.rank ? '#' + c.rank : NA}</span>
        <span>Marktkapitalisierung</span><span>${big(c.mcap)}</span>
        <span>Voll verwässert (FDV)</span><span>${big(c.fdv)}</span>
        <span>Handelsvolumen 24 h</span><span>${big(c.vol)}</span>
        <span>Im Umlauf</span><span>${supplyNum(c.circ)} ${esc(c.sym)}<small class="muted">${supplyShare}</small></span>
        <span>Maximale Menge</span><span>${isNum(c.max) ? supplyNum(c.max) : 'unbegrenzt'}</span>
      </div></section>`;
}

function reasonsHtml(c) {
  const rs = reasons(c);
  const plus = rs.filter((r) => r[0] > 0).length, minus = rs.filter((r) => r[0] < 0).length;
  const verdict = plus >= minus + 2 ? ['überwiegend positiv', 'up'] : minus >= plus + 2 ? ['überwiegend negativ', 'down'] : ['gemischt', ''];
  return `<section class="card"><h3>Einordnung <span class="cr-verdict ${verdict[1]}">${verdict[0]}</span></h3>
    <ul class="reasons">${rs.map(([s, t]) => `<li class="${s > 0 ? 'r-plus' : s < 0 ? 'r-minus' : 'r-info'}">${t}</li>`).join('') || '<li class="r-info">Noch keine Kennzahlen.</li>'}</ul>
    <p class="muted cr-note">Regeln aus Trend, RSI, Momentum, Stärke gegenüber Bitcoin, Allzeithoch, Schwankung und Angebot – keine Prognose.</p>
  </section>`;
}

function openDetail(id) {
  const c = S.byId[id];
  if (!c) return;
  DETAIL.id = id;
  const dlg = $('#detail');
  const pair = pairOf(c);
  $('#detailBody').innerHTML = `
    <div class="d-head">
      ${logo(c, 'lg')}
      <div class="d-title"><h2 id="dTitle">${esc(c.n)} <span class="tk muted">${esc(c.sym)}</span></h2></div>
      ${favBtn(c, FAVS.has(c.id))}
      <button class="close" type="button" data-close aria-label="Schließen">✕</button>
    </div>
    <div class="d-tags" id="dTags"></div>
    <div class="d-price" id="dPrice"></div>
    <section class="card full chart-card cr-chart">
      <div class="ch-head"><div class="ch-sum" id="chartSum" aria-live="polite"></div></div>
      <div class="ch-ranges seg" id="chartRanges" role="tablist" aria-label="Zeitraum">
        ${RANGES.map(([rid, label]) => `<button type="button" role="tab" data-range="${rid}" aria-selected="${rid === UI.range}">${label}</button>`).join('')}
      </div>
      <div class="ch-box" id="chartBox"></div>
    </section>
    <div class="d-grid cr-dgrid" id="dGrid"></div>
    <div class="links">
      <a href="https://www.coingecko.com/de/munze/${encodeURIComponent(c.id)}" target="_blank" rel="noopener">CoinGecko</a>
      <a href="https://coinmarketcap.com/search/?q=${encodeURIComponent(c.n)}" target="_blank" rel="noopener">CoinMarketCap</a>
      <a href="https://www.tradingview.com/chart/?symbol=${encodeURIComponent(pair ? 'BINANCE:' + pair : 'CRYPTO:' + c.sym + 'USD')}" target="_blank" rel="noopener">TradingView</a>
    </div>`;
  renderDetailLive();
  if (!dlg.open) dlg.showModal();
  history.replaceState(null, '', `#c=${encodeURIComponent(id)}`);
  loadChart(c);
}

function renderDetailLive() {
  const c = S.byId[DETAIL.id];
  if (!c) return;
  const p = $('#dPrice');
  if (!p) return;
  p.innerHTML = `${money(c.px)} <small>${pctP(c.c24, 2)} 24 h</small>
    <small class="muted">${c.pxT ? `Stand ${timeFmt(new Date(c.pxT))} · ${c.bn ? 'Binance' : 'CoinGecko'}` : ''}</small>`;
  $('#dTags').innerHTML = [
    c.rank ? `<span class="tag">Rang #${c.rank}</span>` : '',
    trendBadge(c.trendL),
    isNum(c.rsiL) ? `<span class="tag">RSI ${NF[0].format(c.rsiL)}${c.rsiL < 30 ? ' · überverkauft' : c.rsiL > 70 ? ' · überkauft' : ''}</span>` : '',
    isNum(c.mom) ? `<span class="tag">Momentum ${c.mom}/100</span>` : '',
  ].join('');
  // stats only re-render when not interacting with them
  const grid = $('#dGrid');
  if (!grid.matches(':hover')) grid.innerHTML = reasonsHtml(c) + historyTestHtml(c) + detailStatsHtml(c);
  if (CHART.id === c.id && !CHART.hover) renderChart();
}

function closeDetail() {
  const dlg = $('#detail');
  if (dlg.open) dlg.close();
}

function openFromHash() {
  const m = location.hash.match(/^#c=([^&]+)/);
  if (m && S.byId[decodeURIComponent(m[1])]) openDetail(decodeURIComponent(m[1]));
}

/* ---------------------------------------------------------------- chart */

const CHART = { id: null, pts: null, ma: null, loading: false, error: null, hover: false };

function sma(vals, n) {
  const out = new Array(vals.length).fill(null);
  let sum = 0;
  for (let i = 0; i < vals.length; i++) {
    sum += vals[i];
    if (i >= n) sum -= vals[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

async function fetchSeries(c, range) {
  const key = `${c.id}/${range}`;
  const hit = CHART_CACHE[key];
  if (hit && Date.now() - hit.at < (range === '1d' ? 60000 : 600000)) return hit.data;
  const [, , interval, limit, days] = RANGES.find((r) => r[0] === range);
  const pair = pairOf(c);
  let data = null;
  if (pair) {
    try {
      const daily = range === '3m' || range === '1y';
      const rows = await getJson(`${BN}/klines?symbol=${pair}&interval=${interval}&limit=${daily ? 1000 : limit}`);
      // [openTime, open, high, low, close, …] – the last candle is still running (close = current price)
      let pts = rows.map((r) => [r[0] / 1000, +r[4]]);
      let ma = null;
      if (daily) {
        const closes = pts.map((p) => p[1]);
        const m50 = sma(closes, 50), m200 = sma(closes, 200);
        const from = Math.max(0, pts.length - limit);
        ma = { m50: m50.slice(from), m200: m200.slice(from) };
        pts = pts.slice(from);
      }
      data = { pts, ma, src: 'Binance' };
    } catch { data = null; }
  }
  if (!data) {
    const d = await getJson(`${CG}/coins/${encodeURIComponent(c.id)}/market_chart?vs_currency=usd&days=${days}`);
    let pts = (d.prices || []).map((p) => [p[0] / 1000, p[1]]).filter((p) => isNum(p[1]));
    if (pts.length > 500) { // thin out hourly data
      const step = Math.ceil(pts.length / 500);
      pts = pts.filter((_, i) => i % step === 0 || i === pts.length - 1);
    }
    data = { pts, ma: null, src: 'CoinGecko' };
  }
  CHART_CACHE[key] = { at: Date.now(), data };
  return data;
}

async function loadChart(c) {
  const range = UI.range;
  CHART.id = c.id;
  CHART.range = range;
  CHART.loading = true;
  CHART.error = null;
  CHART.data = null;
  renderChart();
  try {
    const data = await fetchSeries(c, range);
    if (CHART.id !== c.id || CHART.range !== range) return;
    CHART.data = data;
  } catch {
    if (CHART.id !== c.id || CHART.range !== range) return;
    CHART.error = 'Chartdaten konnten gerade nicht geladen werden (Limit der Datenquelle) – bitte gleich erneut versuchen.';
  }
  CHART.loading = false;
  renderChart();
}

function niceTicks(lo, hi, n = 4) {
  const span = hi - lo || Math.abs(hi) || 1;
  const raw = span / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw);
  const out = [];
  for (let i = Math.ceil(lo / step); i * step <= hi + 1e-12; i++) out.push(i * step || 0);
  const digits = step >= 1 ? 0 : Math.min(6, Math.ceil(-Math.log10(step)) + (String(step).includes('25') ? 1 : 0));
  return { ticks: out, digits };
}
const axisDate = (sec, range) => {
  const d = new Date(sec * 1000);
  if (range === '1d') return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  if (range === '7d') return d.toLocaleDateString('de-DE', { weekday: 'short' });
  if (range === '1m' || range === '3m') return d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' });
  if (range === '1y') return d.toLocaleDateString('de-DE', { month: 'short', year: '2-digit' });
  return d.toLocaleDateString('de-DE', { year: 'numeric' });
};
const tipDate = (sec, range) => {
  const d = new Date(sec * 1000);
  if (range === '1d' || range === '7d' || range === '1m') return d.toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  if (range === 'max') return `Woche ab ${d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })}`;
  return d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
};

function chartPoints(c) {
  const data = CHART.data;
  if (!data || !data.pts.length) return null;
  const pts = data.pts.slice();
  // live price as the latest point
  if (isNum(c.px) && c.pxT) {
    const last = pts[pts.length - 1];
    const step = pts.length > 1 ? pts[pts.length - 1][0] - pts[pts.length - 2][0] : 300;
    if (c.pxT / 1000 < last[0] + step) pts[pts.length - 1] = [last[0], c.px];
    else pts.push([c.pxT / 1000, c.px]);
  }
  return pts;
}

function chartSummary(c, pts, point = null) {
  const base = pts[0][1];
  const v = point ? point[1] : pts[pts.length - 1][1];
  const rel = base ? v / base - 1 : null;
  const label = point ? tipDate(point[0], CHART.range) : RANGE_NAMES[CHART.range];
  return `<b>${money(v)}</b> ${pct(rel, 2)} <span class="muted">${esc(label)}</span>`;
}

function renderChart() {
  const box = $('#chartBox');
  const c = S.byId[CHART.id];
  if (!box || !c) return;
  document.querySelectorAll('#chartRanges button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.range === UI.range)));
  const sum = $('#chartSum');
  const pts = chartPoints(c);
  if (!pts) {
    sum.innerHTML = '';
    box.innerHTML = `<p class="chart-msg">${CHART.loading ? 'Chart wird geladen …' : esc(CHART.error || 'Für diesen Zeitraum gibt es keine Kursdaten.')}</p>`;
    return;
  }
  sum.innerHTML = chartSummary(c, pts);
  const k = fx();
  const W = Math.max(280, Math.round(box.clientWidth || 600));
  const H = isMobile() ? 200 : 250;
  const pad = { l: 4, r: 62, t: 10, b: 24 };
  const n = pts.length;
  const vals = pts.map((p) => p[1] * k);
  const ma = CHART.data.ma;
  const m50 = ma ? ma.m50.map((v) => (isNum(v) ? v * k : null)) : null;
  const m200 = ma ? ma.m200.map((v) => (isNum(v) ? v * k : null)) : null;
  const all = vals.concat((m50 || []).filter(isNum), (m200 || []).filter(isNum));
  let lo = Math.min(...all), hi = Math.max(...all);
  if (hi === lo) { hi += Math.abs(hi) * 0.01 || 1; lo -= Math.abs(lo) * 0.01 || 1; }
  const m = (hi - lo) * 0.08; lo -= m; hi += m;
  const x = (i) => pad.l + (n === 1 ? 0.5 : i / (n - 1)) * (W - pad.l - pad.r);
  const y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
  const up = vals[n - 1] >= vals[0];
  const color = up ? 'var(--pos)' : 'var(--neg)';
  const path = (arr) => {
    let d = '', pen = false;
    arr.forEach((v, i) => {
      if (!isNum(v)) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const line = path(vals);
  const area = `${line}L${x(n - 1).toFixed(1)},${H - pad.b}L${x(0).toFixed(1)},${H - pad.b}Z`;
  const { ticks, digits } = niceTicks(Math.max(lo, 0), hi, H < 220 ? 3 : 4);
  const grid = ticks.map((v) => `<line class="ch-grid" x1="${pad.l}" x2="${W - pad.r}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/>
    <text class="ch-ax" x="${W - pad.r + 6}" y="${(y(v) + 4).toFixed(1)}">${NF[Math.min(digits, 6)].format(v)}</text>`).join('');
  const xl = [];
  let prev = '';
  const kk = Math.min(4, n);
  for (let j = 0; j < kk; j++) {
    const i = Math.round(((j + 0.5) / kk) * (n - 1));
    const lab = axisDate(pts[i][0], CHART.range);
    if (lab !== prev) xl.push(`<text class="ch-ax" x="${x(i).toFixed(1)}" y="${H - 6}" text-anchor="middle">${esc(lab)}</text>`);
    prev = lab;
  }
  const maLines = m50 ? `<path d="${path(m50)}" class="ch-ma ma50"/><path d="${path(m200)}" class="ch-ma ma200"/>` : '';
  box.innerHTML = `<svg class="chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img"
      aria-label="Kursverlauf ${esc(c.n)} – ${esc(RANGE_NAMES[CHART.range])}">
    <defs><linearGradient id="chFill" x1="0" x2="0" y1="0" y2="1">
      <stop offset="0" stop-color="${color}" stop-opacity=".18"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    ${grid}
    <path d="${area}" fill="url(#chFill)"/>
    ${maLines}
    <path d="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${x(n - 1).toFixed(1)}" cy="${y(vals[n - 1]).toFixed(1)}" r="4" fill="${color}" stroke="var(--surface)" stroke-width="2"/>
    ${xl.join('')}
    <g class="ch-hover" hidden><line class="ch-cross" y1="${pad.t}" y2="${H - pad.b}"/><circle r="5" fill="${color}" stroke="var(--surface)" stroke-width="2"/></g>
  </svg>
  <div class="cr-legend">${m50 ? '<span><i class="l50"></i>50-Tage-Linie</span><span><i class="l200"></i>200-Tage-Linie</span>' : ''}
    <span class="muted">Quelle: ${esc(CHART.data.src)}${CHART.data.src === 'Binance' ? ' (USDT)' : ''}</span></div>`;

  const svg = box.querySelector('svg');
  const hover = svg.querySelector('.ch-hover');
  const move = (ev) => {
    const rect = svg.getBoundingClientRect();
    const px = ((ev.clientX - rect.left) / rect.width) * W;
    const i = Math.max(0, Math.min(n - 1, Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (n - 1))));
    CHART.hover = true;
    hover.hidden = false;
    hover.querySelector('line').setAttribute('x1', x(i));
    hover.querySelector('line').setAttribute('x2', x(i));
    hover.querySelector('circle').setAttribute('cx', x(i));
    hover.querySelector('circle').setAttribute('cy', y(vals[i]));
    let extra = '';
    if (m50 && (isNum(m50[i]) || isNum(m200[i]))) {
      extra = ` <span class="muted">· MA50 ${isNum(m50[i]) ? NF[priceDigits(m50[i])].format(m50[i]) : '–'} · MA200 ${isNum(m200[i]) ? NF[priceDigits(m200[i])].format(m200[i]) : '–'}</span>`;
    }
    sum.innerHTML = chartSummary(c, pts, pts[i]) + extra;
  };
  const leave = () => { CHART.hover = false; hover.hidden = true; sum.innerHTML = chartSummary(c, pts); };
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerdown', move);
  svg.addEventListener('pointerleave', leave);
  svg.addEventListener('pointercancel', leave);
}

/* ---------------------------------------------------------------- theme (shared with StockRatio) */

const THEMES = [
  ['auto', 'Automatisch', 'Hell oder Dunkel – wie dein Gerät'],
  ['dark', 'Dunkel', 'Ruhiges Anthrazit, augenschonend'],
  ['light', 'Hell', 'Klar und kontrastreich'],
  ['sand', 'Beige', 'Warmes Papier, weich für die Augen'],
];
const THEME_KEY = 'stockratio.theme';
let theme = store.get(THEME_KEY, 'auto');
if (!THEMES.some((t) => t[0] === theme)) theme = 'auto';

function applyTheme(t = theme) {
  theme = t;
  const root = document.documentElement;
  if (t === 'auto') delete root.dataset.theme; else root.dataset.theme = t;
  const meta = document.getElementById('themeColor');
  if (meta) meta.content = getComputedStyle(root).getPropertyValue('--surface').trim() || '#161a21';
  document.querySelectorAll('[data-theme-pick]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.themePick === theme)));
}
function bindTheme() {
  applyTheme(theme);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme());
  const btn = $('#themeOpen'), menu = $('#themeMenu');
  const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!menu.hidden) { close(); return; }
    menu.innerHTML = THEMES.map(([id, label, desc]) =>
      `<button role="menuitemradio" class="theme-opt" data-theme-pick="${id}" aria-checked="${theme === id}">
        <span class="swatch sw-${id}" aria-hidden="true"><i></i><i></i><i></i></span>
        <span class="theme-txt"><b>${label}</b><small>${desc}</small></span>
        <span class="theme-check" aria-hidden="true">✓</span></button>`).join('');
    menu.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    menu.querySelector('[aria-checked="true"]')?.focus();
  });
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-theme-pick]');
    if (!b) return;
    store.set(THEME_KEY, b.dataset.themePick);
    applyTheme(b.dataset.themePick);
    close();
    btn.focus();
  });
  document.addEventListener('click', (e) => { if (!menu.hidden && !e.target.closest('.theme-wrap')) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { close(); btn.focus(); } });
  // theme changed in the StockRatio tab
  window.addEventListener('storage', (e) => { if (e.key === THEME_KEY) applyTheme(store.get(THEME_KEY, 'auto')); });
}

/* ---------------------------------------------------------------- events */

function updateCurBtn() {
  const b = $('#curToggle');
  b.textContent = UI.cur === 'EUR' ? '€' : '$';
  b.title = UI.cur === 'EUR' ? 'Preise in Euro – auf US-Dollar umschalten' : 'Preise in US-Dollar – auf Euro umschalten';
  b.disabled = !isNum(S.eur) && UI.cur !== 'EUR';
}

function toggleFav(id) {
  if (FAVS.has(id)) FAVS.delete(id); else FAVS.add(id);
  saveFavs();
  doRender(false);
  const dlgFav = document.querySelector('#detail [data-fav]');
  if (dlgFav) dlgFav.outerHTML = favBtn(S.byId[id], FAVS.has(id));
}

function bindUi() {
  $('#sort').innerHTML = SORTS.map(([id, label]) => `<option value="${id}">${label}</option>`).join('');
  $('#sort').value = UI.sort;
  $('#showAll').checked = UI.showAll;
  updateCurBtn();

  let qTimer;
  $('#q').addEventListener('input', () => {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => { UI.shown = 50; renderList(); }, 120);
  });
  $('#sort').addEventListener('change', (e) => { UI.sort = e.target.value; UI.shown = 50; saveUi(); renderList(); });
  $('#showAll').addEventListener('change', (e) => { UI.showAll = e.target.checked; saveUi(); renderList(); });
  $('#chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-chip]');
    if (!b) return;
    UI.chip = b.dataset.chip;
    UI.shown = 50;
    saveUi();
    renderList();
  });
  $('#more').addEventListener('click', () => { UI.shown += 50; renderList(); });
  $('#curToggle').addEventListener('click', () => {
    UI.cur = UI.cur === 'EUR' ? 'USD' : 'EUR';
    saveUi();
    updateCurBtn();
    doRender(false);
  });

  document.addEventListener('click', (e) => {
    const fav = e.target.closest('[data-fav]');
    if (fav) { e.stopPropagation(); toggleFav(fav.dataset.fav); return; }
    if (e.target.closest('[data-close]')) { closeDetail(); return; }
    const rb = e.target.closest('#chartRanges [data-range]');
    if (rb) {
      UI.range = rb.dataset.range;
      saveUi();
      const c = S.byId[CHART.id];
      if (c) loadChart(c);
      return;
    }
    const row = e.target.closest('.cr-row[data-id], .cr-card[data-id]');
    if (row) openDetail(row.dataset.id);
  });
  document.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.cr-row[data-id], .cr-card[data-id]')) {
      e.preventDefault();
      openDetail(e.target.dataset.id);
    }
  });
  const dlg = $('#detail');
  dlg.addEventListener('click', (e) => { if (e.target === dlg) closeDetail(); });
  dlg.addEventListener('close', () => {
    DETAIL.id = null;
    CHART.id = null;
    if (location.hash.startsWith('#c=')) history.replaceState(null, '', location.pathname + location.search);
  });
  window.addEventListener('hashchange', openFromHash);
  let rt;
  window.addEventListener('resize', () => {
    clearTimeout(rt);
    rt = setTimeout(() => { if (dlg.open && CHART.id) renderChart(); }, 150);
  });
}

init();
