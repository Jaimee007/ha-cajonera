"""The photo caches and the decisions behind the image view: TTL map, byte LRU, and which status each case answers."""

from dataclasses import replace

import pytest

from fakes import FakeInventory
from logic.images import version_token
from logic.inventree import InvenTreeError, MediaTooLarge
from logic.mediacache import ByteLru, PartPhotos, TtlMap, classify_media_error
from logic.models import Part

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 16
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 16


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


# TtlMap


def test_ttl_map_returns_value_until_it_expires():
    clock = Clock()
    m = TtlMap(300, clock=clock)
    assert m.get(1) is None
    m.set(1, "a")
    clock.now += 299.9
    assert m.get(1) == "a"
    clock.now += 0.1
    assert m.get(1) is None


def test_ttl_map_set_restarts_the_timer():
    clock = Clock()
    m = TtlMap(10, clock=clock)
    m.set(1, "a")
    clock.now += 8
    m.set(1, "b")
    clock.now += 8
    assert m.get(1) == "b"


def test_ttl_map_drop_returns_the_value_even_when_expired():
    clock = Clock()
    m = TtlMap(10, clock=clock)
    m.set(1, "a")
    m.set(2, "b")
    assert m.drop(1) == "a"
    assert m.get(1) is None
    clock.now += 20
    assert m.drop(2) == "b"  # the caller still learns which paths to forget
    assert m.drop(3) is None
    assert m.drop(2) is None


# ByteLru


def item(size: int) -> tuple[bytes, str]:
    return b"x" * size, "image/jpeg"


def test_lru_evicts_oldest_by_count():
    lru = ByteLru(max_items=2, max_bytes=1000)
    lru.set("a", item(1))
    lru.set("b", item(1))
    lru.set("c", item(1))
    assert lru.get("a") is None
    assert lru.get("b") == item(1)
    assert lru.get("c") == item(1)


def test_lru_evicts_oldest_by_bytes():
    lru = ByteLru(max_items=10, max_bytes=10)
    lru.set("a", item(4))
    lru.set("b", item(4))
    lru.set("c", item(4))
    assert lru.get("a") is None
    assert lru.get("b") is not None and lru.get("c") is not None
    assert lru.size == 8


def test_lru_does_not_store_an_item_larger_than_the_budget():
    lru = ByteLru(max_items=10, max_bytes=10)
    lru.set("a", item(5))
    lru.set("big", item(11))
    assert lru.get("big") is None
    assert lru.get("a") == item(5)  # nothing was evicted to make room for it


def test_lru_oversize_replacement_drops_the_old_value():
    lru = ByteLru(max_items=10, max_bytes=10)
    lru.set("a", item(5))
    lru.set("a", item(11))
    assert lru.get("a") is None
    assert lru.size == 0


def test_lru_recently_read_item_survives_eviction():
    lru = ByteLru(max_items=2, max_bytes=1000)
    lru.set("a", item(1))
    lru.set("b", item(1))
    lru.get("a")
    lru.set("c", item(1))
    assert lru.get("a") is not None
    assert lru.get("b") is None


def test_lru_replacing_a_key_keeps_the_byte_count_right():
    lru = ByteLru(max_items=10, max_bytes=10)
    lru.set("a", item(6))
    lru.set("a", item(3))
    lru.set("b", item(7))
    assert lru.size == 10
    assert lru.get("a") == item(3)


def test_lru_drop():
    lru = ByteLru(max_items=10, max_bytes=10)
    lru.set("a", item(6))
    lru.drop("a")
    lru.drop("missing")
    assert lru.get("a") is None
    assert lru.size == 0


# PartPhotos: what the view answers


class CountingInventory(FakeInventory):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.reads: list[int] = []
        self.fetches: list[str] = []
        self.missing_media: set[str] = set()
        self.too_large: set[str] = set()

    async def get_part(self, pk):
        self.reads.append(pk)
        await self._io("get_part")
        if pk not in self.parts:
            raise InvenTreeError(f"GET /api/part/{pk}/: HTTP 404", status=404)
        return self.parts[pk]

    async def fetch_media(self, path):
        self.fetches.append(path)
        if path in self.too_large:
            raise MediaTooLarge("too large")
        if path in self.missing_media:
            raise InvenTreeError("HTTP 404", status=404)
        return await super().fetch_media(path)


IMAGE = "/media/part_images/tornillo.jpg"
THUMB = "/media/part_images/tornillo.thumbnail.png"


def inventory_with_photo() -> CountingInventory:
    api = CountingInventory([
        Part(7, "Tornillo", 0, 5, image=IMAGE, thumbnail=THUMB),
        Part(8, "Tuerca", 0, 5),
    ])
    api.media[IMAGE] = (JPEG, "application/octet-stream")
    api.media[THUMB] = (PNG, "image/png")
    return api


def photos_for(api, clock=None) -> PartPhotos:
    return PartPhotos(api, clock=clock or Clock())


async def test_serves_thumbnail_and_image_with_type_from_the_bytes():
    api = inventory_with_photo()
    photos = photos_for(api)
    mini = await photos.get("7", "mini")
    grande = await photos.get("7", "grande")
    assert (mini.status, mini.body, mini.content_type) == (200, PNG, "image/png")
    # InvenTree's declared type is not trusted: the bytes say JPEG.
    assert (grande.status, grande.body, grande.content_type) == (200, JPEG, "image/jpeg")
    assert grande.headers["Cache-Control"] == "private, max-age=86400"
    assert grande.headers["X-Content-Type-Options"] == "nosniff"


async def test_second_request_hits_the_caches():
    api = inventory_with_photo()
    photos = photos_for(api)
    await photos.get("7", "mini")
    await photos.get("7", "mini")
    await photos.get("7", "grande")
    assert api.reads == [7]
    assert api.fetches == [THUMB, IMAGE]


@pytest.mark.parametrize("pk,size", [
    ("7", "medio"), ("7", ""), ("7", "MINI"),
    ("abc", "mini"), ("-1", "mini"), ("", "mini"), ("٣", "mini"), ("7.0", "mini"), ("1" * 12, "mini"),
])
async def test_bad_pk_or_size_is_404_without_asking_inventree(pk, size):
    api = inventory_with_photo()
    answer = await photos_for(api).get(pk, size)
    assert answer.status == 404
    assert answer.body == b""
    assert api.reads == [] and api.fetches == []


async def test_unknown_part_is_404():
    answer = await photos_for(inventory_with_photo()).get("99", "mini")
    assert answer.status == 404


async def test_part_without_photo_is_404_and_fetches_nothing():
    api = inventory_with_photo()
    answer = await photos_for(api).get("8", "grande")
    assert answer.status == 404
    assert api.fetches == []


async def test_inventree_down_is_502():
    api = inventory_with_photo()
    api.fail = True
    answer = await photos_for(api).get("7", "mini")
    assert answer.status == 502
    assert answer.body == b""


async def test_media_down_is_502_and_is_not_cached():
    api = inventory_with_photo()
    photos = photos_for(api)
    api.fail_on.add("fetch_media")
    assert (await photos.get("7", "grande")).status == 502
    api.fail_on.clear()
    assert (await photos.get("7", "grande")).status == 200


async def test_missing_media_file_is_404():
    api = inventory_with_photo()
    api.missing_media.add(IMAGE)
    assert (await photos_for(api).get("7", "grande")).status == 404


async def test_too_large_is_413():
    api = inventory_with_photo()
    api.too_large.add(IMAGE)
    assert (await photos_for(api).get("7", "grande")).status == 413


async def test_media_path_outside_part_images_is_404_and_never_fetched():
    api = inventory_with_photo()
    api.parts[7] = replace(api.parts[7], image="/media/other/../../api/user/me/", thumbnail="/api/user/me/")
    photos = photos_for(api)
    assert (await photos.get("7", "grande")).status == 404
    assert (await photos.get("7", "mini")).status == 404
    assert api.fetches == []


async def test_bytes_that_are_not_an_image_are_404():
    api = inventory_with_photo()
    api.media[IMAGE] = (b"<html>login</html>", "text/html")
    assert (await photos_for(api).get("7", "grande")).status == 404


async def test_mini_falls_back_to_the_image_without_a_thumbnail():
    api = inventory_with_photo()
    api.parts[7] = replace(api.parts[7], thumbnail="")
    answer = await photos_for(api).get("7", "mini")
    assert (answer.status, answer.body) == (200, JPEG)


async def test_error_answers_are_not_cached_by_the_browser():
    answer = await photos_for(inventory_with_photo()).get("8", "grande")
    assert answer.headers["Cache-Control"] == "no-store"


async def test_forget_drops_paths_and_old_bytes():
    api = inventory_with_photo()
    photos = photos_for(api)
    await photos.get("7", "grande")
    new_image = "/media/part_images/tornillo_2.jpg"
    api.parts[7] = replace(api.parts[7], image=new_image, thumbnail="")
    api.media[new_image] = (JPEG + b"new", "image/jpeg")
    photos.forget(7)
    assert photos.bytes.get(IMAGE) is None
    answer = await photos.get("7", "grande")
    assert answer.body == JPEG + b"new"
    assert api.reads == [7, 7]


async def test_forget_of_an_unseen_part_is_harmless():
    photos_for(inventory_with_photo()).forget(123)


async def test_paths_are_read_again_after_five_minutes():
    api = inventory_with_photo()
    clock = Clock()
    photos = photos_for(api, clock)
    await photos.get("7", "mini")
    clock.now += 299
    await photos.get("7", "mini")
    clock.now += 2
    await photos.get("7", "mini")
    assert api.reads == [7, 7]


async def test_a_newer_version_token_reads_the_part_again():
    # The photo was replaced in InvenTree's own UI: the card learns the new token from a search, and the view must
    # not serve the old file (cached for a day by the browser) under the new token.
    api = inventory_with_photo()
    photos = photos_for(api)
    old = await photos.get("7", "grande", version_token(api.parts[7]))
    new_image = "/media/part_images/tornillo_b.jpg"
    api.parts[7] = replace(api.parts[7], image=new_image)
    api.media[new_image] = (JPEG + b"b", "image/jpeg")
    new = await photos.get("7", "grande", version_token(api.parts[7]))
    assert (old.body, new.body) == (JPEG, JPEG + b"b")
    assert api.reads == [7, 7]


async def test_matching_or_missing_version_token_uses_the_cache():
    api = inventory_with_photo()
    photos = photos_for(api)
    token = version_token(api.parts[7])
    await photos.get("7", "mini", token)
    await photos.get("7", "mini", token)
    await photos.get("7", "mini")
    assert api.reads == [7]


async def test_a_stale_token_after_a_reread_still_serves_the_current_photo():
    api = inventory_with_photo()
    photos = photos_for(api)
    answer = await photos.get("7", "grande", "deadbeef")
    assert (answer.status, answer.body) == (200, JPEG)
    await photos.get("7", "grande", "deadbeef")
    assert api.reads == [7, 7]  # each mismatch re-reads; the card's next search brings the right token


async def test_an_unexpected_error_is_an_empty_502(caplog):
    api = inventory_with_photo()

    async def broken(path):
        raise RuntimeError("secret /media/part_images/tornillo.jpg Token abc")

    api.fetch_media = broken
    answer = await photos_for(api).get("7", "grande")
    assert (answer.status, answer.body) == (502, b"")
    assert "RuntimeError" in caplog.text  # logged for the owner, never sent to the browser


# classify_media_error: why a media fetch failed, and the one case the owner has to be told about


@pytest.mark.parametrize("status", [301, 302, 303, 307, 308, 401, 403])
def test_redirect_or_authorization_error_is_media_unreachable(status):
    assert classify_media_error(InvenTreeError("HTTP", status=status)) == "media_unreachable"


def test_404_is_not_found():
    assert classify_media_error(InvenTreeError("HTTP 404", status=404)) == "not_found"


@pytest.mark.parametrize("status", [500, 502, 503, 504, None])
def test_server_errors_and_timeouts_are_unavailable(status):
    assert classify_media_error(InvenTreeError("down", status=status)) == "unavailable"


def test_too_large_is_its_own_outcome():
    assert classify_media_error(MediaTooLarge("too large")) == "too_large"


@pytest.mark.parametrize("status", [302, 401, 403])
async def test_unreachable_media_is_an_empty_uncached_404_flagged_for_the_log(status):
    api = inventory_with_photo()

    async def refused(path):
        raise InvenTreeError(f"GET {path}: HTTP {status}", status=status)

    api.fetch_media = refused
    answer = await photos_for(api).get("7", "grande")
    assert (answer.status, answer.body) == (404, b"")
    assert answer.headers == {"Cache-Control": "no-store"}
    assert answer.outcome == "media_unreachable"


async def test_other_failures_are_not_flagged_for_the_log():
    api = inventory_with_photo()
    photos = photos_for(api)
    api.missing_media.add(IMAGE)
    assert (await photos.get("7", "grande")).outcome == ""
    api.missing_media.clear()
    api.too_large.add(IMAGE)
    assert (await photos.get("7", "grande")).outcome == ""
    api.too_large.clear()
    api.fail_on.add("fetch_media")
    answer = await photos.get("7", "grande")
    assert (answer.status, answer.outcome) == (502, "")


async def test_a_refused_part_read_is_not_a_media_problem():
    # 401/403 on the JSON API means a bad token, which the integration reports elsewhere; only media paths count here.
    api = inventory_with_photo()

    async def refused(pk):
        raise InvenTreeError("HTTP 401", status=401)

    api.get_part = refused
    answer = await photos_for(api).get("7", "grande")
    assert (answer.status, answer.outcome) == (502, "")
