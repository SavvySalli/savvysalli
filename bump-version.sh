#!/bin/sh
# Run before each publish: tags the site's scripts and styles with the latest version,
# so browsers fetch fresh copies instead of old cached ones.
V=$(git rev-parse --short HEAD)
for f in index.html sale.html 404.html sale/index.html seller.html cancel/index.html contribute/index.html; do
  sed -i -E "s#((src|href)=\"/(js|css)/[A-Za-z0-9._-]+\.(js|css))(\?v=[A-Za-z0-9]+)?\"#\1?v=$V\"#g" "$f"
done
