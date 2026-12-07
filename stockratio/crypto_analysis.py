"""CryptoRatio – signals that are tested on each coin's own price history.

Everything here works on completed daily closes (oldest first) with their dates and only uses
information that was known on the day of a signal (no look-ahead):

* trend_backtest   Trend following with the 200-day line (Faber 2007; time-series momentum,
                   Moskowitz/Ooi/Pedersen 2012): invested while the close is above its 200-day
                   average, otherwise in cash – compared with buy & hold, incl. 0.1 % per trade.
* signal_stats     What happened 30 and 90 days after classic signals – RSI below 30, close
                   crossing above the 200-day line, golden cross (50- over 200-day line) –
                   compared with an average day ("all").
* pooled           The same statistics over all coins together – the broad evidence.
* rank_test        Does the ranking work? Strongest vs. weakest fifth of all coins, week by week.
* mayer            Price / 200-day average and where today's value ranks in the coin's history.
* btc_cycle        Bitcoin cycle gauges: 200-week average, Pi Cycle Top (111-day vs. 2 × 350-day).
* fng_stats        Bitcoin's returns after each Fear & Greed zone since 2018.
"""

from __future__ import annotations

import math
from statistics import median

COST = 0.001  # 0.1 % per buy or sell (exchange fee)
HORIZONS = (30, 90, 365)
COOLDOWN = {"rsi": 14, "ma": 30, "gc": 30, "may": 30}  # days before the same signal counts again


def sma(vals: list[float], n: int) -> list[float | None]:
    out: list[float | None] = [None] * len(vals)
    s = 0.0
    for i, v in enumerate(vals):
        s += v
        if i >= n:
            s -= vals[i - n]
        if i >= n - 1:
            out[i] = s / n
    return out


def rsi_series(closes: list[float], n: int = 14) -> list[float | None]:
    out: list[float | None] = [None] * len(closes)
    if len(closes) <= n:
        return out
    g = sum(max(closes[i] - closes[i - 1], 0) for i in range(1, n + 1)) / n
    lo = sum(max(closes[i - 1] - closes[i], 0) for i in range(1, n + 1)) / n
    for i in range(n, len(closes)):
        if i > n:
            d = closes[i] - closes[i - 1]
            g = (g * (n - 1) + max(d, 0)) / n
            lo = (lo * (n - 1) + max(-d, 0)) / n
        out[i] = 100.0 if lo == 0 else 100 - 100 / (1 + g / lo)
    return out


def _r(v: float | None, d: int = 4) -> float | None:
    return None if v is None or not math.isfinite(v) else round(v, d)


def _max_dd(curve: list[float]) -> float:
    peak, dd = curve[0], 0.0
    for v in curve:
        peak = max(peak, v)
        dd = min(dd, v / peak - 1)
    return dd


def _thin(curve: list[float], points: int = 120) -> list[float]:
    if len(curve) <= points:
        return [float(f"{v:.3g}") for v in curve]
    step = (len(curve) - 1) / (points - 1)
    return [float(f"{curve[round(i * step)]:.3g}") for i in range(points)]


def trend_backtest(dates: list[str], closes: list[float], n: int = 200, curves: bool = False) -> dict | None:
    """Hold while yesterday's close was above its n-day average – decided at the close, traded the next day."""
    ma = sma(closes, n)
    start = n - 1
    if len(closes) - start < 366:
        return None
    bh, st, pos, trades, invested = 1.0, 1.0, False, 0, 0
    bh_curve, st_curve = [1.0], [1.0]
    for t in range(start, len(closes) - 1):
        want = closes[t] > ma[t]
        if want != pos:
            st *= 1 - COST
            trades += 1
            pos = want
        r = closes[t + 1] / closes[t] - 1
        bh *= 1 + r
        if pos:
            st *= 1 + r
            invested += 1
        bh_curve.append(bh)
        st_curve.append(st)
    days = len(closes) - 1 - start
    years = days / 365
    out = {
        "from": dates[start], "y": round(years, 1),
        "bh": _r(bh - 1), "st": _r(st - 1),
        "bhC": _r(bh ** (1 / years) - 1), "stC": _r(st ** (1 / years) - 1),
        "bhDD": _r(_max_dd(bh_curve)), "stDD": _r(_max_dd(st_curve)),
        "inM": _r(invested / days, 3), "tr": trades,
        "now": closes[-1] > ma[-1],
    }
    if curves:
        out["eq"] = {"bh": _thin(bh_curve), "st": _thin(st_curve)}
    return out


def _events(cond: list[bool], cooldown: int) -> list[int]:
    out, last = [], -10 ** 9
    for t in range(1, len(cond)):
        if cond[t] and not cond[t - 1] and t - last >= cooldown:
            out.append(t)
            last = t
    return out


def _fwd(closes: list[float], idx: list[int], h: int) -> list[float] | None:
    rets = [closes[t + h] / closes[t] - 1 for t in idx if t + h < len(closes)]
    if not rets:
        return None
    return [len(rets), _r(sum(rets) / len(rets)), _r(median(rets)), _r(sum(r > 0 for r in rets) / len(rets), 3)]


def signal_events(closes: list[float]) -> dict[str, list[int]]:
    """Day indexes on which each signal fired; "all" = every day with a 200-day average (the baseline)."""
    ma50, ma200, rsi = sma(closes, 50), sma(closes, 200), rsi_series(closes)
    return {
        "rsi": _events([r is not None and r < 30 for r in rsi], COOLDOWN["rsi"]),
        "ma": _events([m is not None and c > m for c, m in zip(closes, ma200)], COOLDOWN["ma"]),
        "gc": _events([a is not None and b is not None and a > b for a, b in zip(ma50, ma200)], COOLDOWN["gc"]),
        # Mayer Multiple below 0.8: price 20 % under the 200-day line – historically deep in a bear market
        "may": _events([m is not None and c / m < 0.8 for c, m in zip(closes, ma200)], COOLDOWN["may"]),
        "all": list(range(199, len(closes))),
    }


def signal_stats(dates: list[str], closes: list[float]) -> dict | None:
    """{kind: {"n": signals, "last": date, "30"/"90"/"365": [count, avg, median, share positive]}}"""
    if len(closes) < 400:
        return None
    kinds = signal_events(closes)
    out = {}
    for kind, idx in kinds.items():
        rec: dict = {"n": len(idx)}
        if kind != "all" and idx:
            rec["last"] = dates[idx[-1]]
        for h in HORIZONS:
            s = _fwd(closes, idx, h)
            if s:
                rec[str(h)] = s
        out[kind] = rec
    return out


def signal_returns(closes: list[float]) -> dict[str, dict[str, list[float]]]:
    """Raw forward returns per signal kind and horizon – input for pooled()."""
    kinds = signal_events(closes)
    return {k: {str(h): [closes[t + h] / closes[t] - 1 for t in idx if t + h < len(closes)] for h in HORIZONS}
            for k, idx in kinds.items()}


def pooled(per_coin: list[dict[str, dict[str, list[float]]]], backtests: list[dict]) -> dict:
    """Evidence over all coins: signals pooled, trend backtest counted coin by coin."""
    out: dict = {"coins": len(per_coin), "sig": {}}
    for kind in ("rsi", "ma", "gc", "may", "all"):
        rec = {}
        for h in map(str, HORIZONS):
            rets = [r for coin in per_coin for r in coin.get(kind, {}).get(h, [])]
            if rets:
                rec[h] = [len(rets), _r(median(rets)), _r(sum(r > 0 for r in rets) / len(rets), 3)]
        out["sig"][kind] = rec
    if backtests:
        out["bt"] = {
            "n": len(backtests),
            "better": sum(b["stC"] > b["bhC"] for b in backtests),
            "lessDD": sum(b["stDD"] > b["bhDD"] for b in backtests),
            "bhC": _r(median(b["bhC"] for b in backtests)), "stC": _r(median(b["stC"] for b in backtests)),
            "bhDD": _r(median(b["bhDD"] for b in backtests)), "stDD": _r(median(b["stDD"] for b in backtests)),
        }
    return out


def mayer(closes: list[float], price: float) -> dict | None:
    """Mayer Multiple = price / 200-day average; "p": share of past days with a lower multiple."""
    ma = sma(closes, 200)
    hist = [c / m for c, m in zip(closes, ma) if m]
    if len(hist) < 200 or not ma[-1]:
        return None
    now = price / ma[-1]
    return {"v": round(now, 3), "p": round(sum(h < now for h in hist) / len(hist), 3),
            "lo": round(min(hist), 2), "hi": round(max(hist), 2)}


def btc_cycle(closes: list[float], price: float) -> dict:
    out: dict = {}
    if len(closes) >= 1400:
        ma200w = sum(closes[-1400:]) / 1400
        out["ma200w"] = round(ma200w, 2)
    if len(closes) >= 350:
        ma111 = sum(closes[-111:]) / 111
        ma350 = sum(closes[-350:]) / 350
        # >= 1: the 111-day average reached twice the 350-day one – marked the 2013, 2017 and April 2021 tops
        out["pi"] = round(ma111 / (2 * ma350), 3)
    return out


FNG_ZONES = [("xfear", 0, 25), ("fear", 25, 47), ("neutral", 47, 55), ("greed", 55, 76), ("xgreed", 76, 101)]


def fng_stats(fng: list[tuple[str, int]], btc: dict[str, float], horizons=(30, 90, 180)) -> dict | None:
    """fng: [(date, value)], btc: {date: close}. Bitcoin's forward returns per Fear & Greed zone."""
    from datetime import date, timedelta

    rows = []
    for d, v in fng:
        if d not in btc:
            continue
        base = date.fromisoformat(d)
        fwd = {}
        for h in horizons:
            later = btc.get((base + timedelta(days=h)).isoformat())
            if later:
                fwd[h] = later / btc[d] - 1
        rows.append((d, v, fwd))
    if len(rows) < 365:
        return None
    out: dict = {"from": min(r[0] for r in rows), "zones": {}}
    for name, lo, hi in FNG_ZONES + [("all", 0, 101)]:
        zone = {}
        for h in horizons:
            rets = [f[h] for _, v, f in rows if lo <= v < hi and h in f]
            if rets:
                zone[str(h)] = [len(rets), _r(sum(rets) / len(rets)), _r(median(rets)),
                                _r(sum(r > 0 for r in rets) / len(rets), 3)]
        out["zones"][name] = zone
    return out



MOM_DAYS = (14, 21, 30)  # short-term momentum works in crypto, 3–6 months did not (see rank_test)
FWD_CAP = 1.0  # a single coin's week counts at most +100 % (bad ticks, tiny coins) – keeps the averages honest
TREND_POINTS = {"up": 1.0, "recovery": 0.7, "weak": 0.3, "down": 0.0}


def trend_state(price: float, ma50: float | None, ma200: float | None) -> str | None:
    if not price or not ma200:
        return None
    if price >= ma200:
        return "up" if (ma50 or price) >= ma200 else "recovery"
    return "down" if (ma50 or price) < ma200 else "weak"


def percentiles(values: list[float]) -> list[float]:
    """0 … 1 by rank (ties keep their order)."""
    order = sorted(range(len(values)), key=lambda i: values[i])
    out = [0.0] * len(values)
    for rank, i in enumerate(order):
        out[i] = rank / (len(values) - 1) if len(values) > 1 else 0.5
    return out


def rank_test(histories: dict[str, list[tuple[str, float]]], hold: int = 7, trend_weight: float = 0.0,
              days: tuple[int, ...] = MOM_DAYS, quantile: float = 0.2, min_coins: int = 20,
              since: str | None = None) -> dict | None:
    """Every `hold` days rank all coins – by short-term momentum (mean percentile of the 14/21/30-day
    returns) and optionally the trend state – and follow the strongest and the weakest fifth for the next
    `hold` days. Only information known on the ranking day is used; one coin's week counts between
    −90 % and +100 %. Fees and coins that dropped out of the
    top 250 are not included (survivorship), so the absolute numbers are too high – the gap is what counts."""
    prep = {}
    for cid, h in histories.items():
        closes = [c for _, c in h]
        if len(closes) < max(days) + hold + 1:
            continue
        prep[cid] = ({d: i for i, (d, _) in enumerate(h)}, closes, sma(closes, 50), sma(closes, 200))
    all_days = sorted({d for h in histories.values() for d, _ in h if not since or d >= since})
    periods = []
    for k in range(max(days), len(all_days) - hold, hold):
        dp = all_days[k]
        rows = []
        for idx, closes, ma50, ma200 in prep.values():
            i = idx.get(dp)
            if i is None or i < max(days) or i + hold >= len(closes):
                continue
            t = trend_state(closes[i], ma50[i], ma200[i])
            if trend_weight and t is None:
                continue
            rets = [closes[i] / closes[i - n] - 1 for n in days]
            fwd = closes[i + hold] / closes[i] - 1
            rows.append((rets, TREND_POINTS.get(t, 0.5), min(max(fwd, -0.9), FWD_CAP)))
        if len(rows) < min_coins:
            continue
        pct = [percentiles([r[0][j] for r in rows]) for j in range(len(days))]
        scored = []
        for n, (_, trend, fwd) in enumerate(rows):
            mom = sum(p[n] for p in pct) / len(days)
            scored.append(((1 - trend_weight) * mom + trend_weight * trend, fwd))
        scored.sort(key=lambda x: x[0])
        q = max(1, int(len(scored) * quantile))
        weak = sum(f for _, f in scored[:q]) / q
        strong = sum(f for _, f in scored[-q:]) / q
        avg = sum(f for _, f in scored) / len(scored)
        periods.append((dp, strong, weak, avg))
    if len(periods) < 12:
        return None
    grow = lambda vals: math.prod(1 + v for v in vals) - 1  # noqa: E731
    return {
        "from": periods[0][0], "n": len(periods), "hold": hold,
        "won": _r(sum(s > w for _, s, w, _ in periods) / len(periods), 3),
        "beat": _r(sum(s > a for _, s, _, a in periods) / len(periods), 3),
        "strong": _r(median(s for _, s, _, _ in periods)), "weak": _r(median(w for _, _, w, _ in periods)),
        "avg": _r(median(a for _, _, _, a in periods)),
        "cumStrong": _r(grow([s for _, s, _, _ in periods]), 2), "cumWeak": _r(grow([w for _, _, w, _ in periods]), 2),
        "cumAvg": _r(grow([a for _, _, _, a in periods]), 2),
    }
