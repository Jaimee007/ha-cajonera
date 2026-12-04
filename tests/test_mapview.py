from logic.mapview import map_attributes
from logic.models import Drawer
from logic.settings import Settings
from logic.simulator import DrawerSimulator

KEYS = {"direccion", "nombre", "x", "y", "ancho", "alto", "modo", "rgb", "rgb2", "efecto", "abierto", "bajo", "error"}


async def test_map_attributes_keeps_existing_fields_and_adds_effect():
    sim = DrawerSimulator([Drawer(0, 0, 0), Drawer(17, 0, 1, width=2)])
    sim.search([0, 17], low={17})
    by_address = {c["direccion"]: c for c in map_attributes(sim.states(), {17})}
    assert set(by_address[0]) == KEYS
    assert by_address[0] | {} == {
        "direccion": 0, "nombre": "A1", "x": 0, "y": 0, "ancho": 1, "alto": 1, "modo": "buscado",
        "rgb": [0, 0, 255], "rgb2": None, "efecto": "blink", "abierto": False, "bajo": False, "error": None,
    }
    assert (by_address[17]["efecto"], by_address[17]["rgb"], by_address[17]["rgb2"], by_address[17]["bajo"]) == (
        "alternate", [0, 0, 255], [255, 120, 0], True)
    assert by_address[17]["ancho"] == 2


def test_idle_drawer_is_solid_black():
    sim = DrawerSimulator([Drawer(0, 0, 0)])
    (cell,) = map_attributes(sim.states(), set())
    assert (cell["modo"], cell["efecto"], cell["rgb"], cell["rgb2"]) == ("reposo", "solid", [0, 0, 0], None)


def test_error_drawer_has_no_name():
    sim = DrawerSimulator([Drawer(5, None, None, error="duplicada")])
    (cell,) = map_attributes(sim.states(), set())
    assert cell["nombre"] is None and cell["error"] == "duplicada"


async def test_configured_pattern_reaches_the_attributes():
    sim = DrawerSimulator([Drawer(0, 0, 0)], settings=Settings.from_options({"patterns": {"seleccionado": "magenta_breathe"}}))
    sim.select(0)
    (cell,) = map_attributes(sim.states(), set())
    assert (cell["modo"], cell["efecto"], cell["rgb"]) == ("seleccionado", "breathe", [255, 0, 255])
