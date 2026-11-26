import pytest
from fakes import FakeInventory
from logic.inventree import InvenTreeError
from logic.models import Location, Part, StockItem


def _inv(**item_kwargs):
    return FakeInventory(
        parts=[Part(5, "M3", 0.0, 10.0, category_pk=8)],
        stock=[StockItem(9, 5, "M3", 10.0, 11, **item_kwargs), StockItem(10, 5, "M3", 0.0, 12)],
        locations=[Location(11, "A1", 1), Location(12, "A2", 2)],
    )


async def test_remove_to_zero_deletes_item_when_delete_on_deplete():
    inv = _inv()
    await inv.remove_stock(9, 10, "n")
    assert 9 not in inv.stock
    assert inv.parts[5].total_stock == 0


async def test_remove_to_zero_keeps_item_when_flag_is_off():
    inv = _inv(delete_on_deplete=False)
    await inv.remove_stock(9, 10, "n")
    assert inv.stock[9].quantity == 0


async def test_count_to_zero_deletes_and_merge_sums_into_first():
    inv = _inv()
    await inv.count_stock(9, 0, "n")
    assert 9 not in inv.stock and inv.counted == [(9, 0)]
    inv = _inv()
    await inv.add_stock(10, 5, "n")
    await inv.merge_stock([9, 10], 11, "n")
    assert inv.stock[9].quantity == 15 and 10 not in inv.stock
    assert inv.merged == [([9, 10], 11)]


async def test_create_part_and_category_are_recorded():
    inv = _inv()
    cat = await inv.create_category("Tuercas")
    part = await inv.create_part("M5", cat.pk, 11, 3, ipn="X")
    assert inv.created_categories == [cat] and inv.created_parts == [part]
    assert [s.part_pk for s in await inv.stock_in_category(cat.pk, 1)] == [part.pk]


async def test_create_part_initial_stock_uses_inventree_default_and_returns_zero_total():
    inv = _inv()
    part = await inv.create_part("M5", 8, 11, 3)
    assert part.total_stock == 0  # the real POST response is not annotated
    assert inv.parts[part.pk].total_stock == 3  # but a later get_part sees the real total
    (item,) = [s for s in inv.stock.values() if s.part_pk == part.pk]
    assert item.quantity == 3 and item.delete_on_deplete is True


async def test_create_part_with_zero_quantity_adds_no_stock():
    inv = _inv()
    part = await inv.create_part("M5", 8, 11, 0)
    assert [s for s in inv.stock.values() if s.part_pk == part.pk] == []
    assert inv.parts[part.pk].total_stock == 0


async def test_set_part_image_stores_bytes_and_sets_image_and_thumbnail():
    inv = _inv()
    await inv.set_part_image(5, b"\xff\xd8\xff", "foto.jpg", "image/jpeg")
    assert inv.images[5] == b"\xff\xd8\xff"
    part = inv.parts[5]
    assert part.image and part.thumbnail
    assert inv.media[part.image] == (b"\xff\xd8\xff", "image/jpeg")
    assert (await inv.fetch_media(part.image)) == (b"\xff\xd8\xff", "image/jpeg")


async def test_clear_part_image_empties_fields_and_bytes():
    inv = _inv()
    await inv.set_part_image(5, b"abc", "foto.png", "image/png")
    await inv.clear_part_image(5)
    assert (inv.parts[5].image, inv.parts[5].thumbnail) == ("", "")
    assert 5 not in inv.images


async def test_fake_fetch_media_unknown_path_and_failures_raise():
    inv = _inv()
    with pytest.raises(InvenTreeError):
        await inv.fetch_media("/media/part_images/none.jpg")
    inv.fail_on.add("set_part_image")
    with pytest.raises(InvenTreeError):
        await inv.set_part_image(5, b"abc", "foto.png", "image/png")


async def test_fake_fetch_media_applies_the_same_path_guard():
    inv = _inv()
    inv.media["/media/part_images/../x.jpg"] = (b"x", "image/jpeg")
    inv.media["/other/x.jpg"] = (b"x", "image/jpeg")
    for path in ("/media/part_images/../x.jpg", "/other/x.jpg", "/media/part_images/%2e%2e/x.jpg"):
        with pytest.raises(InvenTreeError):
            await inv.fetch_media(path)


async def test_fake_set_image_on_part_without_photo_does_not_touch_empty_media_key():
    inv = _inv()
    inv.media[""] = (b"keep", "x")
    await inv.set_part_image(5, b"abc", "a.png", "image/png")
    assert inv.media[""] == (b"keep", "x")
