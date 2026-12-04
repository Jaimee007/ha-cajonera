from logic.drawer_config import duplicate_addresses


def test_no_duplicates():
    assert duplicate_addresses([{"address": 0}, {"address": 3}]) == []


def test_reports_each_repeated_address_once_sorted():
    drawers = [{"address": 17}, {"address": 3}, {"address": 17}, {"address": 3}, {"address": 17}, {"address": 0}]
    assert duplicate_addresses(drawers) == [3, 17]


def test_empty_list():
    assert duplicate_addresses([]) == []
