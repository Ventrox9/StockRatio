"""CryptoRatio signal tracking ("paper trading" without money) and the cross-check of all score bands.

Same principle as stockratio/signals.py for stocks: an episode starts on the first day a coin carries a
signal and ends on the first day without it. If the signal comes back within REOPEN_DAYS the old episode
continues. Entry price is the daily close (UTC) of the signal day; the development is measured further after
the end – what counts is what happened *after* the signal. The website adds the live price.

Signals:
  buy  Krypto-Score >= 75 ("Kaufkandidat"): 70 % short-term momentum rank, 30 % trend – the score of the website
  up   Aufwärtstrend: price and 50-day line above the 200-day line

The score only needs daily closes, so the first run reconstructs the last BACKFILL_DAYS days ("bf" = rückwirkend).
Survivorship: only coins in today's top 250 are known – coins that fell out of the list are missing, which makes
backfilled numbers somewhat too good.

The cross-check ("Gegenprobe") looks at *all* coins: grouped by the score they had on a start day, how did each
group do since then? Once for a few fixed start days (7 … 365 days ago) and once averaged over every week since
2023 (30 and 90 days holding) – does a good score really beat a bad one?

State lives in the branch `crypto-signals` (signals.json + cohorts.json), see .github/workflows/crypto.yml.
"""

from __future__ import annotations

import json
import logging
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from statistics import median

from . import crypto_analysis as ca

log = logging.getLogger(__name__)

KINDS = {"buy": "Krypto-Score ≥ 75", "up": "Aufwärtstrend"}
BUY_SCORE = 75
HORIZONS = (7, 30, 90, 180)  # days
REOPEN_DAYS = 7
TRACK_DAYS = 400  # prices of older episodes are no longer updated
BACKFILL_DAYS = 90
MIN_COINS = 20  # fewer coins on a day -> no ranking
SCORE_TREND = 0.3
# score bands = labels of the website (crypto.js SCORE_LABELS)
BANDS = [("strong", 75, "Kaufkandidat"), ("pos", 60, "Positiv"), ("neu", 40, "Neutral"),
         ("neg", 25, "Negativ"), ("avoid", 0, "Meiden")]
COHORT_DAYS = (7, 30, 90, 180, 365)
TYPICAL_SINCE = "2023-01-01"
TYPICAL_HOLDS = (30, 90)
TYPICAL_CAP = (-0.95, 3.0)  # one coin counts between −95 % and +300 % (bad ticks) in the long test


def band_of(score: float) -> str:
    return next(key for key, lo, _ in BANDS if score >= lo)


# ------------------------------------------------------------------ daily scores from closes

Prep = dict  # cid -> (date index, closes, ma50, ma200)


def prepare(histories: dict[str, list[tuple[str, float]]]) -> Prep:
    out = {}
    for cid, h in histories.items():
        closes = [c for _, c in h]
        if len(closes) <= max(ca.MOM_DAYS):
            continue
        out[cid] = ({d: i for i, (d, _) in enumerate(h)}, closes, ca.sma(closes, 50), ca.sma(closes, 200))
    return out


def day_scores(prep: Prep, day: str) -> dict[str, dict]:
    """Krypto-Score of every coin on one day – only closes up to that day are used. Same formula as the live
    score: momentum = mean percentile of the 14/21/30-day returns among all coins, plus 30 % trend."""
    rows = []
    for cid, (idx, closes, _, _) in prep.items():
        i = idx.get(day)
        if i is None or i < max(ca.MOM_DAYS):
            continue
        rows.append((cid, i, [closes[i] / closes[i - n] - 1 for n in ca.MOM_DAYS]))
    if len(rows) < MIN_COINS:
        return {}
    pct = [ca.percentiles([r[2][j] for r in rows]) for j in range(len(ca.MOM_DAYS))]
    out = {}
    for k, (cid, i, _) in enumerate(rows):
        _, closes, ma50, ma200 = prep[cid]
        t = ca.trend_state(closes[i], ma50[i], ma200[i])
        mom = round(sum(p[k] for p in pct) / len(pct) * 100)
        sc = round((1 - SCORE_TREND) * mom + SCORE_TREND * 100 * ca.TREND_POINTS[t]) if t else None
        out[cid] = {"px": closes[i], "t": t, "mom": mom, "sc": sc, "i": i}
    return out


def is_signal(kind: str, row: dict) -> bool:
    if kind == "buy":
        return row.get("sc") is not None and row["sc"] >= BUY_SCORE
    if kind == "up":
        return row.get("t") == "up"
    raise ValueError(kind)


# ------------------------------------------------------------------ episodes

def _new(kind: str, cid: str, meta: dict, day: str, row: dict, bf: bool) -> dict:
    return {
        "id": f"{kind}:{cid}:{day}", "k": kind, "c": cid, "sym": meta.get("sym"), "n": meta.get("n"),
        "d0": day, "p0": row["px"], "b0": None, "sc0": row.get("sc"), "bf": 1 if bf else 0,
        "d1": None, "p1": None, "hi": None, "lo": None, "last": None, "lastD": None, "r": {}, "rb": {},
    }


def step_day(state: dict, prep: Prep, day: str, meta: dict[str, dict], bf: bool,
             skip: set | None = None) -> dict[str, int]:
    """Decide the signals of one completed day. `skip`: (kind, coin) that already carried the signal before the
    backfill started – their real start is unknown, so they only count once the signal is gone and comes back."""
    stats = {"new": 0, "ended": 0, "reopened": 0}
    scores = day_scores(prep, day)
    if not scores:
        return stats
    open_eps = {(e["k"], e["c"]): e for e in state["e"] if not e["d1"]}
    for (_, cid), ep in open_eps.items():
        if cid not in meta:  # left the top 250 (or became a stablecoin/wrapped token)
            ep["d1"] = day
            stats["ended"] += 1
    d = date.fromisoformat(day)
    for kind in KINDS:
        for cid, row in scores.items():
            if cid not in meta:
                continue
            ep = open_eps.get((kind, cid))
            active = is_signal(kind, row)
            if skip is not None and (kind, cid) in skip:
                if not active:
                    skip.discard((kind, cid))
                continue
            if ep and not active:
                ep.update(d1=day, p1=row["px"], sc1=row.get("sc"))
                stats["ended"] += 1
            elif not ep and active:
                recent = [e for e in state["e"] if e["k"] == kind and e["c"] == cid and e["d1"]
                          and (d - date.fromisoformat(e["d1"])).days <= REOPEN_DAYS]
                if recent:
                    ep = max(recent, key=lambda e: e["d1"])
                    for key in ("p1", "sc1"):
                        ep.pop(key, None)
                    ep["d1"] = None
                    stats["reopened"] += 1
                else:
                    state["e"].append(_new(kind, cid, meta[cid], day, row, bf))
                    stats["new"] += 1
    return stats


def _on_or_before(series: list[tuple[str, float]], day: str) -> float | None:
    val = None
    for d, c in series:
        if d > day:
            break
        val = c
    return val


def update_prices(state: dict, histories: dict[str, list[tuple[str, float]]], last_day: str) -> None:
    btc = [(d, c) for d, c in histories.get("bitcoin") or [] if d <= last_day]
    today = date.fromisoformat(last_day)
    for ep in state["e"]:
        if (today - date.fromisoformat(ep["d0"])).days > TRACK_DAYS:
            continue
        series = [(d, c) for d, c in histories.get(ep["c"]) or [] if d <= last_day]
        if not series or not ep.get("p0"):
            continue
        d0, p0 = ep["d0"], ep["p0"]
        if ep.get("b0") is None and btc:
            ep["b0"] = _on_or_before(btc, d0)
        after = [c for d, c in series if d > d0]
        ep["lastD"], ep["last"] = series[-1]
        if after:
            ep["hi"] = round(max(after) / p0 - 1, 4)
            ep["lo"] = round(min(after) / p0 - 1, 4)
        for n in HORIZONS:
            target = (date.fromisoformat(d0) + timedelta(days=n)).isoformat()
            if target > series[-1][0]:
                continue
            c = _on_or_before(series, target)
            if c:
                ep["r"][str(n)] = round(c / p0 - 1, 4)
            bc = _on_or_before(btc, target) if btc else None
            if bc and ep.get("b0"):
                ep["rb"][str(n)] = round(bc / ep["b0"] - 1, 4)


# ------------------------------------------------------------------ cross-check of all score bands

def _band_stats(rets: list[float]) -> list:
    """[number of coins, average, median, share in plus]"""
    if not rets:
        return [0, None, None, None]
    return [len(rets), round(sum(rets) / len(rets), 4), round(median(rets), 4),
            round(sum(r > 0 for r in rets) / len(rets), 3)]


def cohorts(prep: Prep, last_day: str, days: tuple[int, ...] = COHORT_DAYS) -> list[dict]:
    """All coins by the score band they had `h` days ago and their return until the last close."""
    out = []
    btc = prep.get("bitcoin")
    for h in days:
        start = (date.fromisoformat(last_day) - timedelta(days=h)).isoformat()
        scores = day_scores(prep, start)
        rows = []
        for cid, row in scores.items():
            if row["sc"] is None:
                continue
            idx, closes, _, _ = prep[cid]
            j = idx.get(last_day)
            if j is None:
                continue
            rows.append([cid, row["sc"], round(closes[j] / row["px"] - 1, 4)])
        if len(rows) < MIN_COINS:
            continue
        rows.sort(key=lambda r: -r[1])
        b_ret = None
        if btc and start in btc[0] and last_day in btc[0]:
            b_ret = round(btc[1][btc[0][last_day]] / btc[1][btc[0][start]] - 1, 4)
        out.append({
            "h": h, "d": start, "btc": b_ret, "rows": rows,
            "all": _band_stats([r[2] for r in rows]),
            "bands": {key: _band_stats([r[2] for r in rows if band_of(r[1]) == key]) for key, _, _ in BANDS},
        })
    return out


def typical(prep: Prep, since: str = TYPICAL_SINCE, holds: tuple[int, ...] = TYPICAL_HOLDS, step: int = 7) -> dict | None:
    """Every `step` days since `since`: score all coins, then the return of every band after 30 / 90 days.
    Per band: average return of an equal-weight basket (mean over all start days), the share of coins in plus
    and how often the band beat the average of all coins. Only closes known on the start day are used."""
    all_days = sorted({d for idx, _, _, _ in prep.values() for d in idx if d >= since})
    if not all_days:
        return None
    lo, hi = TYPICAL_CAP
    res = {str(h): {key: {"avg": [], "pos": 0, "n": 0, "beat": 0} for key, _, _ in BANDS} for h in holds}
    starts = 0
    for k in range(0, len(all_days), step):
        day = all_days[k]
        scores = day_scores(prep, day)
        if not scores:
            continue
        used = False
        for h in holds:
            by_band: dict[str, list[float]] = {}
            for cid, row in scores.items():
                if row["sc"] is None:
                    continue
                _, closes, _, _ = prep[cid]
                j = row["i"] + h
                if j >= len(closes):
                    continue
                r = min(max(closes[j] / row["px"] - 1, lo), hi)
                by_band.setdefault(band_of(row["sc"]), []).append(r)
            every = [r for v in by_band.values() for r in v]
            if len(every) < MIN_COINS:
                continue
            used = True
            mean_all = sum(every) / len(every)
            for key, rets in by_band.items():
                b = res[str(h)][key]
                avg = sum(rets) / len(rets)
                b["avg"].append(avg)
                b["pos"] += sum(r > 0 for r in rets)
                b["n"] += len(rets)
                b["beat"] += avg > mean_all
        starts += used
    if starts < 12:
        return None
    out: dict = {"from": all_days[0], "starts": starts, "step": step}
    for h in holds:
        out[str(h)] = {}
        for key, b in res[str(h)].items():
            if not b["avg"]:
                continue
            out[str(h)][key] = {
                "avg": round(sum(b["avg"]) / len(b["avg"]), 4),  # Ø return of the band basket
                "med": round(median(b["avg"]), 4),  # median start day
                "pos": round(b["pos"] / b["n"], 3),  # share of single coins in plus
                "beat": round(b["beat"] / len(b["avg"]), 3),  # share of start days better than all coins
                "n": len(b["avg"]), "coins": round(b["n"] / len(b["avg"]), 1),
            }
    return out


# ------------------------------------------------------------------ main

def last_complete_day(histories: dict[str, list[tuple[str, float]]], today: date) -> str | None:
    btc = histories.get("bitcoin") or []
    days = [d for d, _ in btc if d < today.isoformat()]
    return days[-1] if days else None


def run(state: dict, histories: dict[str, list[tuple[str, float]]], coins: list[dict],
        today: date | None = None) -> tuple[dict, bool]:
    """Returns the state and whether a new day was processed."""
    today = today or datetime.now(timezone.utc).date()
    state.setdefault("e", [])
    meta = {c["id"]: c for c in coins if not c.get("flag")}
    hist = {cid: [(d, c) for d, c in h if d < today.isoformat()] for cid, h in histories.items() if cid in meta}
    last = last_complete_day(hist, today)
    if not last:
        log.warning("crypto signals: no Bitcoin history – nothing to do")
        return state, False
    prep = prepare(hist)
    done = state.get("day")
    skip = None
    if not done:  # first run: reconstruct the last BACKFILL_DAYS days
        state["since"] = last
        done = (date.fromisoformat(last) - timedelta(days=BACKFILL_DAYS)).isoformat()
        first = day_scores(prep, done)
        skip = {(k, cid) for cid, row in first.items() if cid in meta for k in KINDS if is_signal(k, row)}
    days = sorted({d for d, _ in hist["bitcoin"] if done < d <= last})
    total = {"new": 0, "ended": 0, "reopened": 0}
    for day in days:
        stats = step_day(state, prep, day, meta, bf=day < state["since"], skip=skip)
        for k, v in stats.items():
            total[k] += v
    if not days:
        return state, False
    log.info("crypto signals: %d day(s) up to %s – %s, %d episodes in total", len(days), last, total, len(state["e"]))
    update_prices(state, hist, last)
    btc = hist["bitcoin"][-1]
    state.update(day=last, btc={"d": btc[0], "c": btc[1]}, kinds=KINDS, horizons=list(HORIZONS),
                 updated=datetime.now(timezone.utc).isoformat(timespec="minutes"))
    state["e"].sort(key=lambda e: (e["d0"], e["c"]), reverse=True)
    return state, True


def write(directory: Path, histories: dict[str, list[tuple[str, float]]], coins: list[dict],
          sources: dict[str, str] | None = None) -> None:
    """Update signals.json and cohorts.json in `directory` (the checked-out branch crypto-signals)."""
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / "signals.json"
    state = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    state, changed = run(state, histories, coins)
    if not changed:
        log.info("crypto signals: no new completed day")
        return
    path.write_text(json.dumps(state, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # cross-check: only coins with Binance history (clean daily data), like the ranking test
    real = {c["id"] for c in coins if not c.get("flag")}
    clean = {cid: [(d, c) for d, c in h if d <= state["day"]] for cid, h in histories.items()
             if cid in real and (sources is None or not sources.get(cid, "yahoo:").startswith("yahoo:"))}
    prep = prepare(clean)
    out = {
        "day": state["day"], "bands": [[k, lo, name] for k, lo, name in BANDS],
        "cohorts": cohorts(prep, state["day"]), "typical": typical(prep),
        "coins": len(prep),
    }
    text = json.dumps(out, ensure_ascii=False, separators=(",", ":"))
    (directory / "cohorts.json").write_text(text, encoding="utf-8")
    log.info("crypto signals: %d episodes, cross-check %.0f KB", len(state["e"]), len(text) / 1024)
