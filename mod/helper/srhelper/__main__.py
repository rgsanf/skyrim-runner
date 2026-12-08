"""Entry point of `python -m srhelper` and the packaged exe.

No exception may reach PyInstaller's windowed bootloader: it would show an "Unhandled
exception" box and keep the process, and the single-instance mutex, alive. main() logs its
own errors; anything that still escapes ends the process at once with code 1.
"""
import os
import sys

try:
    from srhelper.app import main

    code = main()
except SystemExit:
    raise
except BaseException:
    os._exit(1)
sys.exit(code)
