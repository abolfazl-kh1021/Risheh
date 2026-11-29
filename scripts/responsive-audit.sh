#!/bin/bash
# Responsive overflow audit — checks document horizontal overflow + element overflow
# Usage: bash scripts/responsive-audit.sh
set -u
BASE="http://localhost:3000"
VIEWS=(home "categories/all" product login cart verify favorites dashboard orders discounts blog contact about admin)
declare -a PRODUCT_URL=("$BASE/#/product/cmx213099003borqxfxiilkct")

for W in 360 390 560 768 1024 1440; do
  agent-browser set viewport $W 860 >/dev/null 2>&1
  for V in "${VIEWS[@]}"; do
    case "$V" in
      product) URL="${PRODUCT_URL[0]}" ;;
      *) URL="$BASE/#/$V" ;;
    esac
    agent-browser open "$URL" >/dev/null 2>&1
    sleep 1.2
    RES=$(agent-browser eval "(() => {
      const doc = document.scrollingElement;
      const over = doc.scrollWidth - doc.clientWidth;
      let culprits = [];
      if (over > 1) {
        const vw = doc.clientWidth;
        document.querySelectorAll('body *').forEach(el => {
          const r = el.getBoundingClientRect();
          if (r.width > 0 && (r.right > vw + 8 || r.left < -8)) {
            const cls = (el.className && typeof el.className === 'string') ? el.className.split(' ').slice(0,3).join('.') : '';
            culprits.push(el.tagName + '.' + cls);
          }
        });
      }
      return over > 1 ? 'OVERFLOW ' + over + 'px :: ' + culprits.slice(0,4).join(' | ') : 'ok';
    })()" 2>/dev/null | tr -d '"')
    echo "w=$W view=$V → $RES"
  done
done
