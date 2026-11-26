"""The real fetch transport: pinned to the checked IP, original Host, no redirects followed, bounded chunks."""

import pytest
from aiohttp import web
from aiohttp.test_utils import TestServer

import logic.images
from logic.images import ImageError, fetch_remote_image
from logic.remote import CHUNK, TIMEOUT, PinnedResolver, ascii_host, open_url, request_options, resolve_host

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 16


@pytest.fixture
async def srv():
    seen = []

    async def handle(request: web.Request):
        seen.append((request.path, dict(request.headers)))
        if request.path == "/redirect":
            raise web.HTTPFound("/photo.jpg")
        if request.path == "/big":
            resp = web.StreamResponse(headers={"Content-Type": "application/octet-stream"})
            await resp.prepare(request)
            for _ in range(4):
                await resp.write(b"x" * 100_000)
            return resp
        if request.path == "/photo.jpg":
            return web.Response(body=JPEG, content_type="image/jpeg")
        return web.Response(status=404)

    app = web.Application()
    app.router.add_route("GET", "/{tail:.*}", handle)
    server = TestServer(app, host="127.0.0.1")
    await server.start_server()
    server.seen = seen
    yield server
    await server.close()


async def read_all(stream) -> list[bytes]:
    chunks = [chunk async for chunk in stream]
    await stream.aclose()
    return chunks


async def test_connects_to_the_given_ip_whatever_the_url_names(srv):
    # The name does not exist: only the pinned resolver can make this request reach the local server.
    url = f"http://photos.invalid:{srv.port}/photo.jpg"
    status, location, stream = await open_url(url, "127.0.0.1", {"Host": f"photos.invalid:{srv.port}"})
    assert (status, location) == (200, None)
    assert b"".join(await read_all(stream)) == JPEG
    ((path, headers),) = srv.seen
    assert path == "/photo.jpg"
    assert headers["Host"] == f"photos.invalid:{srv.port}"
    assert headers["Accept-Encoding"] == "identity"
    assert "Cookie" not in headers and "Authorization" not in headers


async def test_does_not_follow_redirects(srv):
    url = f"http://photos.invalid:{srv.port}/redirect"
    status, location, stream = await open_url(url, "127.0.0.1", {"Host": "photos.invalid"})
    await stream.aclose()
    assert (status, location) == (302, "/photo.jpg")
    assert [path for path, _ in srv.seen] == ["/redirect"]


async def test_body_comes_in_bounded_chunks(srv):
    status, _, stream = await open_url(f"http://127.0.0.1:{srv.port}/big", "127.0.0.1", {"Host": "127.0.0.1"})
    chunks = await read_all(stream)
    assert status == 200
    assert sum(map(len, chunks)) == 400_000
    assert max(map(len, chunks)) <= CHUNK


async def test_a_url_naming_another_ip_is_refused_before_connecting(srv):
    with pytest.raises(ValueError):
        await open_url(f"http://127.0.0.2:{srv.port}/photo.jpg", "127.0.0.1", {"Host": "127.0.0.2"})
    with pytest.raises(ValueError):
        await open_url(f"http://2130706433:{srv.port}/photo.jpg", "127.0.0.1", {"Host": "2130706433"})
    assert srv.seen == []


async def test_with_fetch_remote_image_every_hop_goes_to_the_checked_ip(srv, monkeypatch):
    # The local server is not public; pretend it is to run the real transport end to end.
    monkeypatch.setattr(logic.images, "is_public_ip", lambda ip: True)
    looked_up = []

    def resolve(host):
        looked_up.append(host)
        return ["127.0.0.1"]

    data = await fetch_remote_image(f"http://photos.invalid:{srv.port}/redirect", resolve=resolve, open_url=open_url)
    assert data == JPEG
    assert looked_up == ["photos.invalid", "photos.invalid"]  # the redirect hop was checked again
    assert [path for path, _ in srv.seen] == ["/redirect", "/photo.jpg"]


async def test_with_fetch_remote_image_a_big_body_stops_at_the_cap(srv, monkeypatch):
    monkeypatch.setattr(logic.images, "is_public_ip", lambda ip: True)
    monkeypatch.setattr(logic.images, "MAX_UPLOAD", 150_000)
    with pytest.raises(ImageError) as err:
        await fetch_remote_image(f"http://127.0.0.1:{srv.port}/big", resolve=lambda h: [], open_url=open_url)
    assert err.value.phrase == "La imagen pesa más de 5 MB."


def test_https_keeps_the_typed_host_for_tls():
    options = request_options("https://Fotos.Example.com/a.jpg", "93.184.216.34", {"Host": "fotos.example.com"})
    assert options["server_hostname"] == "fotos.example.com"
    assert options["allow_redirects"] is False
    assert "server_hostname" not in request_options("http://fotos.example.com/a.jpg", "93.184.216.34", {"Host": "x"})
    ip_url = request_options("https://93.184.216.34/a.jpg", "93.184.216.34", {"Host": "93.184.216.34"})
    assert "server_hostname" not in ip_url


def test_non_ascii_host_is_idna_encoded():
    assert ascii_host("ñandú.es") == "xn--and-6ma2c.es"
    assert ascii_host("example.com") == "example.com"
    options = request_options("https://ñandú.es:8443/a.jpg", "93.184.216.34", {"Host": "ñandú.es:8443"})
    assert options["headers"]["Host"] == "xn--and-6ma2c.es:8443"
    assert options["server_hostname"] == "xn--and-6ma2c.es"


def test_timeouts():
    assert (TIMEOUT.total, TIMEOUT.connect, TIMEOUT.sock_connect) == (10, 5, 5)


async def test_pinned_resolver_always_answers_the_same_ip():
    resolver = PinnedResolver("2001:db8::1")
    (answer,) = await resolver.resolve("anything.example", 443)
    assert (answer["host"], answer["port"], answer["hostname"]) == ("2001:db8::1", 443, "anything.example")


async def test_resolve_host_returns_ip_strings():
    ips = await resolve_host("localhost")
    assert ips and set(ips) <= {"127.0.0.1", "::1"}


async def test_resolve_host_looks_up_the_same_ascii_name_that_goes_on_the_wire(monkeypatch):
    asked = []

    class Loop:
        async def getaddrinfo(self, host, port, **kwargs):
            asked.append(host)
            return [(2, 1, 6, "", ("93.184.216.34", 0)), (2, 1, 6, "", ("93.184.216.34", 0))]

    monkeypatch.setattr("logic.remote.asyncio.get_running_loop", lambda: Loop())
    assert await resolve_host("faß.de") == ["93.184.216.34"]
    assert asked == ["xn--fa-hia.de"]  # IDNA 2008 like aiohttp, not Python's IDNA 2003 "fass.de"
