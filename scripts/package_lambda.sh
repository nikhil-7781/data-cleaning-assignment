#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../api"

rm -rf build function.zip
mkdir build


python3 -m pip install \
    --platform manylinux2014_aarch64 \
    --platform manylinux_2_28_aarch64 \
    --implementation cp \
    --python-version 3.13 \
    --only-binary=:all: \
    --target build \
    --quiet \
    -r ../requirements.txt

cp ./*.py build/
(cd build && zip -qr ../function.zip .)

echo "built api/function.zip ($(du -h function.zip | cut -f1))"
