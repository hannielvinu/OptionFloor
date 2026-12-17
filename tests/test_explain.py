import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))
from explain import numbers  # noqa: E402


def test_numbers_parses_rupees_and_decimals():
    assert numbers("₹4,647 and 0.042 BTC, 29%") == {4647.0, 0.042, 29.0}


def test_guard_catches_new_number():
    allowed = numbers('{"worst_loss_inr": 4647, "floor_cost_pct_of_limit": 29}')
    assert numbers("You could lose ₹9,999") - allowed == {9999.0}
