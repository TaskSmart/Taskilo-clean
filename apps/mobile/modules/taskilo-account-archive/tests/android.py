#!/usr/bin/env python3
"""Run standalone Kotlin transport tests using cached artifacts; never download packages."""
import os
from pathlib import Path
import subprocess
import tempfile
import time

root = Path(__file__).resolve().parent.parent
gradle = Path(os.environ.get("GRADLE_USER_HOME", str(Path.home() / ".gradle")))
cache = gradle / "caches/modules-2/files-2.1"


def artifact(group, name, version):
    paths = list((cache / group / name / version).glob(f"*/{name}-{version}.jar"))
    if len(paths) != 1:
        raise SystemExit(f"Required cached artifact is unavailable: {group}:{name}:{version}")
    return str(paths[0])


compiler = [artifact("org.jetbrains.kotlin", name, version) for name, version in [
    ("kotlin-compiler-embeddable", "2.2.0"), ("kotlin-stdlib", "2.2.0"),
    ("kotlin-script-runtime", "2.2.0"), ("kotlin-reflect", "1.6.10"),
    ("kotlin-daemon-embeddable", "2.2.0")
]] + [artifact("org.jetbrains.kotlinx", "kotlinx-coroutines-core-jvm", "1.8.0"),
      artifact("org.jetbrains", "annotations", "13.0")]
runtime = [artifact("org.jetbrains.kotlin", "kotlin-stdlib", "2.2.0"),
           artifact("com.squareup.okhttp3", "okhttp", "4.12.0"),
           artifact("com.squareup.okio", "okio-jvm", "3.6.0")]
java = os.environ.get("JAVA_HOME")
java = str(Path(java) / "bin/java") if java else "java"

with tempfile.TemporaryDirectory(prefix="taskilo-archive-kotlin-") as temporary:
    output = Path(temporary)
    sources = [root / "android/src/main/java/com/taskilo/accountarchive/AccountArchiveTransfers.kt",
               root / "tests/AccountArchiveTransfersTests.kt"]
    subprocess.run([java, "-cp", os.pathsep.join(compiler), "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
                    "-no-stdlib", "-no-reflect", "-jvm-target", "17", "-classpath", os.pathsep.join(runtime),
                    "-d", str(output / "tests.jar"), *map(str, sources)], check=True)
    fixture = subprocess.Popen(["node", str(root / "tests/fixture.mjs"), str(output / "endpoint")])
    try:
        for _ in range(100):
            if (output / "endpoint").exists():
                break
            if fixture.poll() is not None:
                raise SystemExit("Archive fixture exited before startup")
            time.sleep(0.05)
        endpoint = (output / "endpoint").read_text()
        subprocess.run([java, "-cp", os.pathsep.join([str(output / "tests.jar"), *runtime]),
                        "com.taskilo.accountarchive.AccountArchiveTransfersTestsKt", endpoint], check=True)
    finally:
        fixture.terminate()
        try:
            fixture.wait(timeout=5)
        except subprocess.TimeoutExpired:
            fixture.kill()
            fixture.wait()
