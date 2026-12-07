import json
from datetime import date, timedelta

from stockratio import crypto_signals as cs
from stockratio.signals import cohorts as stock_cohorts

START = date(2024, 1, 1)


def _series(growth: float, days: int = 400, start: float = 100.0):
    return [((START + timedelta(days=i)).isoformat(), start * (1 + growth) ** i) for i in range(days)]


def _universe(days: int = 400):
    # 24 coins with different steady growth rates -> stable momentum ranks; "bitcoin" in the middle
    hist = {f"c{i:02d}": _series(-0.004 + i * 0.0004, days) for i in range(24)}
    hist["bitcoin"] = _series(0.0005, days)
    # "jump": falls for a long time, then rallies over the last 40 days -> enters the buy signal mid-period
    jump = _series(-0.001, days - 40)
    last = jump[-1][1]
    jump += [((START + timedelta(days=days - 40 + i)).isoformat(), last * 1.03 ** (i + 1)) for i in range(40)]
    hist["jump"] = jump
    coins = [{"id": cid, "sym": cid.upper(), "n": cid} for cid in hist]
    return hist, coins


def test_day_scores_match_live_formula():
    hist, _ = _universe()
    prep = cs.prepare(hist)
    day = hist["bitcoin"][-1][0]
    sc = cs.day_scores(prep, day)
    best, worst = sc["jump"], sc["c00"]
    assert best["mom"] == 100 and best["t"] == "up" and best["sc"] == 100
    assert sc["c23"]["t"] == "up" and sc["c23"]["sc"] == round(0.7 * sc["c23"]["mom"] + 30)
    assert worst["mom"] == 0 and worst["t"] == "down" and worst["sc"] == 0
    assert cs.is_signal("buy", best) and not cs.is_signal("buy", worst)
    assert cs.band_of(best["sc"]) == "strong" and cs.band_of(worst["sc"]) == "avoid"


def test_run_backfills_and_tracks_prices():
    hist, coins = _universe()
    today = date.fromisoformat(hist["bitcoin"][-1][0]) + timedelta(days=1)
    state, changed = cs.run({}, hist, coins, today)
    assert changed and state["since"] == hist["bitcoin"][-1][0] and state["day"] == state["since"]
    buys = [e for e in state["e"] if e["k"] == "buy"]
    # c23 carried the signal before the backfill started -> its real start is unknown, no episode
    assert not any(e["c"] == "c23" for e in buys)
    top = next(e for e in buys if e["c"] == "jump")
    assert top["bf"] == 1 and top["d0"] >= hist["jump"][-40][0]
    assert top["d1"] is None and top["p0"] > 0 and top["r"]["7"] > 0 and top["rb"]["7"] > 0
    assert top["hi"] > 0 and top["last"] == hist["jump"][-1][1]
    # same day again -> nothing to do
    assert cs.run(state, hist, coins, today)[1] is False


def test_signal_ends_and_coin_leaving_the_list_ends_it():
    hist, coins = _universe()
    today = date.fromisoformat(hist["bitcoin"][-1][0]) + timedelta(days=1)
    state, _ = cs.run({}, {k: v[:-5] for k, v in hist.items()}, coins, today - timedelta(days=5))
    assert next(e for e in state["e"] if e["c"] == "jump" and e["k"] == "buy")["d1"] is None
    # "jump" drops out of the top 250
    state, _ = cs.run(state, hist, [c for c in coins if c["id"] != "jump"], today)
    ep = next(e for e in state["e"] if e["c"] == "jump" and e["k"] == "buy")
    assert ep["d1"] is not None


def test_cohorts_and_typical():
    hist, _ = _universe(900)
    prep = cs.prepare(hist)
    last = hist["bitcoin"][-1][0]
    co = cs.cohorts(prep, last, (30, 90))
    assert [c["h"] for c in co] == [30, 90]
    strong, avoid = co[0]["bands"]["strong"], co[0]["bands"]["avoid"]
    assert strong[0] > 0 and avoid[0] > 0 and strong[1] > avoid[1]  # steady growth: good scores win
    assert co[0]["btc"] is not None and len(co[0]["rows"]) == co[0]["all"][0]
    ty = cs.typical(prep, since=hist["bitcoin"][300][0])
    assert ty["starts"] >= 12 and ty["30"]["strong"]["avg"] > ty["30"]["avoid"]["avg"]


def test_stock_cohorts_from_archive(tmp_path):
    cols = ["s", "score", "px", "cur"]
    (tmp_path / "2026-11-30.json").write_text(json.dumps(
        {"day": "2026-11-30", "columns": cols, "rows": [["A", 95, 100, "USD"], ["B", 5, 100, "USD"], ["C", 50, 10, "EUR"]]}))
    (tmp_path / "2026-12-07.json").write_text(json.dumps({"day": "2026-12-07", "columns": cols, "rows": []}))
    stocks = [{"s": "A", "px": 110, "cur": "USD"}, {"s": "B", "px": 130, "cur": "USD"}, {"s": "C", "px": 9, "cur": "USD"}]
    co = stock_cohorts(tmp_path, stocks, date(2026, 12, 7), [("2026-11-30", 100.0), ("2026-12-05", 105.0)])
    assert co["start"] == "2026-11-30" and len(co["cohorts"]) == 1  # today's file is not a start day
    c = co["cohorts"][0]
    assert c["first"] and c["age"] == 7 and c["sp"] == 0.05
    assert c["bands"]["strong"][:2] == [1, 0.1] and c["bands"]["avoid"][:2] == [1, 0.3]
    assert c["all"][0] == 2  # C changed currency -> left out
