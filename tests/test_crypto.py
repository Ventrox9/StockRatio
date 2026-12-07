from stockratio import crypto


def test_rsi_state_and_live_rsi():
    closes = [100 + i for i in range(20)]  # only gains
    st = crypto.rsi_state(closes)
    assert st["l"] == 0 and st["c"] == 119
    assert crypto.rsi_now(st, 120) == 100.0
    # a drop pulls the RSI below 100
    assert crypto.rsi_now(st, 110) < 100
    assert crypto.rsi_state(closes[:14]) is None


def test_indicators_moving_averages_and_returns():
    closes = [float(i) for i in range(1, 401)]
    ind = crypto.indicators(closes, 400.0)
    assert ind["ma50"] == sum(range(351, 401)) / 50
    assert ind["ma200"] == sum(range(201, 401)) / 200
    assert ind["days"] == 400
    assert 0 < ind["r30"] < 1


def test_trend_states():
    assert crypto.trend(110, 105, 100) == "up"
    assert crypto.trend(110, 95, 100) == "recovery"
    assert crypto.trend(90, 105, 100) == "weak"
    assert crypto.trend(90, 95, 100) == "down"
    assert crypto.trend(90, None, None) is None


def test_percentile_ranks():
    r = crypto.percentile_ranks({"a": 1.0, "b": 3.0, "c": 2.0, "d": None})
    assert r == {"a": 0.0, "c": 50.0, "b": 100.0}


def test_trend_backtest_avoids_a_crash():
    from stockratio import crypto_analysis as ca
    # 300 days up, 300 days down, 200 days up again
    closes = [100 * 1.01 ** i for i in range(300)]
    closes += [closes[-1] * 0.99 ** i for i in range(1, 301)]
    closes += [closes[-1] * 1.005 ** i for i in range(1, 201)]
    dates = [f"d{i}" for i in range(len(closes))]
    bt = ca.trend_backtest(dates, closes)
    assert bt["stDD"] > bt["bhDD"]  # smaller loss
    assert 0 < bt["inM"] < 1 and bt["tr"] >= 2
    assert ca.trend_backtest(dates[:300], closes[:300]) is None  # too short


def test_signal_stats_and_pooled():
    from stockratio import crypto_analysis as ca
    import math
    closes = [100 + 30 * math.sin(i / 40) + i * 0.05 for i in range(900)]
    dates = [f"d{i}" for i in range(900)]
    st = ca.signal_stats(dates, closes)
    assert st["all"]["n"] == 900 - 199
    assert st["ma"]["n"] >= 1 and len(st["ma"]["30"]) == 4
    pooled = ca.pooled([ca.signal_returns(closes)], [ca.trend_backtest(dates, closes)])
    assert pooled["coins"] == 1 and pooled["bt"]["n"] == 1
    assert pooled["sig"]["all"]["90"][0] == st["all"]["90"][0]


def test_fng_stats_groups_by_zone():
    from datetime import date, timedelta
    from stockratio import crypto_analysis as ca
    days = [(date(2020, 1, 1) + timedelta(days=i)).isoformat() for i in range(800)]
    btc = {d: 100 + i for i, d in enumerate(days)}
    fng = [(d, 10 if i % 2 else 80) for i, d in enumerate(days)]
    st = ca.fng_stats(fng, btc)
    assert st["zones"]["xfear"]["30"][0] > 0 and st["zones"]["xgreed"]["30"][3] == 1.0
    assert "30" not in st["zones"]["neutral"]


def test_rank_test_finds_persistent_winners():
    from stockratio import crypto_analysis as ca
    # coin i grows by i‰ per day: the past winners stay the winners
    hist = {f"c{i}": [(f"2020-{d:04d}", 100 * (1 + i / 1000) ** d) for d in range(300)] for i in range(30)}
    r = ca.rank_test(hist, hold=7)
    assert r["won"] == 1.0 and r["cumStrong"] > r["cumAvg"] > r["cumWeak"]
    assert ca.percentiles([3.0, 1.0, 2.0]) == [1.0, 0.0, 0.5]
