#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Momentum Chasers Pro — One-Command Oracle Cloud Always Free VPS Setup
# Tested on Ubuntu 22.04 / 24.04 (ARM Ampere A1 or AMD Micro)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/agrawalanshul802-hub/momentum-chasers/main/scripts/setup-oracle-vps.sh | sudo bash
# ==============================================================================

REPO_URL="${REPO_URL:-https://github.com/agrawalanshul802-hub/momentum-chasers.git}"
APP_DIR="/var/www/momentum-chasers"
DOMAIN="${1:-_}"

echo "================================================================"
echo " Momentum Chasers Pro — Oracle Cloud VPS Automated Setup"
echo "================================================================"

echo "[1/6] Updating system packages & installing git, curl, nginx..."
apt-get update -y
apt-get install -y curl git nginx ca-certificates gnupg iptables-persistent

echo "[2/6] Installing Node.js 20 LTS & PM2..."
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 18 ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi
npm install -g pm2

echo "[3/6] Cloning / Updating repository in ${APP_DIR}..."
mkdir -p /var/www
if [ -d "${APP_DIR}/.git" ]; then
  cd "${APP_DIR}"
  git pull origin main
else
  git clone "${REPO_URL}" "${APP_DIR}"
  cd "${APP_DIR}"
fi

if [ ! -f "${APP_DIR}/.env" ]; then
  cat <<'EOF' > "${APP_DIR}/.env"
# Paste your environment variables from Render Dashboard -> Environment here:
# OWNER_PIN=your_owner_pin
# SUPABASE_URL=
# SUPABASE_SERVICE_ROLE_KEY=
# CLERK_SECRET_KEY=
# RESEND_API_KEY=
# SMTP_USER=chasersmomentum@gmail.com
# SMTP_PASS=
# CRON_SECRET=
EOF
  echo "  -> Created ${APP_DIR}/.env placeholder (copy your keys from Render!)."
fi

echo "[4/6] Starting Momentum Chasers with PM2 (24/7 auto-restart)..."
pm2 start ecosystem.config.js --update-env || pm2 restart momentum-chasers --update-env
pm2 save
env PATH="$PATH:/usr/bin" pm2 startup systemd -u root --hp /root || true

echo "[5/6] Configuring Nginx reverse proxy (HTTP + WebSocket /live)..."
cat <<EOF > /etc/nginx/sites-available/momentum-chasers
server {
    listen 80;
    listen [::]:80;
    server_name ${DOMAIN};

    client_max_body_size 20M;
    gzip on;
    gzip_types text/plain text/css application/json application/javascript text/xml application/xml image/svg+xml;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 120s;
    }
}
EOF
ln -sf /etc/nginx/sites-available/momentum-chasers /etc/nginx/sites-enabled/momentum-chasers
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl enable nginx
systemctl restart nginx

# Open ports 80 & 443 in Oracle Ubuntu iptables
iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT || true
iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT || true
netfilter-persistent save || true

echo "[6/6] Adding exact IST Linux crontab for EOD & FII/DII updates..."
(crontab -l 2>/dev/null | grep -v 'momentum-chasers' || true; \
  echo "15 10 * * 1-5 cd ${APP_DIR} && /usr/bin/node scripts/daily_market_pipeline.js --mode=eod && /usr/bin/node scripts/refresh-real-emas.js >> /var/log/mc-eod.log 2>&1 # momentum-chasers"; \
  echo "45 12 * * 1-5 cd ${APP_DIR} && /usr/bin/node scripts/daily_market_pipeline.js --mode=eod && /usr/bin/node scripts/refresh-real-emas.js >> /var/log/mc-eod.log 2>&1 # momentum-chasers"; \
  echo "40 13 * * 1-5 cd ${APP_DIR} && /usr/bin/node scripts/daily_market_pipeline.js --mode=fii >> /var/log/mc-fii.log 2>&1 # momentum-chasers") | crontab -

echo ""
echo "================================================================"
echo " Setup Complete!"
echo " 1. Copy your Render env keys into: ${APP_DIR}/.env"
echo "    then run: cd ${APP_DIR} && pm2 restart momentum-chasers --update-env"
echo " 2. Open Oracle Cloud VCN Security List -> Allow TCP Ingress 80 & 443"
echo " 3. Visit: http://YOUR_SERVER_PUBLIC_IP"
echo " 4. (Optional Free SSL) Point your domain in Cloudflare -> SSL Full"
echo "    or run: sudo apt install -y certbot python3-certbot-nginx && sudo certbot --nginx -d yourdomain.in"
echo "================================================================"
