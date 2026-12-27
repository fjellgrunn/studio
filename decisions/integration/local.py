"""Run the complete storage suite with disposable local servers and no cloud accounts."""

import contextlib
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import time
import uuid

HERE = Path(__file__).resolve().parent
REPOS = HERE.parents[2]
LOOPBACK = "127.0.0.1"


def port():
    with socket.socket() as stream:
        stream.bind((LOOPBACK, 0))
        return str(stream.getsockname()[1])


@contextlib.contextmanager
def service(root, command, address):
    with (root / (Path(command[0]).name + ".log")).open("wb") as log:
        process = subprocess.Popen(command, cwd=root, stdout=log, stderr=subprocess.STDOUT)
        try:
            deadline = time.monotonic() + 35
            while True:
                if process.poll() is not None or time.monotonic() >= deadline:
                    raise RuntimeError(Path(command[0]).name + " failed to start")
                try:
                    if isinstance(address, str):
                        with socket.socket(socket.AF_UNIX) as client:
                            client.connect(address)
                    else:
                        with socket.create_connection(address, timeout=1):
                            pass
                    break
                except OSError:
                    time.sleep(0.1)
            yield
        finally:
            process.terminate()
            try:
                process.wait(timeout=20)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


def main():
    binaries = ["node", "initdb", "postgres", "redis-server", "mongod", "fake-gcs-server", "java"]
    for binary in binaries:
        if not shutil.which(binary):
            raise RuntimeError("Add " + binary + " to PATH")
    jar = Path(os.environ["FJELL_FIRESTORE_JAR"]).resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="fjell-it-") as path, contextlib.ExitStack() as stack:
        root = Path(path).resolve()
        unix = str(root / "redis.sock")
        env = dict(os.environ, FJELL_REDIS_SOCKET=unix, FJELL_TEST_SOCKET=str(root))
        redis = [
            "redis-server",
            "--unixsocket",
            unix,
            "--unixsocketperm",
            "700",
            "--port",
            "0",
            "--dir",
            path,
            "--appendonly",
            "yes",
            "--appendfsync",
            "always",
            "--maxmemory-policy",
            "noeviction",
            "--save",
            "",
        ]
        pg = root / "pg"
        subprocess.run(
            [
                "initdb",
                "-D",
                pg,
                "-U",
                "postgres",
                "--encoding=UTF8",
                "--locale=C",
                "--auth-local=trust",
                "--auth-host=reject",
            ],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        stack.enter_context(
            service(
                root,
                ["postgres", "-D", str(pg), "-k", path, "-p", "5432", "-c", "listen_addresses="],
                str(root / ".s.PGSQL.5432"),
            )
        )
        subprocess.run(
            [
                "node",
                "--input-type=module",
                "-e",
                """
            import {Client} from 'pg';
            const db=new Client({user:'postgres',database:'postgres',port:5432,ssl:false,host:process.env.FJELL_TEST_SOCKET});
            await db.connect(); try{ await db.query('CREATE DATABASE fjell_lab'); } finally { await db.end(); }
        """,
            ],
            env=env,
            cwd=REPOS / "lib-postgresql",
            check=True,
        )
        mongo = root / "mongo"
        mongo.mkdir()
        mp = port()
        env["FJELL_MONGO_PORT"] = mp
        stack.enter_context(
            service(
                root,
                [
                    "mongod",
                    "--dbpath",
                    str(mongo),
                    "--port",
                    mp,
                    "--bind_ip",
                    LOOPBACK,
                    "--nounixsocket",
                    "--wiredTigerCacheSizeGB",
                    "0.25",
                ],
                (LOOPBACK, int(mp)),
            )
        )
        fp = port()
        env["FJELL_FIRESTORE_PORT"] = fp
        env["FIRESTORE_EMULATOR_HOST"] = LOOPBACK + ":" + fp
        stack.enter_context(
            service(
                root,
                [
                    "java",
                    "-Xmx384m",
                    "-Dio.netty.eventLoopThreads=4",
                    "-jar",
                    str(jar),
                    "--host",
                    LOOPBACK,
                    "--port",
                    fp,
                    "--project_id",
                    "demo-fjell",
                ],
                (LOOPBACK, int(fp)),
            )
        )
        gp = port()
        env["FJELL_GCS_PORT"] = gp
        env.pop("STORAGE_EMULATOR_HOST", None)
        endpoint = "http://" + LOOPBACK + ":" + gp
        stack.enter_context(
            service(
                root,
                [
                    "fake-gcs-server",
                    "-scheme",
                    "http",
                    "-backend",
                    "memory",
                    "-host",
                    LOOPBACK,
                    "-port",
                    gp,
                    "-external-url",
                    endpoint,
                ],
                (LOOPBACK, int(gp)),
            )
        )
        request_id = str(uuid.uuid4())
        restart = root / "restore"
        restart.mkdir()
        # Each phase owns a separate server process with the same AOF directory.
        for phase in ("save", "resume"):
            with service(root, redis, unix):
                subprocess.run(
                    ["node", HERE / "restart.mjs", phase, restart, request_id],
                    cwd=HERE,
                    env=env,
                    check=True,
                )
        stack.enter_context(service(root, redis, unix))
        tests = [HERE / "stores.mjs"]
        for name in ["fs", "gcs", "firestore", "redis", "mongodb", "duckdb", "sequelize"]:
            tests.append(REPOS / ("lib-" + name) / "check" / "decisions.mjs")
        subprocess.run(
            ["node", "--test", "--test-concurrency=1", *tests], cwd=HERE, env=env, check=True
        )


if __name__ == "__main__":
    main()
