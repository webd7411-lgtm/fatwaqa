# Oracle Cloud Always Free — poori step-by-step guide (Roman Urdu)

Yeh guide hai taake **fatwaqa.com** par apnay hi server par live karein — **Oracle Cloud Always Free** mein se (2 CPU, 12 GB RAM, **200 GB disk**, hamesha free, kabhi sota nahi).

> **Note:** aap ka paas pehle se **cPanel** tha, jisme Node.js support nahi tha. Isliye is guide ko follow karte waqt Node.js nahi install karna hai — Oracle mein sab kuch free milta hai.

---

## Tareeqa 0 — Sab se pehle samajh lo (3 baatein)

1. **Oracle Cloud ka "Always Free" tier** — koi bhi account (free ya paid) ko ye free me milta hai; sirf waqt aur storage ke hisaab se.
2. **Card lagayein** — oracle.com par signup ke dauran credit/debit card lagani hoti hai (verification ke liye; Always Free resources tak **charge nahi** hoti).
3. **Public IP** aap ki instance par aata hai; uska **Security List** mein ports 80/443 khulne chahiye (wese).

---

## Tareeqa 1 — Account banana

1. Browser mein: <https://www.oracle.com/cloud/free/>
2. **"Start for free"** dabayein.
3. Details bharein: First name, Last name, Email, Country, State, City, Zip.
4. Terms accept karein → **Create Cloud Account**.
5. Sign in bharein (password set karein).
6. **Add payment method**: Dashboard → Account → Payment methods → Add payment method (credit/debit card). `$1 pending charge` hoti hai, wapas aa jati hai.
7. Account status mein **"Account Status: Active"** dikhe should.

---

## Tareeqa 2 — VM instance banana (2-3 minute)

1. Sign in → **Compute → Instances → Create instance**.
2. Details:
   - **Instance name**: `fatwaqa`
   - **Model**: **VM.Standard.A1.Flex** (Ampere A1, Arm-based) — **OCPU: 2**, **Memory: 12 GB**
   - **Boot volume**: **100 GB**
   - **Image**: **Ubuntu 24.04** (Arm64 / aarch64 version — jaise `Canonical Ubuntu 24.04`)
   - **SSH key**: **Generate new key pair** → save private key (isay /sdcard or app ki path mein save karein) aur public key.
   - **IP address**: **Public** choose karein (sahi jagah).
   - Hostname: auto (e.g., `fatwaqa-xxxxx`).
3. Click **Create** → 2-5 minute mein state **RUNNING** ho jayega.

---

## Tareeqa 3 — Public IP nikalna aur Security List mein ports kholna

1. Instance ko select karein → **Networking → Subnet** dekhein.
2. **Security Lists** click karein → default list `FDc0bd...` (ya jo bhi hai) → **Add ingress rules**:

| Protocol | Port range | Source CIDR | Purpose |
|---|---|---|---|
| TCP | 22 | aap ki current IP | SSH |
| TCP | 80 | 0.0.0.0/0 | HTTP |
| TCP | 443 | 0.0.0.0/0 | HTTPS |

3. Save. (Port 80/443 ko whitelist nahi karne, app internally bind karega 127.0.0.1:8080 aur Caddy us par reverse proxy karega — security list mein sirf 22 aur aap ki IP chahiye; Caddy ko pahunchne dijiye? Actually Caddy bhi aap se pahunchta hai — agar security list mein 443 allow nahi hai to Caddy bhi block. Is liye 80/443 0.0.0.0/0 allow karein — simple.)

Simplest: 22, 80, 443 sab 0.0.0.0/0. Fine for low-traffic.

---

## Tareeqa 4 — SSH key setup

Phone se (Termux mein):

```bash
pkg install openssh rsync
mkdir -p ~/.ssh
ssh-keygen -t ed25519 -f ~/.ssh/oracle_fatwaqa -N ""
```

Public key copy karein aur usay server par daalein:

```bash
# Server par:
ssh ubuntu@<SERVER_IP>
mkdir -p ~/.ssh && chmod 700 ~/.ssh
echo "<PUBLIC_KEY>" >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys
```

Test:

```bash
ssh -i ~/.ssh/oracle_fatwaqa ubuntu@<SERVER_IP> "uname -a"
```

---

## Tareeqa 5 — Project copy karein (Termux → Oracle)

```bash
# phone se:
rsync -av --exclude node_modules --exclude output --exclude server.log ~/projects/fatwaqa/ ubuntu@<SERVER_IP>:/opt/
```

Ya scp:

```bash
scp -r ~/projects/fatwaqa ubuntu@<SERVER_IP>:/opt/
```

Verify:

```bash
ssh ubuntu@<SERVER_IP> "ls -la /opt/fatwaqa && head -c 150 /opt/fatwaqa/data/catalog.json"
```

Expected: `data/catalog.json` ke saath `...total...13512`.

---

## Tareeqa 6 — Deploy script chalayein (ek hi command)

```bash
ssh ubuntu@<SERVER_IP> "cd /opt/fatwaqa && sudo bash deploy/oracle-setup.sh fatwa.yourdomain.com"
```

Yeh script:
- apt install: curl ca-certificates gnupg qpdf ufw rsync
- Node.js 22 install
- firewall
- app user `fatwa` + dirs
- npm install
- systemd service enable+start
- Caddy install + start
- health check

Agar Caddy deb install issue (cloudsmith), fallback: install Caddy from binary:
```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor ...
```
Already in script.

---

## Tareeqa 7 — Domain (A record) aur DNS

1. Domain provider par (GoDaddy, Namecheap, etc.) apna domain liye ($2-8/year).
2. DNS → Add record:
   - Type: **A**
   - Name: **@** (ya `fatwa`)
   - Value: **YOUR_SERVER_PUBLIC_IP**
   - TTL: Automatic
3. 5-10 minute wait. Verify:
   ```bash
   dig +short fatwa.yourdomain.com
   ```
   → IP aaana chahiye.

---

## Tareeqa 8 — HTTPS verify aur app test

```bash
curl -I https://fatwa.yourdomain.com/api/status
```

Doosri:
```bash
curl -I http://fatwa.yourdomain.com/api/status   # first time Caddy LE
```

Browser mein: `https://fatwa.yourdomain.com` → app khulna chahiye, footer dikhe, categories dikhe.

Systemd logs:
```bash
sudo journalctl -u fatwaqa -f
sudo systemctl status fatwaqa
sudo systemctl status caddy
```

---

## Tareeqa 9 — Backup aur maintenance

```bash
# backup
sudo tar czf /home/ubuntu/fatwaqa-backup-$(date +%F).tar.gz -C /opt/fatwaqa data/catalog.json data/details.json public lib cli.js server.js app.js package.json render.yaml

# update
# (new code copy karein /opt/fatwaqa mein, phir)
sudo systemctl restart fatwaqa
```

---

## Tareeqa 10 — Monitoring

- UptimeRobot free: `https://fatwa.yourdomain.com/api/status`
- Email alert.

---

## Qatil (TROUBLESHOOTING)

| Masla | Jawab |
|---|---|
| App start nahi ho raha | `sudo journalctl -u fatwaqa -n 100` |
| Caddy certificate nahi | `sudo systemctl status caddy`; `sudo journalctl -u caddy -n 50` |
| 502 Bad Gateway | App band hai → restart |
| HTTPS browser me HTTP | AutoSSL / Caddy LE wait |
| rsync permission denied | SSH key set kar lein (Tareeqa 4) |
| npm install fail | apt install build-essential? (probably not needed for pdf-lib) |
| OOM | 12 GB RAM hai; job concurrency kam |
| Disk full | `df -h` |

---

## Cost summary

- **Oracle Always Free**: 2 OCPU, 12 GB RAM, 200 GB block storage, 10 TB outbound/month → **₹0 / $0**.
- Domain: ~$3–8/year.
- Total: ~$4/year. (Zero if using free subdomain like `fatwa.nip.io` or duckdns.)

---

## Ab aap ke paas kya karna hai (next actions)

1. Oracle par free account banana (card se).
2. Instance banayein.
3. Wese steps 1–5 karein.
4. Step 6 chalayein.
5. Domain + DNS.
6. Step 8 verify.

Bata dein — main aap ko har step mein **exact commands** deta rahunga.
