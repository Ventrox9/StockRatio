"""CryptoRatio – technical indicators for the largest coins.

Prices, 24 h / 7 d changes, market caps etc. are loaded live by the website (CoinGecko and
Binance allow that from the browser). This script adds what needs a daily price history:
moving averages, RSI, volatility, performance vs. Bitcoin, 1-year high/low, a momentum
ranking and the altcoin-season index. Runs every two hours (workflow crypto.yml) and writes
coins.json to the branch crypto-data.

Sources: CoinGecko (top coins, categories, 7-day sparkline), Binance public market data
(daily candles, data-api.binance.vision), Yahoo Finance as fallback for coins without a
Binance USDT pair. Every history is checked against CoinGecko's price (symbol clashes).

Run:  python -m stockratio.crypto --out crypto-data/coins.json [--top 250]
"""

from __future__ import annotations

import argparse
import json
import logging
import math
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

from . import crypto_analysis as ca

log = logging.getLogger(__name__)

CG = "https://api.coingecko.com/api/v3"
BINANCE = "https://data-api.binance.vision/api/v3"
CORE = ["bitcoin", "ethereum", "solana", "ripple"]  # shown first on the website
# CoinGecko categories that are no real "coins" for this analysis (hidden by default on the website)
CATEGORIES = {"stablecoins": "stable", "wrapped-tokens": "wrapped", "liquid-staking-tokens": "wrapped",
              "bridged-tokens": "wrapped", "tokenized-gold": "stable"}
SCORE_TREND = 0.3  # Krypto-Score = 70 % momentum rank + 30 % trend (same formula as cryptoScore() in crypto.js)
PRICE_TOLERANCE = 0.1  # history must end within 10 % of CoinGecko's price


# ------------------------------------------------------------------ http

def get_json(url: str, params: dict | None = None, retries: int = 6):
    if params:
        url += "?" + urllib.parse.urlencode(params)
    delay = 5.0
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"Accept": "application/json",
                                                       "User-Agent": "Mozilla/5.0 (StockRatio)"})
            with urllib.request.urlopen(req, timeout=30) as resp:
                return json.load(resp)
        except urllib.error.HTTPError as exc:
            if exc.code in (400, 404):
                raise
            if attempt == retries - 1:
                raise
            # CoinGecko's free API allows only a few calls per minute
            wait = float(exc.headers.get("Retry-After") or delay)
            log.info("HTTP %s for %s – waiting %.0fs", exc.code, url.split("?")[0], wait)
            time.sleep(min(wait, 90))
            delay = min(delay * 2, 90)
        except Exception:
            if attempt == retries - 1:
                raise
            time.sleep(delay)
            delay = min(delay * 2, 90)


# ------------------------------------------------------------------ indicators

def _pct(a: float | None, b: float | None) -> float | None:
    return round(a / b - 1, 4) if a and b else None


def rsi_state(closes: list[float], period: int = 14) -> dict | None:
    """Wilder's RSI averages after the last *completed* day – the website adds today's live price."""
    if len(closes) <= period:
        return None
    gains = [max(b - a, 0) for a, b in zip(closes, closes[1:])]
    losses = [max(a - b, 0) for a, b in zip(closes, closes[1:])]
    g = sum(gains[:period]) / period
    lo = sum(losses[:period]) / period
    for gi, li in zip(gains[period:], losses[period:]):
        g = (g * (period - 1) + gi) / period
        lo = (lo * (period - 1) + li) / period
    return {"g": g, "l": lo, "c": closes[-1], "n": period}


def rsi_now(state: dict | None, price: float | None) -> float | None:
    if not state or not price:
        return None
    n, ch = state["n"], price - state["c"]
    g = (state["g"] * (n - 1) + max(ch, 0)) / n
    lo = (state["l"] * (n - 1) + max(-ch, 0)) / n
    if lo == 0:
        return 100.0
    return round(100 - 100 / (1 + g / lo), 1)


def indicators(closes: list[float], price: float) -> dict:
    """closes: completed daily closes (oldest first); price: current price."""
    out: dict = {}
    n = len(closes)
    if n >= 50:
        out["ma50"] = sum(closes[-50:]) / 50
    if n >= 200:
        out["ma200"] = sum(closes[-200:]) / 200
    st = rsi_state(closes)
    if st:
        out["rsiS"] = {k: (round(v, 8) if isinstance(v, float) else v) for k, v in st.items()}
        out["rsi"] = rsi_now(st, price)
    if n >= 31:
        rets = [math.log(b / a) for a, b in zip(closes[-31:], closes[-30:]) if a > 0 and b > 0]
        if len(rets) > 10:
            mean = sum(rets) / len(rets)
            out["vol30"] = round(math.sqrt(sum((r - mean) ** 2 for r in rets) / (len(rets) - 1)) * math.sqrt(365), 4)
    for days in (14, 21, 30, 90, 180, 365):
        if n >= days:
            out[f"r{days}"] = _pct(price, closes[-days])
    year = closes[-365:] + [price]
    out["hi1y"], out["lo1y"] = max(year), min(year)
    for key in ("ma50", "ma200", "hi1y", "lo1y"):
        if key in out:
            out[key] = round(out[key], 10)
    out["days"] = n
    return out


def trend(price: float | None, ma50: float | None, ma200: float | None) -> str | None:
    """Trend state from the 50- and 200-day averages (same rule as trendOf() in crypto.js)."""
    return ca.trend_state(price, ma50, ma200)


def percentile_ranks(values: dict[str, float | None]) -> dict[str, float]:
    """0 … 100, higher value = higher rank."""
    items = sorted((v, k) for k, v in values.items() if v is not None)
    if len(items) < 2:
        return {k: 50.0 for _, k in items}
    return {k: round(i / (len(items) - 1) * 100, 1) for i, (_, k) in enumerate(items)}


# ------------------------------------------------------------------ sources

def coingecko_markets(top: int) -> list[dict]:
    coins: list[dict] = []
    for page in range(1, math.ceil(top / 250) + 1):
        coins += get_json(f"{CG}/coins/markets", {
            "vs_currency": "usd", "order": "market_cap_desc", "per_page": min(250, top),
            "page": page, "sparkline": "true", "price_change_percentage": "1h,24h,7d,30d,1y"})
    return coins[:top]


def coingecko_categories() -> dict[str, str]:
    flags: dict[str, str] = {}
    for cat, flag in CATEGORIES.items():
        try:
            for c in get_json(f"{CG}/coins/markets", {"vs_currency": "usd", "category": cat, "per_page": 250}):
                flags.setdefault(c["id"], flag)
        except Exception as exc:
            log.warning("category %s not available: %s", cat, exc)
    return flags


def binance_pairs() -> set[str]:
    info = get_json(f"{BINANCE}/exchangeInfo", {"permissions": "SPOT"})
    return {s["symbol"] for s in info.get("symbols", [])
            if s.get("quoteAsset") == "USDT" and s.get("status") == "TRADING"}


def _day(ms: float) -> str:
    return datetime.fromtimestamp(ms / 1000, timezone.utc).date().isoformat()


def binance_daily(pair: str, pages: int = 4) -> list[tuple[str, float]]:
    """Completed daily closes with dates, oldest first – up to pages × 1000 days (Binance starts in 2017).
    The current day's candle is still open and left out."""
    now_ms = time.time() * 1000
    rows: list = []
    end = None
    for _ in range(pages):
        params = {"symbol": pair, "interval": "1d", "limit": 1000}
        if end is not None:
            params["endTime"] = end
        part = get_json(f"{BINANCE}/klines", params)
        rows = part + rows
        if len(part) < 1000:
            break
        end = int(part[0][0]) - 1
    return [(_day(r[0]), float(r[4])) for r in rows if r[6] < now_ms]


def yahoo_daily(symbols: list[str]) -> dict[str, list[tuple[str, float]]]:
    from .live import fetch
    from .yahoo import YahooClient

    today = datetime.now(timezone.utc).date()
    out = {}
    for sym, entry in fetch(YahooClient(max_retries=3), symbols, "5y", "1d", workers=2).items():
        pts = [(datetime.fromtimestamp(t, timezone.utc).date(), c) for t, c in zip(entry["t"], entry["c"])]
        out[sym] = [(d.isoformat(), c) for d, c in pts if d < today]
    return out


def _plausible(hist: list[tuple[str, float]], price: float | None) -> bool:
    return bool(hist and price and abs(hist[-1][1] / price - 1) < PRICE_TOLERANCE * 3)


def fear_greed_history() -> list[tuple[str, int]]:
    data = get_json("https://api.alternative.me/fng/", {"limit": 0}).get("data") or []
    return sorted((_day(int(x["timestamp"]) * 1000), int(x["value"])) for x in data)


def analysis(hist: list[tuple[str, float]], price: float, curves: bool) -> dict:
    """Backtests and signal statistics on the coin's own history (see crypto_analysis.py)."""
    dates, closes = [d for d, _ in hist], [c for _, c in hist]
    out: dict = {}
    bt = ca.trend_backtest(dates, closes, curves=curves)
    if bt:
        out["bt"] = bt
    sig = ca.signal_stats(dates, closes)
    if sig:
        out["sig"] = sig
    may = ca.mayer(closes, price)
    if may:
        out["may"] = may
    out["since"] = dates[0] if dates else None
    return out


# ------------------------------------------------------------------ main

def build(top: int = 250, extra: dict | None = None) -> dict:
    """extra (optional) receives the daily histories and their sources for the signal tracking."""
    started = time.monotonic()
    markets = coingecko_markets(top)
    log.info("CoinGecko: %d coins", len(markets))
    flags = coingecko_categories()
    try:
        pairs = binance_pairs()
    except Exception as exc:
        log.warning("Binance exchange info not available: %s", exc)
        pairs = set()

    histories: dict[str, list[tuple[str, float]]] = {}
    sources: dict[str, str] = {}

    def from_binance(c: dict):
        pair = c["symbol"].upper() + "USDT"
        if pair not in pairs:
            return c["id"], None
        try:
            closes = binance_daily(pair)
        except Exception as exc:
            log.warning("klines %s: %s", pair, exc)
            return c["id"], None
        # yesterday's close vs. today's price – symbol clashes show up as huge differences
        return c["id"], (pair, closes) if _plausible(closes, c.get("current_price")) else None

    with ThreadPoolExecutor(max_workers=4) as pool:
        for cid, res in pool.map(from_binance, markets):
            if res:
                sources[cid], histories[cid] = res

    missing = [c for c in markets if c["id"] not in histories]
    if missing:
        ysyms = {c["symbol"].upper() + "-USD": c for c in missing}
        try:
            for ysym, closes in yahoo_daily(list(ysyms)).items():
                c = ysyms[ysym]
                if _plausible(closes, c.get("current_price")):
                    histories[c["id"]], sources[c["id"]] = closes, "yahoo:" + ysym
        except Exception as exc:
            log.warning("Yahoo history not available: %s", exc)
    log.info("histories: %d/%d (%d Binance)", len(histories), len(markets),
             sum(1 for s in sources.values() if not s.startswith("yahoo:")))

    coins = []
    for c in markets:
        price = c.get("current_price")
        spark = ((c.get("sparkline_in_7d") or {}).get("price") or [])[::4]  # 4-hourly
        flag = flags.get(c["id"])
        name = (c.get("name") or "").lower()
        if not flag and any(w in name for w in ("wrapped", "bridged", "staked ")):
            flag = "wrapped"
        rec = {
            "id": c["id"], "sym": (c.get("symbol") or "").upper(), "n": c.get("name"),
            "img": c.get("image"), "rank": c.get("market_cap_rank"),
            "px": price, "mcap": c.get("market_cap"), "fdv": c.get("fully_diluted_valuation"),
            "vol": c.get("total_volume"), "circ": c.get("circulating_supply"),
            "supply": c.get("total_supply"), "max": c.get("max_supply"),
            "ath": c.get("ath"), "athD": (c.get("ath_date") or "")[:10] or None,
            "c24": c.get("price_change_percentage_24h_in_currency"),
            "c7": c.get("price_change_percentage_7d_in_currency"),
            "c30": c.get("price_change_percentage_30d_in_currency"),
            "c1y": c.get("price_change_percentage_1y_in_currency"),
            "spark": [round(p, 8) for p in spark if p] or None,
            "flag": flag, "src": sources.get(c["id"]),
        }
        if c["id"] in histories and price:
            hist = histories[c["id"]]
            rec.update(indicators([x for _, x in hist], price))
            rec["trend"] = trend(price, rec.get("ma50"), rec.get("ma200"))
            rec.update(analysis(hist, price, curves=(c.get("market_cap_rank") or 999) <= 30))
        coins.append({k: v for k, v in rec.items() if v is not None})

    # performance vs. Bitcoin and momentum ranking (only real coins)
    btc = next((c for c in coins if c["id"] == "bitcoin"), {})
    for c in coins:
        for d in (30, 90):
            if c.get(f"r{d}") is not None and btc.get(f"r{d}") is not None:
                c[f"rb{d}"] = round((1 + c[f"r{d}"]) / (1 + btc[f"r{d}"]) - 1, 4)
    # momentum rank: short-term (14/21/30 days) – the horizon that worked in the rank test below
    real = [c for c in coins if not c.get("flag")]
    parts = {f"r{d}": percentile_ranks({c["id"]: c.get(f"r{d}") for c in real}) for d in ca.MOM_DAYS}
    for c in real:
        vals = [parts[k].get(c["id"]) for k in parts]
        if all(v is not None for v in vals):
            c["mom"] = round(sum(vals) / len(vals))

    # altcoin season: share of the 50 largest coins (without Bitcoin) that beat Bitcoin over 90 days
    alts = [c for c in real if c["id"] != "bitcoin" and c.get("rb90") is not None][:50]
    season = round(sum(1 for c in alts if c["rb90"] > 0) / len(alts) * 100) if alts else None

    # evidence over all real coins with at least ~1.1 years of history
    flagged = {c["id"] for c in coins if c.get("flag")}
    per_coin = [ca.signal_returns([x for _, x in h]) for cid, h in histories.items()
                if cid not in flagged and len(h) >= 400]
    backtests = [c["bt"] for c in coins if c.get("bt") and not c.get("flag")]

    # Bitcoin cycle gauges and Bitcoin's returns after each Fear & Greed zone
    evidence = ca.pooled(per_coin, backtests)
    # ranking test only with Binance histories: liquid coins and clean daily data
    real_hist = {cid: h for cid, h in histories.items()
                 if cid not in flagged and not sources.get(cid, "yahoo:").startswith("yahoo:")}
    evidence["rank"] = {
        "mom": ca.rank_test(real_hist, 7, 0.0),
        "score": ca.rank_test(real_hist, 7, SCORE_TREND),
        "score23": ca.rank_test(real_hist, 7, SCORE_TREND, since="2023-01-01"),
    }
    market: dict = {"evidence": evidence}
    btc_hist = histories.get("bitcoin")
    if btc_hist and btc.get("px"):
        market["btc"] = ca.btc_cycle([x for _, x in btc_hist], btc["px"])
        try:
            fng = ca.fng_stats(fear_greed_history(), dict(btc_hist))
            if fng:
                market["fng"] = fng
        except Exception as exc:
            log.warning("Fear & Greed history not available: %s", exc)

    if extra is not None:
        extra.update(histories=histories, sources=sources)
    log.info("done in %.0fs", time.monotonic() - started)
    return {
        "t": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "core": CORE, "altSeason": season, "altN": len(alts), "market": market, "coins": coins,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=Path("crypto-data/coins.json"))
    parser.add_argument("--top", type=int, default=250)
    parser.add_argument("--signals", type=Path, default=None,
                        help="directory of the branch crypto-signals (signal tracking + cross-check)")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    extra: dict = {}
    data = build(args.top, extra)
    with_hist = sum(1 for c in data["coins"] if "ma50" in c)
    if with_hist < len(data["coins"]) * 0.3:
        log.error("only %d of %d coins with price history – nothing is published", with_hist, len(data["coins"]))
        return 1
    args.out.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    args.out.write_text(text, encoding="utf-8")
    log.info("wrote %d coins (%d with indicators, %.0f KB)", len(data["coins"]), with_hist, len(text) / 1024)
    if args.signals:
        from . import crypto_signals
        try:  # a problem here must not stop the coin data
            crypto_signals.write(args.signals, extra["histories"], data["coins"], extra["sources"])
        except Exception:
            log.exception("crypto signals failed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
