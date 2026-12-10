#!/usr/bin/env bash
# Dựng thư mục site/ (Cloudflare phục vụ thẳng thư mục này). Chạy sau MỖI lần sửa js/css/html.
set -e
cd "$(dirname "$0")"
rm -rf site && mkdir -p site
npx esbuild app=js/main.js --bundle --splitting --format=esm --minify --target=es2020,safari15 --outdir=site --chunk-names=chunks/[name]-[hash] --log-level=warning
cp index.html site/index.html
cp css/app.css site/app.css
cp -r public/* site/
# bộ chạy mô hình tìm mặt (js/faces.js), chỉ tải khi AI dựng
mkdir -p site/ort && cp node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.{wasm,mjs} site/ort/
echo "Đã dựng site/: $(du -sh site | cut -f1)"
