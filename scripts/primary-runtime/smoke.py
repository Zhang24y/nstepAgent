"""Exercise the relocated script payload with its own isolated interpreter."""

import importlib.metadata
import json
import subprocess
import sys
from pathlib import Path

import numpy
# NumPy testing helpers require this native extension even without upstream test directories.
import numpy._core._multiarray_tests
import openpyxl
import pandas


def check_interpreters():
    """Exercise command aliases, child execution and a pip-enabled virtual environment."""
    executable = Path(sys.executable)
    names = [executable.name] if sys.platform == "win32" else ["python", "python3", f"python{sys.version_info.major}.{sys.version_info.minor}"]
    for name in names:
        interpreter = executable.with_name(name)
        subprocess.run([
            str(interpreter), "-I", "-B", "-c",
            "import subprocess, sys; from pathlib import Path; "
            "assert Path(sys.executable) == Path(sys.argv[1]); "
            "subprocess.run([sys.executable, '-I', '-B', '-c', 'import ssl, sqlite3, ctypes'], check=True, timeout=30)",
            str(interpreter),
        ], check=True, timeout=60)


def check_versions(expected):
    """Every recorded distribution imports from the payload and reports its recorded version."""
    for name, version in expected.items():
        importlib.metadata.version(name)
        installed = importlib.metadata.version(name)
        if installed != version:
            raise SystemExit(f"payload smoke: {name} reports {installed}, the lock records {version}")


def check_libraries():
    """The two analysis libraries the product's code cells use, with their native code."""
    frame = pandas.DataFrame({"x": [1, 2, 3]})
    if int(frame["x"].sum()) != 6:
        raise SystemExit("payload smoke: pandas computes a wrong sum")
    if int(numpy.arange(3).prod()) != 0:
        raise SystemExit("payload smoke: numpy computes a wrong product")
    sheet = openpyxl.Workbook()
    sheet.active["A1"] = 1
    if sheet.active["A1"].value != 1:
        raise SystemExit("payload smoke: openpyxl does not round-trip a cell")


def main():
    expected = json.loads(sys.argv[1])
    check_interpreters()
    check_versions(expected)
    check_libraries()
    print("payload smoke: ok")


if __name__ == "__main__":
    main()
