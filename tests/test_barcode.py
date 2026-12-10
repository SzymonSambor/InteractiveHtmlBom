import logging
import shutil
import subprocess
from pathlib import Path

import pytest

from InteractiveHtmlBom.core import ibom
from InteractiveHtmlBom.core.config import Config
from InteractiveHtmlBom.ecad.common import Component


def test_barcode_filter_in_generated_bom(tmp_path, monkeypatch):
    node = shutil.which("node")
    if node is None:
        pytest.skip("Node.js is required to exercise the generated BOM JavaScript")

    config = Config("test", tmp_path)
    config.show_fields = ["Value", "Footprint", "MPN", "Supplier code"]
    config.group_fields = config.show_fields
    components = [
        Component("BT1", "Battery holder", "BatteryHolder_12mm", "F",
                  extra_fields={"MPN": "BK-912"}),
        Component("U1", "555 timer", "SOIC-8", "F", extra_fields={"MPN": "NE555DR"}),
        Component("Q1", "NPN", "SOT-23", "F",
                  extra_fields={"MPN": "1PS76SB10", "Supplier code": "BC847B"}),
    ]
    pcbdata = {
        "metadata": {"title": "Barcode test", "company": "", "revision": "", "date": ""},
        "bom": ibom.generate_bom(components, config),
    }
    monkeypatch.setattr(ibom, "log", logging.getLogger(__name__))
    output = ibom.generate_file(tmp_path, "test.kicad_pcb", pcbdata, config)
    result = subprocess.run(
        [node, str(Path(__file__).with_suffix(".cjs")), output],
        capture_output=True, text=True, timeout=30,
    )
    assert result.returncode == 0, result.stdout + result.stderr
