#!/usr/bin/env bash
#
# FatwaQA — Oracle Cloud "Always Free" (ya kisi bhi Ubuntu 22.04/24.04 server) par
# ek hi command se install karne ki script.
#
# Istemal:
#   sudo bash deploy/oracle-setup.sh fatwa.yourdomain.com
#
# Domain ke baghair (sirf test ke liye, PWA install nahi hoga):
#   sudo bash deploy/oracle-setup.sh
#
# Shart: project pehle se /opt/fatwaqa mein mojood ho (scp/rsync/GitHub se),
#        aur data/catalog.json bhi sath ho.
#
# Yeh script: Node.js 22, qpdf, firewall, systemd service aur Caddy (HTTPS) laga deti hai.

set -euo pipefail

DOMAIN="${1:-}"
APP_DIR="${APP_DIR:-/opt/fatwaqa}"
APP_USER="${APP_USER:-fatwa}"
NODE_MAJOR="${NODE_MAJOR:-22}"

say() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m[!] %s\033[0m\n' "$*"; }
die() { printf '\033[1;31m[x] %s\033[0m\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "Root se chalayein:  sudo bash deploy/oracle-setup.sh <domain>"
[[ -f "$APP_DIR/server.js" ]] || die "$APP_DIR mein server.js nahi mila. Pehle project upload karein."
[[ -f "$APP_DIR/data/catalog.json" ]] || warn "$APP_DIR/data/catalog.json nahi mila — app khulegi magar fatawa list khali hogi."

say "1/8 — packages install ho rahe hain"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq curl ca-certificates gnupg qpdf ufw rsync >/dev/null

say "2/8 — Node.js $NODE_MAJOR"
if command -v node >/dev/null 2>&1 && [[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ]]; then
  echo "Node $(node -v) pehle se mojood hai."
else
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
echo "node $(node -v) · qpdf $(qpdf --version | head -1 | awk '{print $2}')"

say "3/8 — firewall (22, 80, 443)"
ufw allow OpenSSH >/dev/null 2>&1 || true
ufw allow 80/tcp >/dev/null 2>&1 || true
ufw allow 443/tcp >/dev/null 2>&1 || true
ufw --force enable >/dev/null 2>&1 || true
# Oracle Cloud ke andar bhi security list / NSG mein 80 aur 443 kholna zaroori hai.

say "4/8 — app user '$APP_USER'"
id -u "$APP_USER" >/dev/null 2>&1 || adduser --disabled-password --gecos "" "$APP_USER" >/dev/null
mkdir -p "$APP_DIR/data" "$APP_DIR/output" "$APP_DIR/data/tmp"
chown -R "$APP_USER:$APP_USER" "$APP_DIR"

say "5/8 — npm dependencies"
su -s /bin/bash "$APP_USER" -c "cd '$APP_DIR' && npm install --omit=dev --no-audit --no-fund"

say "6/8 — systemd service"
cat > /etc/systemd/system/fatwaqa.service <<'UNIT'
[Unit]
Description=FatwaQA Archiver (fatwaqa.com PDF builder)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=fatwa
Group=fatwa
WorkingDirectory=/opt/fatwaqa

Environment=NODE_ENV=production
Environment=HOST=127.0.0.1
Environment=PORT=8080
# download na hui PDF itne ghante baad delete (default 24)
Environment=OUTPUT_TTL_HOURS=24

ExecStart=/usr/bin/node cli.js serve

Restart=always
RestartSec=3

NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/opt/fatwaqa/data /opt/fatwaqa/output

LimitNOFILE=4096

[Install]
WantedBy=multi-user.target
UNIT

# agar APP_DIR default se different hai to unit ko theek karein
if [[ "$APP_DIR" != "/opt/fatwaqa" ]]; then
  sed -i "s#/opt/fatwaqa#$APP_DIR#g; s#User=fatwa#User=$APP_USER#g; s#Group=fatwa#Group=$APP_USER#g" /etc/systemd/system/fatwaqa.service
fi

systemctl daemon-reload
systemctl enable --now fatwaqa >/dev/null
sleep 2

if curl -fsS -m 5 http://127.0.0.1:8080/api/status >/dev/null; then
  echo "App chal rahi hai: http://127.0.0.1:8080"
else
  die "App start nahi hui. Dekhein:  journalctl -u fatwaqa -n 50 --no-pager"
fi

say "7/8 — Caddy (HTTPS)"
if [[ -z "$DOMAIN" ]]; then
  warn "Domain nahi diya — sirf HTTP. PWA install ke liye domain ke sath dobara chalayein:"
  warn "  sudo bash deploy/oracle-setup.sh fatwa.yourdomain.com"
  exit 0
fi

if ! command -v caddy >/dev/null 2>&1; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
    | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
    > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq
  apt-get install -y -qq caddy >/dev/null
fi

cat > /etc/caddy/Caddyfile <<CADDY
$DOMAIN {
	encode zstd gzip

	reverse_proxy 127.0.0.1:8080 {
		transport http {
			read_timeout 10m
			write_timeout 10m
		}
	}

	header {
		X-Content-Type-Options nosniff
		Referrer-Policy strict-origin-when-cross-origin
		X-Frame-Options SAMEORIGIN
	}

	log {
		output file /var/log/caddy/fatwaqa.log {
			roll_size 20mb
			roll_keep 5
		}
	}
}
CADDY

mkdir -p /var/log/caddy
chown -R caddy:caddy /var/log/caddy 2>/dev/null || true

systemctl reload caddy 2>/dev/null || systemctl restart caddy
sleep 3

say "8/8 — HTTPS test"
if curl -fsS -m 20 "https://$DOMAIN/api/status" >/dev/null; then
  echo "Ho gaya: https://$DOMAIN"
else
  warn "HTTPS abhi kaam nahi kar raha. Aksar wajah:"
  warn "  - DNS A record abhi propagate nahi hua (dig +short $DOMAIN)"
  warn "  - Oracle security list mein port 80/443 band hai"
  warn "  - Cloudflare proxy (orange cloud) on hai — pehle grey (DNS only) karein"
  warn "Logs: journalctl -u caddy -n 50 --no-pager"
fi

cat <<EOF

────────────────────────────────────────────
 Ab kya karein
────────────────────────────────────────────
 URL          : https://$DOMAIN
 Health       : https://$DOMAIN/api/status
 Logs         : journalctl -u fatwaqa -f
 Restart      : systemctl restart fatwaqa
 Update       : cd $APP_DIR && git pull && npm install --omit=dev && systemctl restart fatwaqa

 Mobile par Chrome mein kholein → menu → "Add to Home screen".
EOF
