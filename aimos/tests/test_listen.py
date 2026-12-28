import pytest

from engine import listen


def test_words_get_their_real_start():
    heard = [("The", 0.08), ("clock", 0.4), ("struck", 0.9), ("12.", 1.5)]
    assert listen.starts("The clock struck twelve.".split(), [1, 1, 1, 1], heard, 2.0) == pytest.approx([0, 0.32, 0.82, 1.42])


def test_a_missed_word_shares_the_gap():
    heard = [("I", 0.0), ("them.", 1.2)]
    assert listen.starts("I am hiding them.".split(), [1, 1, 1, 1], heard, 1.6) == pytest.approx([0, 0.4, 0.8, 1.2])


def test_without_a_listener_the_words_are_spread():
    assert listen.starts(["one", "two"], [1, 3], [], 2.0) == pytest.approx([0, 0.5])


def test_wrong_times_never_go_backwards():
    heard = [("a", 0.0), ("b", 1.0), ("c", 0.5), ("d", 9.0)]
    out = listen.starts(["a", "b", "c", "d"], [1, 1, 1, 1], heard, 2.0)
    assert out == sorted(out) and out[-1] < 2.0


def test_match_ignores_capitals_and_punctuation():
    assert listen.match(["THEM.", "Good", "morning,"], ["them", "morning"]) == [0, None, 1]
