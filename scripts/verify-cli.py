"""Exercise the standalone CLI using a Unix Python AF_UNIX protocol fixture."""
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading

binary = Path(sys.argv[1]).resolve()
if os.name == "nt" and binary.suffix != ".exe":
    binary = binary.with_suffix(".exe")

with tempfile.TemporaryDirectory(prefix="ln-cli-") as directory:
    endpoint = str(Path(directory) / "s")
    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    server.bind(endpoint)
    server.listen(3)
    server.settimeout(5)
    requests = []
    failures = []

    def serve():
        try:
            for index in range(3):
                with server.accept()[0] as connection:
                    connection.settimeout(3)
                    line = connection.makefile("rb").readline(65536)
                    requests.append(json.loads(line))
                    reply = ({"ok": False, "error": {"code": "revision_conflict", "message": "Changed", "currentRevision": "new"}}
                             if index == 2 else {"ok": True, "result": {"revision": "fixture", "version": "1.1.0"}})
                    connection.sendall(json.dumps(reply).encode() + b"\n")
        except Exception as error:
            failures.append(error)

    worker = threading.Thread(target=serve, daemon=True)
    worker.start()

    def call(*arguments):
        return subprocess.run([str(binary), "--socket", endpoint, *arguments],
                              capture_output=True, text=True, timeout=10)

    status = call("status")
    assert status.returncode == 0 and json.loads(status.stdout)["ok"], status.stderr
    update = call("websites", "update", "site-fixture", '{"favorite":true}', "--expected-revision", "old")
    assert update.returncode == 0, update.stderr
    conflict = call("websites", "update", "site-fixture", '{"favorite":false}', "--expected-revision", "stale")
    assert conflict.returncode == 1 and not conflict.stdout
    assert json.loads(conflict.stderr)["error"]["code"] == "revision_conflict"
    guarded = call("categories", "delete", "category-fixture")
    assert guarded.returncode == 2 and not guarded.stdout
    invalid_export = Path(directory) / "invalid.json"
    invalid_export.write_text('{"ok":true,"result":"oops"}', encoding="utf-8")
    invalid = call("data", "import", str(invalid_export), "--expected-revision", "anything")
    assert invalid.returncode == 2 and not invalid.stdout
    assert json.loads(invalid.stderr)["error"]["code"] == "client_error"
    worker.join(5)
    server.close()
    assert not worker.is_alive() and not failures, failures
    assert requests[0] == {"method": "status", "params": {}}
    assert requests[1] == {"method": "websites.update", "params": {
        "id": "site-fixture", "changes": {"favorite": True}, "expectedRevision": "old"}}
    assert requests[2]["params"]["expectedRevision"] == "stale"

print("CLI AF_UNIX verification passed: query, CAS parameters, error exit, destructive-operation guard")
