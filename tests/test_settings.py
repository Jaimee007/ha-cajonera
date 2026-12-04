import pytest

from logic.settings import ACTIONS, DEFAULT_PATTERNS, Settings, validate_options

TODAY = {
    "buscado": ("blink", (0, 0, 255), None),
    "buscado_bajo": ("alternate", (0, 0, 255), (255, 120, 0)),
    "encontrado": ("solid", (0, 255, 0), None),
    "confirmar_ok": ("solid", (0, 255, 0), None),
    "confirmar_bajo": ("solid", (255, 120, 0), None),
    "identificar": ("solid", (255, 0, 255), None),
    "guardar": ("breathe", (255, 0, 255), None),
    "seleccionado": ("glow", (0, 200, 255), None),
    "reposo": ("solid", (0, 0, 0), None),
    "abierto": ("solid", (255, 255, 255), None),
}


def test_actions_are_the_configurable_modes():
    assert ACTIONS == ("buscado", "buscado_bajo", "encontrado", "confirmar_ok", "confirmar_bajo", "identificar",
                       "guardar", "seleccionado")
    assert set(DEFAULT_PATTERNS) == set(ACTIONS)


def test_default_matches_todays_look():
    s = Settings.default()
    for mode, (effect, rgb, rgb2) in TODAY.items():
        p = s.pattern_for(mode)
        assert (p.effect, p.rgb, p.rgb2) == (effect, rgb, rgb2), mode
    assert (s.search_seconds, s.found_seconds, s.flash_seconds, s.identify_seconds) == (30, 2, 1, 3)
    assert (s.select_seconds, s.store_seconds, s.max_lit) == (30, 30, 10)


def test_from_options_none_and_empty_give_defaults():
    assert Settings.from_options(None) == Settings.default()
    assert Settings.from_options({}) == Settings.default()


def test_partial_options_fill_from_defaults():
    s = Settings.from_options({"search_seconds": 10})
    assert s.search_seconds == 10
    assert s.patterns == Settings.default().patterns
    assert s.max_lit == 10


def test_a_chosen_pattern_is_used():
    s = Settings.from_options({"patterns": {"buscado": "green_flash"}})
    assert (s.pattern_for("buscado").effect, s.pattern_for("buscado").rgb) == ("flash", (0, 255, 0))
    assert s.pattern_for("guardar").id == "magenta_breathe"


def test_unknown_pattern_id_falls_back_to_default_for_that_action_only():
    s = Settings.from_options({"patterns": {"buscado": "gone_from_catalog", "guardar": "magenta_flash"}})
    assert s.pattern_for("buscado").id == "blue_blink"
    assert s.pattern_for("guardar").id == "magenta_flash"


@pytest.mark.parametrize("bad", [0, -1, 10_000, "abc", None, float("nan"), True])
def test_out_of_range_seconds_fall_back(bad):
    assert Settings.from_options({"search_seconds": bad}).search_seconds == 30


@pytest.mark.parametrize("bad", [0, 32, -3, "x", None, 2.5])
def test_out_of_range_max_lit_falls_back(bad):
    assert Settings.from_options({"max_lit": bad}).max_lit == 10


def test_reposo_and_abierto_cannot_be_overridden():
    s = Settings.from_options({"patterns": {"abierto": "green_solid", "reposo": "blue_blink"}})
    assert s.pattern_for("abierto").rgb == (255, 255, 255)
    assert s.pattern_for("reposo").rgb == (0, 0, 0)


def test_non_mapping_options_are_ignored():
    assert Settings.from_options({"patterns": "oops"}) == Settings.default()


def test_validate_options_accepts_defaults():
    assert validate_options({"patterns": dict(DEFAULT_PATTERNS), "search_seconds": 30, "max_lit": 10}) == {}


def test_validate_options_reports_each_bad_field():
    errors = validate_options({"patterns": {"buscado": "nope"}, "search_seconds": 0, "max_lit": 40, "found_seconds": 3})
    assert errors == {"buscado": "unknown_pattern", "search_seconds": "out_of_range", "max_lit": "out_of_range"}


@pytest.mark.parametrize("bad", [["x"], {"a": 1}, 5, None])
def test_an_unhashable_or_odd_pattern_value_falls_back(bad):
    s = Settings.from_options({"patterns": {"buscado": bad}})
    assert s.pattern_for("buscado").id == "blue_blink"


def test_validate_options_flags_an_unhashable_pattern_value():
    assert validate_options({"patterns": {"buscado": ["x"]}}) == {"buscado": "unknown_pattern"}
