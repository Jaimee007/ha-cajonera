from logic.patterns import CATALOG, EFFECTS, FIXED, Pattern, reserved_violation

IDS = [
    "blue_blink", "blue_orange_alternate", "green_solid", "orange_solid", "magenta_solid",
    "magenta_breathe", "magenta_flash", "cyan_glow", "green_flash", "orange_flash",
]


def test_catalog_ids_and_order():
    assert list(CATALOG) == IDS
    assert all(CATALOG[i].id == i for i in IDS)


def test_every_effect_is_known():
    assert EFFECTS == ("solid", "glow", "blink", "flash", "alternate", "breathe")
    assert all(p.effect in EFFECTS for p in CATALOG.values())


def test_alternate_has_second_colour_and_others_do_not():
    for p in CATALOG.values():
        assert (p.rgb2 is not None) == (p.effect == "alternate"), p.id


def test_catalog_has_no_reserved_violation():
    assert [p.id for p in CATALOG.values() if reserved_violation(p)] == []


def test_reserved_violation_flags_red_white_and_blinking_amber():
    assert reserved_violation(Pattern("x", "solid", (255, 0, 0)))
    assert reserved_violation(Pattern("x", "flash", (255, 255, 255)))
    assert reserved_violation(Pattern("x", "blink", (255, 120, 0)))
    assert reserved_violation(Pattern("x", "alternate", (0, 0, 255), (255, 0, 0)))


def test_amber_is_allowed_in_solid_flash_and_alternate():
    for effect, rgb2 in (("solid", None), ("flash", None), ("alternate", (0, 0, 255))):
        assert reserved_violation(Pattern("x", effect, (255, 120, 0), rgb2)) is None, effect


def test_todays_colours():
    assert CATALOG["blue_blink"].rgb == (0, 0, 255)
    assert (CATALOG["blue_orange_alternate"].rgb, CATALOG["blue_orange_alternate"].rgb2) == ((0, 0, 255), (255, 120, 0))
    assert CATALOG["green_solid"].rgb == (0, 255, 0)
    assert CATALOG["orange_solid"].rgb == (255, 120, 0)
    assert CATALOG["magenta_breathe"].rgb == (255, 0, 255)
    assert (CATALOG["cyan_glow"].effect, CATALOG["cyan_glow"].rgb) == ("glow", (0, 200, 255))


def test_fixed_patterns():
    assert FIXED["abierto"].rgb == (255, 255, 255)
    assert FIXED["reposo"].rgb == (0, 0, 0)
