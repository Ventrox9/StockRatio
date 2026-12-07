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
