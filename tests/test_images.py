"""Image validation and the safe remote fetch: magic bytes, size caps, no private addresses, checked-IP connects."""

import asyncio
import base64
import re
from dataclasses import replace

import pytest

from fakes import FakeInventory
from logic.images import (MAX_UPLOAD, MAX_VIEW, ImageError, decode_base64_image, fetch_remote_image, is_public_ip,
                          set_part_photo, validate_image, version_token)
from logic.inventree import InvenTreeError
from logic.models import Part

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 16
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 16
GIF = b"GIF89a" + b"\x00" * 16
WEBP = b"RIFF\x24\x00\x00\x00WEBPVP8 " + b"\x00" * 16

BAD = "No es una imagen válida."
BIG = "La imagen pesa más de 5 MB."
REFUSED = "Esa dirección no es válida o no se puede usar."
FAILED = "No he podido descargar la imagen."


def test_limits():
    assert MAX_UPLOAD == 5 * 1024 * 1024
    assert MAX_VIEW == 10 * 1024 * 1024


@pytest.mark.parametrize("data,expected", [
    (JPEG, ("image/jpeg", "jpg")),
    (PNG, ("image/png", "png")),
    (GIF, ("image/gif", "gif")),
    (WEBP, ("image/webp", "webp")),
    (b"GIF87a" + b"\x00" * 4, ("image/gif", "gif")),
])
def test_validate_accepts_real_headers(data, expected):
    assert validate_image(data) == expected


@pytest.mark.parametrize("data", [b"hello, I am not a picture", b"<svg xmlns='http://www.w3.org/2000/svg'/>",
                                  b"RIFF\x24\x00\x00\x00WAVEfmt ", b"\xff\xd8", b"%PDF-1.4"])
def test_validate_rejects_text_renamed_jpg(data):
    with pytest.raises(ImageError) as err:
        validate_image(data)
    assert err.value.phrase == BAD


def test_validate_rejects_empty():
    with pytest.raises(ImageError) as err:
        validate_image(b"")
    assert err.value.phrase == BAD


def test_validate_rejects_over_5mb():
    assert validate_image(JPEG + b"\x00" * (MAX_UPLOAD - len(JPEG)))[1] == "jpg"  # exactly the cap is fine
    with pytest.raises(ImageError) as err:
        validate_image(JPEG + b"\x00" * (MAX_UPLOAD - len(JPEG) + 1))
    assert err.value.phrase == BIG


def test_image_error_carries_its_phrase():
    err = ImageError("Hola.")
    assert err.phrase == "Hola." and str(err) == "Hola."


def test_base64_roundtrip_and_bad_base64():
    assert decode_base64_image(base64.b64encode(PNG).decode()) == PNG
    assert decode_base64_image(base64.encodebytes(PNG).decode()) == PNG  # line breaks are tolerated
    for bad in ("###not base64###", "abc", "", "   "):
        with pytest.raises(ImageError) as err:
            decode_base64_image(bad)
        assert err.value.phrase == BAD
    with pytest.raises(ImageError) as err:
        decode_base64_image(None)  # type: ignore[arg-type]
    assert err.value.phrase == BAD


def test_base64_over_cap_is_refused_before_decoding(monkeypatch):
    import logic.images as images

    def boom(*a, **k):
        raise AssertionError("must not decode an oversized payload")

    monkeypatch.setattr(images.base64, "b64decode", boom)
    with pytest.raises(ImageError) as err:
        decode_base64_image("A" * (MAX_UPLOAD * 2))
    assert err.value.phrase == BIG


def test_base64_decoded_just_over_cap_is_refused():
    text = base64.b64encode(JPEG + b"\x00" * (MAX_UPLOAD - len(JPEG) + 1)).decode()
    with pytest.raises(ImageError) as err:
        decode_base64_image(text)
    assert err.value.phrase == BIG


@pytest.mark.parametrize("ip", ["10.0.0.1", "192.168.1.1", "172.16.0.1", "127.0.0.1", "169.254.1.1", "0.0.0.0",
                                "::1", "fe80::1", "fc00::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "100.64.0.1",
                                "224.0.0.1", "ff02::1", "ff0e::1", "255.255.255.255", "240.0.0.1", "::",
                                "::7f00:1", "64:ff9b::7f00:1", "2002:7f00:1::1", "fe80::1%eth0", "not an ip", "",
                                "fec0::1", "feff::1", "2606:4700:4700::1111%eth0", "2606:4700:4700::1111%1"])
def test_is_public_ip_false(ip):
    assert is_public_ip(ip) is False


@pytest.mark.parametrize("ip", ["8.8.8.8", "2606:4700:4700::1111", "::ffff:8.8.8.8"])
def test_is_public_ip_true(ip):
    assert is_public_ip(ip) is True


# ---- remote fetch, fully offline ------------------------------------------------------------------------------

PUBLIC = "93.184.216.34"
OTHER_PUBLIC = "8.8.4.4"


async def _chunks(data: bytes, size: int = 64 * 1024):
    for i in range(0, len(data), size):
        yield data[i:i + size]


class Net:
    """Fake resolver + fake connection. `routes` maps url -> (status, location, body)."""

    def __init__(self, dns=None, routes=None):
        self.dns = dns or {}
        self.routes = routes or {}
        self.resolved = []
        self.opened = []

    def resolve(self, host):
        self.resolved.append(host)
        return self.dns[host]

    async def open_url(self, url, ip, headers):
        self.opened.append((url, ip, dict(headers)))
        status, location, body = self.routes[url]
        return status, location, _chunks(body) if body is not None else None

    async def fetch(self, url):
        return await fetch_remote_image(url, resolve=self.resolve, open_url=self.open_url)


@pytest.mark.parametrize("url", [
    "file:///x", "ftp://x/a.png", "gopher://a/", "javascript:alert(1)", "//example.com/a.png", "example.com/a.png",
    "", "http://", "http:///a.png", "http://user:pass@example.com/a.png",
    "http://127.0.0.1/a.png", "http://[::1]/a.png", "http://10.1.2.3:8123/a.png", "http://[::ffff:127.0.0.1]/a.png",
    "http://localhost/a.png", "http://nas.local/a.png", "http://mixed.example/a.png", "http://nowhere.example/a.png",
])
async def test_fetch_refuses_bad_schemes_and_private_hosts(url):
    net = Net(dns={"localhost": ["127.0.0.1"], "nas.local": ["192.168.1.5"], "mixed.example": [PUBLIC, "192.168.1.5"],
                   "nowhere.example": []},
              routes={})
    with pytest.raises(ImageError) as err:
        await net.fetch(url)
    assert err.value.phrase == REFUSED
    assert net.opened == []  # nothing was ever connected to


async def test_fetch_refuses_when_resolution_fails():
    def resolve(host):
        raise OSError("no such host")

    async def open_url(*a):
        raise AssertionError("must not connect")

    with pytest.raises(ImageError) as err:
        await fetch_remote_image("http://nope.example/a.png", resolve=resolve, open_url=open_url)
    assert err.value.phrase == REFUSED


async def test_fetch_returns_bytes_and_accepts_async_resolver():
    async def resolve(host):
        return [PUBLIC]

    net = Net(routes={"https://img.example/a.png": (200, None, PNG)})
    data = await fetch_remote_image("https://img.example/a.png", resolve=resolve, open_url=net.open_url)
    assert data == PNG


async def test_fetch_follows_redirect_and_rechecks_each_hop():
    net = Net(dns={"a.example": [PUBLIC], "b.example": [OTHER_PUBLIC], "evil.example": ["192.168.1.5"]},
              routes={
                  "http://a.example/start": (302, "http://b.example/final.png", None),
                  "http://b.example/final.png": (200, None, JPEG),
                  "http://a.example/to-private": (302, "http://evil.example/x.png", None),
                  "http://a.example/to-literal": (301, "http://127.0.0.1/x.png", None),
                  "http://a.example/to-file": (302, "file:///etc/passwd", None),
                  "http://a.example/relative": (307, "/final.png", None),
                  "http://a.example/final.png": (200, None, GIF),
              })
    assert await net.fetch("http://a.example/start") == JPEG
    assert net.resolved == ["a.example", "b.example"]  # each hop was resolved and checked

    for target in ("to-private", "to-literal", "to-file"):
        with pytest.raises(ImageError) as err:
            await net.fetch(f"http://a.example/{target}")
        assert err.value.phrase == REFUSED
    assert all("evil" not in u and "127.0.0.1" not in u for u, _, _ in net.opened)

    assert await net.fetch("http://a.example/relative") == GIF  # relative Location resolves against the hop


async def test_fetch_gives_up_after_three_redirects():
    routes = {f"http://a.example/{i}": (302, f"http://a.example/{i + 1}", None) for i in range(6)}
    routes["http://a.example/3"] = (200, None, PNG)
    net = Net(dns={"a.example": [PUBLIC]}, routes=routes)
    assert await net.fetch("http://a.example/0") == PNG  # three redirects are allowed

    routes["http://a.example/3"] = (302, "http://a.example/4", None)
    routes["http://a.example/4"] = (200, None, PNG)
    with pytest.raises(ImageError) as err:
        await net.fetch("http://a.example/0")  # a fourth is not
    assert err.value.phrase == FAILED


async def test_fetch_redirect_without_location_fails():
    net = Net(dns={"a.example": [PUBLIC]}, routes={"http://a.example/x": (302, None, None)})
    with pytest.raises(ImageError) as err:
        await net.fetch("http://a.example/x")
    assert err.value.phrase == FAILED


async def test_fetch_connects_to_the_checked_ip():
    net = Net(dns={"a.example": [PUBLIC, OTHER_PUBLIC], "b.example": [OTHER_PUBLIC]},
              routes={"http://a.example/start": (302, "https://b.example/x.png", None),
                      "https://b.example/x.png": (200, None, WEBP)})
    assert await net.fetch("http://a.example/start") == WEBP
    assert [(u, ip) for u, ip, _ in net.opened] == [("http://a.example/start", PUBLIC),
                                                    ("https://b.example/x.png", OTHER_PUBLIC)]
    assert net.opened[0][2].get("Host") == "a.example"  # the name still travels in the Host header


async def test_fetch_connects_to_an_ip_literal_without_resolving():
    net = Net(routes={"http://8.8.8.8/a.png": (200, None, PNG)})
    assert await net.fetch("http://8.8.8.8/a.png") == PNG
    assert net.resolved == [] and net.opened[0][1] == "8.8.8.8"


async def test_fetch_non_200_fails():
    net = Net(dns={"a.example": [PUBLIC]},
              routes={"http://a.example/404": (404, None, b""), "http://a.example/500": (500, None, None)})
    for path in ("404", "500"):
        with pytest.raises(ImageError) as err:
            await net.fetch(f"http://a.example/{path}")
        assert err.value.phrase == FAILED


async def test_fetch_network_error_fails():
    async def open_url(url, ip, headers):
        raise ConnectionError("reset")

    with pytest.raises(ImageError) as err:
        await fetch_remote_image("http://8.8.8.8/a.png", resolve=lambda h: [PUBLIC], open_url=open_url)
    assert err.value.phrase == FAILED


async def test_fetch_total_timeout():
    async def open_url(url, ip, headers):
        await asyncio.sleep(5)

    with pytest.raises(ImageError) as err:
        await fetch_remote_image("http://8.8.8.8/a.png", resolve=lambda h: [PUBLIC], open_url=open_url, timeout=0.05)
    assert err.value.phrase == FAILED


async def test_fetch_rejects_a_non_image_body():
    net = Net(dns={"a.example": [PUBLIC]}, routes={"http://a.example/x": (200, None, b"<html>not an image</html>")})
    with pytest.raises(ImageError) as err:
        await net.fetch("http://a.example/x")
    assert err.value.phrase == BAD


async def test_fetch_stops_streaming_at_5mb():
    pulled = 0
    closed = False

    async def endless():
        nonlocal pulled, closed
        try:
            yield JPEG
            while True:
                pulled += 1
                yield b"\x00" * (256 * 1024)
        finally:
            closed = True

    async def open_url(url, ip, headers):
        return 200, None, endless()

    with pytest.raises(ImageError) as err:
        await fetch_remote_image("http://8.8.8.8/a.png", resolve=lambda h: [PUBLIC], open_url=open_url)
    assert err.value.phrase == BIG
    assert pulled <= MAX_UPLOAD // (256 * 1024) + 2  # it stopped right after the cap, not at the end of the stream
    await asyncio.sleep(0)
    assert closed


async def test_fetch_accepts_exactly_5mb():
    body = JPEG + b"\x00" * (MAX_UPLOAD - len(JPEG))
    net = Net(routes={"http://8.8.8.8/a.png": (200, None, body)})
    assert len(await net.fetch("http://8.8.8.8/a.png")) == MAX_UPLOAD


# ---- hardening ------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("url", ["http://8.8.8.8:0/a.png", "https://a.example:0/a.png"])
async def test_fetch_refuses_port_zero(url):
    net = Net(dns={"a.example": [PUBLIC]}, routes={})
    with pytest.raises(ImageError) as err:
        await net.fetch(url)
    assert err.value.phrase == REFUSED
    assert net.opened == []


@pytest.mark.parametrize("url", [None, 42, b"http://8.8.8.8/a.png", ["http://8.8.8.8/a.png"]])
async def test_fetch_non_string_url_is_a_refused_address(url):
    net = Net(routes={})
    with pytest.raises(ImageError) as err:
        await net.fetch(url)
    assert err.value.phrase == REFUSED
    assert net.opened == []


class _BadClose:
    """A stream whose close always fails, to prove that failure never hides the real outcome."""

    def __init__(self, body: bytes):
        self.body = body

    def __aiter__(self):
        return self._iter()

    async def _iter(self):
        yield self.body

    async def aclose(self):
        raise RuntimeError("close blew up")


async def test_fetch_close_failure_never_replaces_the_pending_error():
    async def not_found(url, ip, headers):
        return 404, None, _BadClose(b"")

    with pytest.raises(ImageError) as err:
        await fetch_remote_image("http://8.8.8.8/a.png", resolve=lambda h: [PUBLIC], open_url=not_found)
    assert err.value.phrase == FAILED  # not the RuntimeError from the close

    async def too_big(url, ip, headers):
        return 200, None, _BadClose(JPEG + b"\x00" * MAX_UPLOAD)

    with pytest.raises(ImageError) as err:
        await fetch_remote_image("http://8.8.8.8/a.png", resolve=lambda h: [PUBLIC], open_url=too_big)
    assert err.value.phrase == BIG


async def test_fetch_close_failure_after_success_still_returns_the_bytes():
    async def open_url(url, ip, headers):
        return 200, None, _BadClose(PNG)

    assert await fetch_remote_image("http://8.8.8.8/a.png", resolve=lambda h: [PUBLIC], open_url=open_url) == PNG


# ---- version token and the photo service ----------------------------------------------------------------------

def _part(**kw):
    return Part(5, "Tornillo M3x8", 0, 0, **kw)


def test_version_token_empty_without_image_and_changes_with_it():
    assert version_token(_part()) == ""
    first = version_token(_part(image="/media/part_images/5_a.jpg"))
    second = version_token(_part(image="/media/part_images/5_b.jpg"))
    assert len(first) == 8 and all(c in "0123456789abcdef" for c in first)
    assert first != second
    assert first == version_token(_part(image="/media/part_images/5_a.jpg", thumbnail="/media/x.thumbnail.jpg"))


def _inventory():
    return FakeInventory([_part()])


async def _no_fetch(url):
    raise AssertionError("must not download")


@pytest.mark.parametrize("kwargs", [
    {},
    {"data": PNG, "url": "http://8.8.8.8/a.png"},
    {"data": PNG, "remove": True},
    {"url": "http://8.8.8.8/a.png", "remove": True},
    {"data": PNG, "url": "http://8.8.8.8/a.png", "remove": True},
])
async def test_set_photo_requires_exactly_one_of_three(kwargs):
    fake = _inventory()
    call = {"data": None, "url": None, "remove": False, **kwargs}
    result = await set_part_photo(fake, 5, fetch=_no_fetch, **call)
    assert result == {"frase": "Indica una sola cosa: subir, enlazar o quitar la foto.", "hecho": False}
    assert fake.images == {} and fake.parts[5].image == ""


async def test_set_photo_from_base64_stores_and_returns_token():
    fake = _inventory()
    data = decode_base64_image(base64.b64encode(PNG).decode())
    result = await set_part_photo(fake, 5, data=data, url=None, remove=False, fetch=_no_fetch)
    assert result["frase"] == "Foto guardada." and result["hecho"] is True
    assert fake.images[5] == PNG
    # The file name is built from the part and the detected type, never taken from the person.
    assert re.fullmatch(r"/media/part_images/5_5_[0-9a-f]{8}\.png", fake.parts[5].image)
    assert fake.media[fake.parts[5].image] == (PNG, "image/png")
    assert version_token(fake.parts[5]) != ""


async def test_two_uploads_of_the_same_type_get_different_file_names():
    # InvenTree keeps the name it is given (verified live), so a replacement with the same name would keep the same
    # path and the card's version token would never change.
    fake = _inventory()
    await set_part_photo(fake, 5, data=PNG, url=None, remove=False, fetch=_no_fetch)
    first = fake.parts[5].image
    await set_part_photo(fake, 5, data=PNG, url=None, remove=False, fetch=_no_fetch)
    second = fake.parts[5].image
    assert first != second
    assert version_token(replace(_part(), image=first)) != version_token(replace(_part(), image=second))


async def test_set_photo_from_url_uses_fetch():
    fake = _inventory()
    asked = []

    async def fetch(url):
        asked.append(url)
        return JPEG

    result = await set_part_photo(fake, 5, data=None, url="https://img.example/x.png", remove=False, fetch=fetch)
    assert asked == ["https://img.example/x.png"]
    assert result["frase"] == "Foto guardada." and result["hecho"] is True
    # judged by the bytes, not by the .png in the URL
    assert re.fullmatch(r"/media/part_images/5_5_[0-9a-f]{8}\.jpg", fake.parts[5].image)
    assert fake.media[fake.parts[5].image][1] == "image/jpeg"


async def test_set_photo_from_url_shows_the_fetch_failure_phrase():
    fake = _inventory()

    async def fetch(url):
        raise ImageError(REFUSED)

    result = await set_part_photo(fake, 5, data=None, url="http://10.0.0.1/x.png", remove=False, fetch=fetch)
    assert result == {"frase": REFUSED, "hecho": False}
    assert fake.images == {}


@pytest.mark.parametrize("data,phrase", [
    (b"not a picture", BAD),
    (b"", BAD),
    pytest.param(JPEG + b"\x00" * MAX_UPLOAD, BIG, id="over-5mb"),
])
async def test_set_photo_rejects_non_image(data, phrase):
    fake = _inventory()
    result = await set_part_photo(fake, 5, data=data, url=None, remove=False, fetch=_no_fetch)
    assert result == {"frase": phrase, "hecho": False}
    assert fake.images == {} and fake.parts[5].image == ""


async def test_set_photo_rejects_a_non_image_from_url():
    fake = _inventory()

    async def fetch(url):
        return b"<html></html>"

    result = await set_part_photo(fake, 5, data=None, url="http://8.8.8.8/x", remove=False, fetch=fetch)
    assert result == {"frase": BAD, "hecho": False}
    assert fake.images == {}


async def test_remove_photo():
    fake = _inventory()
    await set_part_photo(fake, 5, data=PNG, url=None, remove=False, fetch=_no_fetch)
    result = await set_part_photo(fake, 5, data=None, url=None, remove=True, fetch=_no_fetch)
    assert result["frase"] == "Foto quitada." and result["hecho"] is True
    assert fake.images == {} and fake.parts[5].image == ""


async def test_set_photo_inventree_down():
    fake = _inventory()
    fake.fail_on = {"set_part_image"}
    result = await set_part_photo(fake, 5, data=PNG, url=None, remove=False, fetch=_no_fetch)
    assert result == {"frase": "No puedo consultar el inventario ahora mismo.", "hecho": False}
    fake.fail_on = {"clear_part_image"}
    result = await set_part_photo(fake, 5, data=None, url=None, remove=True, fetch=_no_fetch)
    assert result == {"frase": "No puedo consultar el inventario ahora mismo.", "hecho": False}



@pytest.mark.parametrize("status", [400, 413, 415])
async def test_set_photo_rejected_by_inventree_is_not_reported_as_down(status):
    fake = _inventory()

    async def reject(*args, **kwargs):
        raise InvenTreeError("PATCH /api/part/5/: HTTP rejected", status=status)

    fake.set_part_image = reject
    result = await set_part_photo(fake, 5, data=PNG, url=None, remove=False, fetch=_no_fetch)
    assert result == {"frase": "InvenTree no ha aceptado la imagen.", "hecho": False}


@pytest.mark.parametrize("status", [None, 401, 404, 500, 502])
async def test_set_photo_other_inventree_failures_still_say_down(status):
    fake = _inventory()

    async def fail(*args, **kwargs):
        raise InvenTreeError("PATCH /api/part/5/: failed", status=status)

    fake.set_part_image = fail
    result = await set_part_photo(fake, 5, data=PNG, url=None, remove=False, fetch=_no_fetch)
    assert result == {"frase": "No puedo consultar el inventario ahora mismo.", "hecho": False}

