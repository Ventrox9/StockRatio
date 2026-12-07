"""Signal tracking – "paper trading" without money.

After every daily build this script records which stocks currently carry a buy signal and how
their price developed since the signal appeared. The history lives in the branch `signals`
(signals.json, one commit per day) and is published with the website as data/signals.json.

Signal types (a stock can carry several at once):
  score95    StockRatio-Score >= 95
  strongbuy  analyst consensus "Starker Kauf" (mean <= 1.5, at least 3 analysts)
  buy        "Starkes Kaufsignal" – same rule as the push notification (notify-core.js):
             score >= 90, consensus <= 2.0 with >= 5 analysts, valuation pillar >= 40

An episode starts on the first day a signal is seen and ends on the first day it is gone.
If the same signal comes back within REOPEN_DAYS the old episode continues (no flicker).
Prices are taken from the daily history: entry close, highest / lowest close since the signal,
returns after 7/30/90/180 calendar days and the S&P 500 over the same days for comparison.

On the very first run analyst signals of the last 3 months are reconstructed from Yahoo's
monthly recommendation history ("bf": backfilled, see past_consensus). Score signals can't be reconstructed –
they are tracked from the first run on.

Run:  python -m stockratio.signals --stocks site/data/stocks.json --state signals/signals.json \
          --out site/data/signals.json
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

log = logging.getLogger(__name__)

TYPES = {
    "score95": "Score ≥ 95",
    "strongbuy": "Analysten: Starker Kauf",
    "buy": "Starkes Kaufsignal",
}
HORIZONS = (7, 30, 90, 180)  # calendar days
REOPEN_DAYS = 7
TRACK_DAYS = 400  # prices of older episodes are no longer updated
INDEX = "^GSPC"


# ------------------------------------------------------------------ signal rules

def is_signal(kind: str, s: dict) -> bool:
    if s.get("type") == "ETF":
        return False
    score, rec, n = s.get("score"), s.get("rec"), s.get("nA") or 0
    if kind == "score95":
        return score is not None and score >= 95
    if kind == "strongbuy":
        return rec is not None and rec <= 1.5 and n >= 3
    if kind == "buy":
        return (score is not None and score >= 90 and rec is not None and rec <= 2.0 and n >= 5
                and (s.get("sVal") or 0) >= 40)
    raise ValueError(kind)


def dist_mean(dist: list[int] | None) -> float | None:
    """Mean rating of a distribution [strong buy, buy, hold, sell, strong sell] (1 = strong buy)."""
    if not dist or sum(dist) < 3:
        return None
    return sum((i + 1) * n for i, n in enumerate(dist)) / sum(dist)


def past_consensus(s: dict, past: list[int] | None) -> float | None:
    """Yahoo's consensus (rec) comes from more analysts than its monthly distribution. The past
    consensus is estimated as today's consensus shifted by the change of the distribution's mean."""
    now, then = dist_mean(s.get("dist")), dist_mean(past)
    if s.get("rec") is None or now is None or then is None:
        return None
    return s["rec"] + (then - now)


def market_day(now: datetime | None = None) -> date:
    """Trading date of the data: the build runs after the US close (also when GitHub starts it late)."""
    return (now or datetime.now(timezone.utc)).astimezone(ZoneInfo("America/New_York")).date()


def months_ago(day: date, months: int) -> date:
    y, m = divmod(day.month - 1 - months, 12)
    year, month = day.year + y, m + 1
    for d in (day.day, 30, 29, 28):
        try:
            return date(year, month, d)
        except ValueError:
            continue
    raise ValueError(day)


# ------------------------------------------------------------------ episodes

def _new(kind: str, s: dict, d0: date, p0: float | None, backfilled: bool = False) -> dict:
    return {
        "id": f"{kind}:{s['s']}:{d0.isoformat()}",
        "k": kind, "s": s["s"], "n": s.get("n"), "cur": s.get("cur"),
        "d0": d0.isoformat(), "p0": p0, "sp0": None,
        "sc0": s.get("score") if not backfilled else None,
        "rec0": s.get("rec") if not backfilled else None,
        "lab0": s.get("label") if not backfilled else None,
        "bf": 1 if backfilled else 0,
        "d1": None, "p1": None,
        "hi": None, "lo": None, "last": None, "lastD": None, "r": {}, "rs": {},
    }


def backfill(state: dict, stocks: list[dict], today: date) -> int:
    """Analyst signals of the last 3 months from Yahoo's monthly recommendation trend."""
    added = 0
    for s in stocks:
        hist = s.get("distH") or []
        if s.get("type") == "ETF" or len(hist) < 3:
            continue
        # oldest first: 3, 2, 1 months ago, then today
        flags = [(past_consensus(s, h) or 9) <= 1.5 for h in (hist[2], hist[1], hist[0])]
        flags.append(is_signal("strongbuy", s))
        ep = None
        for i, flag in enumerate(flags):
            months = 3 - i
            day = months_ago(today, months) if months else today
            if flag and ep is None and months:
                ep = _new("strongbuy", s, day, None, backfilled=True)
            elif not flag and ep is not None:
                ep["d1"] = day.isoformat()
                state["e"].append(ep)
                added += 1
                ep = None
        if ep is not None:
            state["e"].append(ep)
            added += 1
    return added


def update_episodes(state: dict, stocks: list[dict], today: date) -> dict[str, int]:
    by_sym = {s["s"]: s for s in stocks}
    stats = {"new": 0, "ended": 0, "reopened": 0}
    open_eps = {(e["k"], e["s"]): e for e in state["e"] if not e["d1"]}
    day = today.isoformat()

    # stocks that left the screener: their open signals end
    for (kind, sym), ep in open_eps.items():
        if sym not in by_sym:
            ep["d1"] = day
            stats["ended"] += 1

    for kind in TYPES:
        for s in stocks:
            if s.get("stale"):
                continue  # data of an older day – no decision
            ep = open_eps.get((kind, s["s"]))
            active = is_signal(kind, s)
            if ep and not active:
                ep.update(d1=day, p1=s.get("px"), sc1=s.get("score"), rec1=s.get("rec"))
                stats["ended"] += 1
            elif not ep and active:
                recent = [e for e in state["e"] if e["k"] == kind and e["s"] == s["s"] and e["d1"]
                          and (today - date.fromisoformat(e["d1"])).days <= REOPEN_DAYS]
                if recent:
                    ep = max(recent, key=lambda e: e["d1"])
                    for key in ("d1", "p1", "sc1", "rec1"):
                        ep.pop(key, None)
                    ep["d1"] = None
                    stats["reopened"] += 1
                else:
                    state["e"].append(_new(kind, s, today, s.get("px")))
                    stats["new"] += 1
    return stats


# ------------------------------------------------------------------ prices

def _on_or_before(series: list[tuple[str, float]], day: str) -> float | None:
    val = None
    for d, c in series:
        if d > day:
            break
        val = c
    return val


def update_prices(state: dict, hist: dict[str, list[tuple[str, float]]], today: date) -> None:
    sp = hist.get(INDEX) or []
    for ep in state["e"]:
        if (today - date.fromisoformat(ep["d0"])).days > TRACK_DAYS:
            continue
        series = hist.get(ep["s"])
        if not series:
            continue
        d0 = ep["d0"]
        if ep["p0"] is None:  # backfilled: close on the signal day
            ep["p0"] = _on_or_before(series, d0) or next((c for d, c in series if d >= d0), None)
        if ep["sp0"] is None and sp:
            ep["sp0"] = _on_or_before(sp, d0)
        p0 = ep["p0"]
        if not p0:
            continue
        if ep["d1"] and ep.get("p1") is None:
            ep["p1"] = _on_or_before(series, ep["d1"])
        after = [c for d, c in series if d > d0]
        last_d, last = series[-1]
        ep["last"], ep["lastD"] = last, last_d
        if after:
            ep["hi"] = round(max(after) / p0 - 1, 4)
            ep["lo"] = round(min(after) / p0 - 1, 4)
        for n in HORIZONS:
            target = (date.fromisoformat(d0) + timedelta(days=n)).isoformat()
            if target > last_d:
                continue
            c = _on_or_before(series, target)
            if c:
                ep["r"][str(n)] = round(c / p0 - 1, 4)
            spc = _on_or_before(sp, target) if sp else None
            if spc and ep["sp0"]:
                ep["rs"][str(n)] = round(spc / ep["sp0"] - 1, 4)


def fetch_history(symbols: list[str], range_: str = "2y") -> dict[str, list[tuple[str, float]]]:
    """Daily closes by exchange-local date."""
    from .live import fetch
    from .yahoo import YahooClient

    out: dict[str, list[tuple[str, float]]] = {}
    for sym, entry in fetch(YahooClient(max_retries=4), symbols, range_, "1d").items():
        offset = int(entry["meta"].get("gmtoffset") or 0)
        series: dict[str, float] = {}
        for t, c in zip(entry["t"], entry["c"]):
            series[datetime.fromtimestamp(t + offset, timezone.utc).date().isoformat()] = c
        out[sym] = sorted(series.items())
    return out


# ------------------------------------------------------------------ daily archive

ARCHIVE_COLUMNS = ["s", "score", "sVal", "sQual", "sGrow", "sAna", "sMom", "px", "cur", "rec", "nA",
                   "fpe", "peg", "up", "rev90", "r52", "mcap", "sec"]


def snapshot(stocks: list[dict], day: date) -> dict:
    """Score, pillars, price and the main ratios of every stock on one day – kept so that any rule
    ("score >= 90", "only valuation + quality", other weights …) can be tested later against what
    the prices did afterwards. About 100 KB per day."""
    rows = [[s.get(c) for c in ARCHIVE_COLUMNS] for s in stocks if s.get("type") != "ETF"
            and not s.get("stale")]
    return {"day": day.isoformat(), "columns": ARCHIVE_COLUMNS, "rows": rows}


# ------------------------------------------------------------------ cross-check of all score bands

BANDS = [("strong", 90, "Kaufkandidat"), ("pos", 70, "Positiv"), ("neu", 30, "Neutral"),
         ("neg", 10, "Negativ"), ("avoid", 0, "Meiden")]  # = LABELS in scoring.py
COHORT_DAYS = (7, 30, 90, 180, 365)


def _band_stats(rets: list[float]) -> list:
    """[number of stocks, average, median, share in plus]"""
    if not rets:
        return [0, None, None, None]
    s = sorted(rets)
    mid = len(s) // 2
    med = s[mid] if len(s) % 2 else (s[mid - 1] + s[mid]) / 2
    return [len(s), round(sum(s) / len(s), 4), round(med, 4), round(sum(r > 0 for r in s) / len(s), 3)]


def cohorts(archive: Path, stocks: list[dict], today: date,
            sp: list[tuple[str, float]] | None = None) -> dict:
    """Cross-check: *all* stocks grouped by the score they had on an earlier day of the archive and their
    return since then (current price, same currency) – do good scores really beat bad ones?
    Start days: the first archive day and the archive day closest to 7/30/90/180/365 days ago."""
    files = sorted(archive.glob("*.json")) if archive and archive.exists() else []
    days = [f.stem for f in files if f.stem < today.isoformat()]
    picks = []
    if days:
        picks.append(days[0])
        for h in COHORT_DAYS:
            target = (today - timedelta(days=h)).isoformat()
            older = [d for d in days if d <= target]
            if older:
                picks.append(older[-1])
    now = {s["s"]: s for s in stocks if s.get("px") and not s.get("stale")}
    sp_now = sp[-1][1] if sp else None
    out = []
    for day in sorted(set(picks), reverse=True):
        snap = json.loads((archive / f"{day}.json").read_text(encoding="utf-8"))
        col = {c: i for i, c in enumerate(snap["columns"])}
        rows = []
        for r in snap["rows"]:
            sym, sc, px, cur = r[col["s"]], r[col["score"]], r[col["px"]], r[col["cur"]]
            s = now.get(sym)
            if sc is None or not px or not s or s.get("cur") != cur:
                continue
            rows.append([sym, round(sc), round(s["px"] / px - 1, 4)])
        if not rows:
            continue
        rows.sort(key=lambda r: -r[1])
        sp0 = _on_or_before(sp, day) if sp else None
        band = lambda v: next(k for k, lo, _ in BANDS if v >= lo)  # noqa: E731
        out.append({
            "d": day, "age": (today - date.fromisoformat(day)).days, "first": day == days[0],
            "sp": round(sp_now / sp0 - 1, 4) if sp0 and sp_now else None, "rows": rows,
            "all": _band_stats([r[2] for r in rows]),
            "bands": {k: _band_stats([r[2] for r in rows if band(r[1]) == k]) for k, _, _ in BANDS},
        })
    return {"day": today.isoformat(), "start": days[0] if days else today.isoformat(),
            "bands": [[k, lo, name] for k, lo, name in BANDS], "cohorts": out}


# ------------------------------------------------------------------ main

def run(state: dict, stocks: list[dict], today: date, history=fetch_history, keep: dict | None = None) -> dict:
    state.setdefault("e", [])
    if not state.get("since"):
        state["since"] = today.isoformat()
        n = backfill(state, stocks, today)
        log.info("backfilled %d analyst signals (last 3 months)", n)
    stats = update_episodes(state, stocks, today)
    log.info("signals: %s, %d episodes in total", stats, len(state["e"]))

    syms = sorted({e["s"] for e in state["e"]
                   if (today - date.fromisoformat(e["d0"])).days <= TRACK_DAYS} | {INDEX})
    oldest = min((date.fromisoformat(e["d0"]) for e in state["e"]), default=today)
    range_ = "1y" if (today - oldest).days < 300 else "2y"
    try:
        hist = history(syms, range_) if history else {}
        update_prices(state, hist, today)
        if hist.get(INDEX):
            state["sp"] = {"d": hist[INDEX][-1][0], "c": hist[INDEX][-1][1]}
            if keep is not None:
                keep["sp"] = hist[INDEX]
    except Exception as exc:  # prices are refreshed on the next run
        log.warning("price history not available: %s", exc)

    state.update(updated=datetime.now(timezone.utc).isoformat(timespec="minutes"),
                 day=today.isoformat(), types=TYPES, horizons=list(HORIZONS))
    state["e"].sort(key=lambda e: (e["d0"], e["s"]), reverse=True)
    return state


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--stocks", type=Path, default=Path("site/data/stocks.json"))
    parser.add_argument("--state", type=Path, default=Path("signals/signals.json"))
    parser.add_argument("--out", type=Path, default=Path("site/data/signals.json"))
    parser.add_argument("--archive", type=Path, default=None,
                        help="directory for the daily snapshot (archive/YYYY-MM-DD.json)")
    parser.add_argument("--cohorts", type=Path, default=None,
                        help="cross-check of all score bands from the archive (e.g. site/data/cohorts.json)")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")

    stocks = json.loads(args.stocks.read_text(encoding="utf-8")).get("stocks", [])
    state = json.loads(args.state.read_text(encoding="utf-8")) if args.state.exists() else {}
    today = market_day()
    keep: dict = {}
    state = run(state, stocks, today, keep=keep)
    if args.archive:
        snap = snapshot(stocks, today)
        path = args.archive / f"{today.isoformat()}.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(snap, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        log.info("archived %d stocks to %s", len(snap["rows"]), path)
    if args.cohorts and args.archive:
        try:
            co = cohorts(args.archive, stocks, today, keep.get("sp"))
            args.cohorts.parent.mkdir(parents=True, exist_ok=True)
            args.cohorts.write_text(json.dumps(co, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
            log.info("cross-check: %d start days", len(co["cohorts"]))
        except Exception:
            log.exception("cross-check failed")
    text = json.dumps(state, ensure_ascii=False, separators=(",", ":"))
    for path in (args.state, args.out):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    log.info("wrote %d episodes (%.0f KB)", len(state["e"]), len(text) / 1024)
    return 0


if __name__ == "__main__":
    sys.exit(main())
