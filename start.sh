#!/data/data/ai.antigem/files/usr/bin/bash
# FatwaQA Archiver start karne ke liye
cd "$(dirname "$0")" || exit 1

if [ ! -d node_modules ]; then
  echo "Pehli baar: npm install..."
  npm install || exit 1
fi

if [ ! -f data/catalog.json ]; then
  echo "Catalog nahi bana. Pehle catalog banaya ja raha hai (chand minute)..."
  node cli.js catalog || exit 1
fi

exec node cli.js serve "$@"
