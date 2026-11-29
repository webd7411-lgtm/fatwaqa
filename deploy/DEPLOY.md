# Live kaise karein — mukammal deployment guide

Yeh guide batati hai ke is app ko internet par kaise live karein taake doosre log bhi istemal kar sakein.

**Aap ka maqsad:** koi bhi apne mobile mein kuch install kiye baghair, sirf Chrome khol kar link par jaye aur fatawa download kar le. Us ke liye sirf ek **public HTTPS link** chahiye — bas.

> **Naya (aur aasan) raasta:** agar aap ke paas cPanel hai aur Node.js nahi hai, to **pure PHP version** istemal karein: `deploy/fatwaqa-php-cpanel.tar.gz` + `deploy/CPANEL_PHP.md`. Isme Node, Composer, qpdf, SSH — kuch bhi nahi chahiye. Neeche wali VPS/Oracle guide un logon ke liye hai jo apna server chalana chahte hain.

---

# 0. Pehle yeh samajh lein: Netlify / InfinityFree kyun nahi chalenge

Yeh app **sirf HTML/CSS nahi** hai. Iske andar ek **Node.js server** chalta hai aur **`qpdf`** naam ka program PDFs ko merge karta hai. Netlify, Vercel, InfinityFree, GitHub Pages, Cloudflare Pages — yeh sab **static hosting** hain:

| Zaroorat | Netlify / InfinityFree | Nateeja |
|---|---|---|
| Node.js server | ❌ (sirf static files / PHP) | app start hi nahi hogi |
| `qpdf` binary | ❌ install nahi kar sakte | PDF merge nahi hoga |
| PDF download karna + likhna (disk) | ❌ permanent disk nahi | kaam nahi karega |
| Bari PDF bhejna | ❌ Netlify function ka jawab max **6 MB** | 16 MB PDF fail |
| Lambi job (1–5 minute) | ❌ max **60 second** | bari selection fail |

Yani woh platforms **is app ko host nahi kar sakte** — chahe kitni koshish karein. Is liye **Docker / VPS** wala host chahiye. Neeche woh free options hain jo **waqai** kaam karte hain.

---

# 0.1 Free options — sach

| Host | Free? | RAM / CPU | Disk | 24/7? | Mushkil |
|---|---|---|---|---|---|
| **Render.com** (Docker) | Haan, card nahi chahiye | 0.1 CPU / 512 MB | temporary | 15 min idle ke baad **so jata hai** | ⭐ Bohat aasan (sirf clicks) |
| **Koyeb** | Haan | 0.1 vCPU / 512 MB | 2 GB temporary | 1 ghante baad so jata hai | Aasan |
| **Oracle Cloud Always Free** | Haan, hamesha ke liye | **2 CPU / 12 GB** | **200 GB** | **Haan, kabhi nahi sota** | Darmiyan (card + 3 commands) |
| **Apna cPanel** (agar Node.js support ho) | Hosting ka hissa | 512 MB–1 GB | hosting ka | Haan | Aasan — [`CPANEL.md`](CPANEL.md) |
| **Google Cloud Run** | Free tier | 1 CPU / 512 MB | temporary | scale-to-zero | Card chahiye |
| VPS (Hetzner/DigitalOcean) | Nahi (~$4–6/mo) | 2 CPU / 2–4 GB | 40 GB | Haan | Darmiyan |

**Meri sifarish:**

- **Abhi test karna hai / dostoon ko dikhana hai** → **Render** (Option 0.2). 10 minute, koi command nahi, koi card nahi.
- **Waqai public aur tez chahiye** → **Oracle Always Free** (Option 0.3). Free, 24/7, 200 GB — is app ke liye perfect.

> **Note:** Render free par pehli visit ~1 minute leti hai (service neend se uthti hai). Us ke baad tez. Oracle mein yeh masla nahi.

---

## 0.2 Option 0 — Render.com (sab se aasan, sirf clicks, free)

Is mein aap ko **koi command nahi chalani**. Sirf files GitHub par upload karni hain, phir Render "Blueprint" se khud deploy kar dega.

### Step 1 — GitHub account

[github.com](https://github.com) par account banayein (free).

### Step 2 — naya repository

- Top-right **+** → **New repository**
- Name: `fatwaqa`
- **Public** rakhein
- **Create repository**

### Step 3 — files upload karein

Repository page par **"uploading an existing file"** link par click karein.

Phone par yeh aasan tareeqa hai:

1. File manager se `fatwaqa` folder kholein.
2. **`node_modules`** aur **`output`** folder **chhor dein** (bohot bhaari hain, zaroorat nahi).
3. Baqi sab (folders samet) GitHub ke upload box mein drag karein:
   - `lib/`
   - `public/`
   - `deploy/`
   - `data/catalog.json` ← **yeh zaroori hai**
   - `cli.js`, `server.js`, `package.json`, `render.yaml`, `.dockerignore`
4. Neeche **Commit changes** dabayein.

> GitHub web uploader folder ke andar ki files bhi le leta hai. Agar phone par drag karna mushkil ho to PC se karein.

### Step 4 — Render par deploy

1. [render.com](https://render.com) par **Sign up with GitHub**.
2. Dashboard → **New** → **Blueprint**.
3. Apna `fatwaqa` repo select karein → **Connect**.
4. Render `render.yaml` khud parh lega. **Apply** dabayein.
5. 5–10 minute mein build khatam. Aap ko link milega:

```
https://fatwaqa-xxxx.onrender.com
```

**Bas!** Yeh link kisi ko bhi bhej dein — woh Chrome mein khol kar fatawa download kar sakta hai. Koi install nahi, koi command nahi. ✅

### Step 5 — mobile par app ki tarah

Chrome mein link kholein → menu (⋮) → **Add to Home screen**. Ab poori screen mein khulega.

### Render free ki sachchai

| Cheez | Limit | Asar |
|---|---|---|
| RAM / CPU | 512 MB / 0.1 CPU | Chhoti selection (10–50 fatwe) theek. 500+ par slow. |
| Idle | 15 min baad so jata hai | Pehli visit ~1 minute. Loading page dikhta hai. |
| Disk | temporary | Har restart par `output/` khali — theek hai, kyunki download ke baad delete hoti hai. |
| Bandwidth | ~100 GB/month | Hazaaron PDFs ke liye kaafi. |
| Instance hours | 750/month | 24/7 chalane se ~730 lagte hain — is liye **so ne dein**, zabardasti jagaye na rakhein. |

> Catalog image ke andar hai, is liye restart par bhi fatawa list maujood rehti hai. Naya catalog chahiye to GitHub par `data/catalog.json` update karein → Render khud rebuild karega.

---

## 0.3 Option D — Oracle Cloud Always Free (free hamesha, 24/7, recommended)

Yeh **asli server** hai: 2 CPU, 12 GB RAM, 200 GB disk, hamesha free. Is par poora 16 GB archive bhi ban sakta hai. Shart: signup par **debit/credit card** (verification ke liye, charge nahi hota).

### D1. Account banayein

1. [oracle.com/cloud/free](https://www.oracle.com/cloud/free/) → **Start for free**
2. Country: Pakistan, email, card verify (usually $1 temporary hold, wapas aa jata hai)
3. Home region: apne qareeb (jaise **Singapore** ya **Mumbai**) — baad mein badal nahi sakte

### D2. Server banayein

Console → **Compute → Instances → Create instance**

| Field | Value |
|---|---|
| Name | `fatwaqa` |
| Image | **Ubuntu 24.04** (Canonical) |
| Shape | **Ampere → VM.Standard.A1.Flex** |
| OCPU | **2** |
| Memory | **12 GB** |
| Boot volume | **100 GB** (200 GB tak free hai) |
| SSH keys | **Generate a key pair** → private key download karein |

**Create** dabayein. 2–3 minute mein **Public IP address** milega — likh lein.

> "Out of host capacity" aaye to doosra Availability Domain try karein, ya thori der baad.

### D3. Ports kholein (zaroori!)

Oracle mein firewall do jagah hota hai. Console → apni instance → **Primary VNIC** → **Subnet** → **Security Lists** → default list → **Add Ingress Rules**:

| Source | Protocol | Destination Port |
|---|---|---|
| `0.0.0.0/0` | TCP | `80` |
| `0.0.0.0/0` | TCP | `443` |

(Sirf 22 khula hai to SSH chalega magar website nahi khulegi.)

### D4. Project upload karein

Phone (Termux) se:

```bash
# node_modules aur output chhor dein
rsync -av --exclude node_modules --exclude output \
  ~/projects/fatwaqa/ ubuntu@YOUR_SERVER_IP:/tmp/fatwaqa-upload/
```

Phir SSH:

```bash
ssh ubuntu@YOUR_SERVER_IP
sudo mkdir -p /opt/fatwaqa
sudo rsync -a /tmp/fatwaqa-upload/ /opt/fatwaqa/
```

> `data/catalog.json` (3 MB) zaroor sath hona chahiye. Server par `node cli.js catalog` chalane ki koshish na karein — Cloudflare VPS IP block kar deta hai.

### D5. Ek command mein install

```bash
cd /opt/fatwaqa
sudo bash deploy/oracle-setup.sh fatwa.yourdomain.com
```

> Script khud: Node.js 22 + qpdf install karta hai, `fatwa` user banata hai, systemd service (`fatwaqa.service`) start karti hai, Caddy se HTTPS laga deti hai, aur akhir mein health check karti hai.

---

### D5a. File transfer ke liye (phone se — Termux mein)

Aap ke phone par is waqt **is tarah install** honi chahiye:

```bash
pkg update && pkg upgrade
pkg install openssh rsync
```

Phir SSH key generate karke server par daalein (key save kar lena):

```bash
# phone se:
mkdir -p ~/.ssh
ssh-keygen -t ed25519 -f ~/.ssh/oracle_fatwaqa -N ""
cat ~/.ssh/oracle_fatwaqa.pub
# woh public key copy karein
```

Server par:

```bash
ssh ubuntu@YOUR_SERVER_IP
mkdir -p ~/.ssh && echo "PUBLIC_KEY_HERE" >> ~/.ssh/authorized_keys && chmod 700 ~/.ssh && chmod 600 ~/.ssh/authorized_keys
```

Phir project copy karein:

```bash
# phone se (Termux mein), /opt/fatwaqa mein
rsync -av --exclude node_modules --exclude output ~/projects/fatwaqa/ ubuntu@YOUR_SERVER_IP:/opt/

# ya scp se:
scp -r ~/projects/fatwaqa ubuntu@YOUR_SERVER_IP:/opt/
```

Check:

```bash
ls /opt/fatwaqa && cat /opt/fatwaqa/data/catalog.json | head -c 200
```

---

### D5b. App build without npm (agar nahi ho paaye)

Agar `npm install` fail ho (rare), to `data/catalog.json` bhejein aur `node cli.js serve` karne se pehle sirf catalog verify karein:

```bash
ls -la /opt/fatwaqa/data/
```

---

### D5c. Agar Caddy install fail ho

```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update
sudo apt-get install -y caddy
sudo systemctl restart caddy
```

---

### D6. Domain jorein

Yeh script khud:

- Node.js 22 + `qpdf` install karti hai
- firewall (22/80/443) lagati hai
- `fatwa` user + systemd service banati hai (24/7, auto-restart)
- Caddy install kar ke **HTTPS** laga deti hai
- aakhir mein `https://domain/api/status` test karti hai

### D6. Domain

Domain provider par **A record**:

```
Type: A    Name: fatwa    Value: YOUR_SERVER_IP
```

`dig +short fatwa.yourdomain.com` se check karein (5–15 min).

Phir script dobara chalayein (domain ke sath) — HTTPS lag jayega.

> **Domain nahi hai?** Free subdomain: [duckdns.org](https://www.duckdns.org) se `yourname.duckdns.org` le kar A record ki jagah CNAME/A set karein, ya `nip.io` istemal karein (`fatwa.1.2.3.4.nip.io`) — Caddy khud certificate le lega.

### D7. Update / logs / backup

```bash
journalctl -u fatwaqa -f                 # live logs
systemctl restart fatwaqa                # restart
cd /opt/fatwaqa && git pull && npm install --omit=dev && systemctl restart fatwaqa
```

---

## 0.4 Koyeb (Render jaisa)

[Koyeb](https://www.koyeb.com) par bhi free Docker service milti hai (512 MB, 1 ghante baad sleep). GitHub repo connect karein → Dockerfile path `deploy/Dockerfile` → port `8080`. Render ke barabar hai, sirf lamba sleep.

---

## 0.5 Kaunsa tareeqa chunein?

| Tareeqa | Kharcha | Mushkil | Kab theek hai |
|---|---|---|---|
| **0.2 Render** | Free | Bohat aasan | Abhi shuru karna, chand log |
| **0.3 Oracle Always Free** | Free | Darmiyan | **Public, 24/7 — recommended** |
| **cPanel** (apni hosting) | Hosting ka hissa | Aasan | Agar "Setup Node.js App" mojood ho — [`CPANEL.md`](CPANEL.md) |
| **A. Cloudflare Tunnel** (phone/PC se) | Free | Aasan | Apne phone se test |
| **B. VPS + Domain + Caddy** | ~$4–6/month | Darmiyan | Paid, behtareen speed |
| **C. Docker** (VPS par) | VPS jitna | Darmiyan | Docker pasand ho |

---

## 0.6 Pehle 3 zaroori baatein

1. **Abhi app sirf `127.0.0.1` par chal rahi hai** — yani sirf usi phone/PC par. Doosron ke liye ise internet par host karna hoga.
2. **HTTPS zaroori hai** — PWA (home screen app) aur service worker sirf `https://` par kaam karte hain.
3. **Jagah (disk)** — poora archive ~16 GB hai. Render free (temporary disk) par poora archive nahi banega; Oracle/ VPS par 25–40 GB rakhein.

---

# Option A — Cloudflare Tunnel (free, sab se aasan)

Is mein aap ka phone ya PC hi server rehta hai, aur Cloudflare us tak safe tunnel banata hai. **Port forwarding ki zaroorat nahi.**

## A1. Quick test (5 minute)

Termux/PC par:

```bash
# Termux
pkg install cloudflared

# ya PC (Ubuntu)
# https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/
```

Phir app chala kar tunnel kholen:

```bash
# Terminal 1 — app
cd ~/projects/fatwaqa
node cli.js serve

# Terminal 2 — tunnel
cloudflared tunnel --url http://127.0.0.1:8080
```

Terminal 2 ek `https://random-words.trycloudflare.com` jaisa link dega. Woh link kisi ko bhi bhej dein — woh app khol lega.

> Yeh link har restart par badal jata hai. Permanent link ke liye A2 follow karein.

## A2. Permanent link (apna domain)

1. Domain Cloudflare par add karein (nameservers Cloudflare ke).
2. Login karein:

```bash
cloudflared tunnel login
```

3. Tunnel banayein:

```bash
cloudflared tunnel create fatwaqa
```

4. DNS route jorein:

```bash
cloudflared tunnel route dns fatwaqa fatwa.yourdomain.com
```

5. `~/.cloudflared/config.yml` banayein:

```yaml
tunnel: fatwaqa
credentials-file: /root/.cloudflared/<TUNNEL-ID>.json

ingress:
  - hostname: fatwa.yourdomain.com
    service: http://127.0.0.1:8080
  - service: http_status:404
```

6. Chalayein:

```bash
cloudflared tunnel run fatwaqa
```

7. PC par permanent service:

```bash
sudo cloudflared service install
```

**Phone par:** Termux ko band hone se bachayein:

```bash
termux-wake-lock
```

Aur Android settings mein Termux ki **battery optimization off** karein.

## A3. Phone par rehne ke nuksan

- Phone charge par rehna chahiye.
- Android kabhi kabhi Termux ko band kar deta hai.
- Internet slow ho to PDF banne mein waqt lagega.
- 16 GB archive phone par nahi ban sakta.

Is liye public use ke liye **Option B** behtar hai.

---

# Option B — VPS + Domain + Caddy (recommended)

## B1. VPS lein

Koi bhi Ubuntu 24.04 VPS:

- **Hetzner** CX22 (~€3.79/month) — sasta aur acha
- **DigitalOcean** droplet ($6/month)
- **Oracle Cloud Always Free** (ARM, 4 CPU / 24 GB RAM) — free, magar signup mushkil
- **Contabo** (~$5/month, zyada disk)

**Specs:** 2 vCPU, 2–4 GB RAM, **40 GB disk** (16 GB archive + output ke liye).

## B2. Server tayyar karein

VPS ka IP milne ke baad SSH:

```bash
ssh root@YOUR_SERVER_IP
```

Phir:

```bash
apt update && apt upgrade -y
apt install -y curl git qpdf ufw

# Node.js 22 LTS
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt install -y nodejs

# firewall
ufw allow OpenSSH
ufw allow 80
ufw allow 443
ufw --force enable

node -v    # v22.x
qpdf --version
```

## B3. App upload karein

**Tareeqa 1 — GitHub se (behtar):**

```bash
adduser --disabled-password --gecos "" fatwa
mkdir -p /opt/fatwaqa
chown fatwa:fatwa /opt/fatwaqa

su - fatwa
git clone https://github.com/YOUR-USER/fatwaqa.git /opt/fatwaqa
cd /opt/fatwaqa
npm install --omit=dev
```

**Tareeqa 2 — phone se copy:**

```bash
# phone se (Termux)
rsync -av --exclude node_modules --exclude output \
  ~/projects/fatwaqa/ root@YOUR_SERVER_IP:/opt/fatwaqa/
```

## B4. Catalog copy karein (zaroori tip)

Server se `node cli.js catalog` chalana Cloudflare ki wajah se block ho sakta hai. Behtar hai phone wali tayyar catalog copy karein:

```bash
# phone se
scp ~/projects/fatwaqa/data/catalog.json root@YOUR_SERVER_IP:/opt/fatwaqa/data/

# server par
chown -R fatwa:fatwa /opt/fatwaqa/data
```

Agar catalog dobara banana ho:

```bash
cd /opt/fatwaqa
node cli.js catalog
```

## B5. Pehle test karein

```bash
su - fatwa
cd /opt/fatwaqa
HOST=127.0.0.1 PORT=8080 node cli.js serve
```

Doosri terminal se:

```bash
curl -I http://127.0.0.1:8080
```

`HTTP/1.1 200 OK` aaye to theek hai. `Ctrl+C` se band karein.

## B6. Systemd service (24/7 chalne ke liye)

File: `/etc/systemd/system/fatwaqa.service`

```ini
[Unit]
Description=FatwaQA Archiver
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
ExecStart=/usr/bin/node cli.js serve
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/opt/fatwaqa/data /opt/fatwaqa/output

[Install]
WantedBy=multi-user.target
```

Chalayein:

```bash
systemctl daemon-reload
systemctl enable --now fatwaqa
systemctl status fatwaqa
journalctl -u fatwaqa -f      # live logs
```

## B7. Domain jorein

Apne domain provider par **A record** banayein:

```
Type: A
Name: fatwa        (ya @ poora domain)
Value: YOUR_SERVER_IP
TTL: Auto
```

5–10 minute intezar karein, phir check:

```bash
dig +short fatwa.yourdomain.com
```

## B8. Caddy (automatic HTTPS)

Caddy khud Let's Encrypt se certificate le leta hai.

```bash
apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list
apt update
apt install -y caddy
```

`/etc/caddy/Caddyfile`:

```
fatwa.yourdomain.com {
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
    }
}
```

```bash
systemctl reload caddy
```

Ab `https://fatwa.yourdomain.com` khulna chahiye.

> Agar Cloudflare proxy (orange cloud) on hai to Caddy ko `tls internal` ya DNS challenge chahiye hoga. Sab se aasan: pehle **grey cloud (DNS only)** rakhein.

## B9. Test

```bash
curl -I https://fatwa.yourdomain.com
```

Browser mein kholein, mobile par **Add to Home screen** karein.

---

# Option C — Docker

Agar Docker pasand hai:

```bash
apt install -y docker.io docker-compose-plugin
cd /opt/fatwaqa
docker compose -f deploy/docker-compose.yml up -d --build
```

Phir Caddy/Nginx ko `127.0.0.1:8080` par point karein (B8 jaisa).

---

# Security — public karne se pehle zaroor

App mein abhi login nahi hai. Yani jo bhi link kholega, woh PDF bana sakta hai aur server ka disk bhar sakta hai.

## 1. Basic auth (sab se aasan)

Caddyfile mein:

```
fatwa.yourdomain.com {
    basic_auth {
        admin $2a$14$REPLACE_WITH_HASH
    }
    reverse_proxy 127.0.0.1:8080
}
```

Hash banayein:

```bash
caddy hash-password --plaintext 'YOUR-STRONG-PASSWORD'
```

## 2. Cloudflare Access (behtar, free 50 users tak)

Cloudflare dashboard → **Zero Trust → Access → Applications → Add**:

- Application: `fatwa.yourdomain.com`
- Policy: emails allow karein (aap + dost)

Ab sirf allowed emails OTP ke baad andar aa sakte hain.

## 3. Rate limit / max selection

Filhal koi limit nahi hai. Public launch se pehle yeh add karna behtar hai:

- ek waqt mein per user 1–2 job
- ek job mein max 500–1000 fatwe
- purani output files 24 ghante baad delete
- global concurrency 1–2 (taake fatwaqa.com par bojh na pare)

> Yeh cheezein main add kar sakta hoon — kahein to.

## 4. Port 8080 direct expose na karein

Firewall mein sirf 22, 80, 443 khule rakhein. App `127.0.0.1` par hi sune.

---

## Output files

- Download **mukammal** hote hi file server (app data) se khud delete ho jati hai — phone par aap ki copy bachti hai.
- Adhoori download par file delete nahi hoti.
- Jo file kabhi download nahi hui woh `OUTPUT_TTL_HOURS` (default **24**) ghante baad khud delete ho jati hai:

```bash
OUTPUT_TTL_HOURS=48 node cli.js serve
```

- Isi wajah se `output/` folder khud saaf rehta hai aur disk bharti nahi.

---

# Disk aur performance

- Poora archive ~16 GB.
- Har job ke temp files `data/tmp/` mein bante hain aur job ke baad delete ho jate hain.
- Output files `output/` mein rehti hain — inhe waqt waqt par saaf karein:

```bash
find /opt/fatwaqa/output -type f -mtime +2 -delete
```

- `details.json` detail pages cache karta hai (tez).
- Asal PDF/JPG files har baar site se dobara download hoti hain. Agar bohat log use karenge to **download cache** add karna chahiye (ek dafa download, baar baar istemal). Yeh bhi main add kar sakta hoon.

---

# Legal / ethical — zaroor parhein

- Fatwon ka material **دارالافتاء اہلسنت (دعوتِ اسلامی)** ka hai.
- Public website par dobara publish karna = redistribution. Launch se pehle unse **ijazat** lein.
- Ads/monetization **na** karein (ijazat ke baghair).
- Site par bojh na dalein: concurrency kam rakhein, cache istemal karein.
- Footer mein saaf likhein: "Material ka haq دارالافتاء اہلسنت کے پاس ہے۔ یہ صرف مطالعے کے لیے ہے۔"
- `robots.txt` aur site ki terms ka ehtiram karein.

---

# Maintenance

## Catalog update

```bash
cd /opt/fatwaqa
node cli.js catalog
systemctl restart fatwaqa
```

> Cloudflare kabhi `?page=` block karta hai; code mein encoded page trick (`?%70age=`) hai. Agar site badal jaye to catalog build fail ho sakta hai — us waqt phone se naya `catalog.json` copy kar dein.

## Logs

```bash
journalctl -u fatwaqa -n 100
journalctl -u fatwaqa -f
```

## Backup

```bash
tar czf /root/fatwaqa-backup-$(date +%F).tar.gz \
  -C /opt/fatwaqa data/catalog.json data/details.json public lib cli.js server.js package.json
```

## Monitoring

- [UptimeRobot](https://uptimerobot.com) (free) — `https://fatwa.yourdomain.com/api/status` monitor karein.
- Email/SMS alert on down.

## Update

```bash
cd /opt/fatwaqa
git pull
npm install --omit=dev
systemctl restart fatwaqa
```

---

# Troubleshooting

| Masla | Wajah / hal |
|---|---|
| `EADDRINUSE` | Port 8080 pehle se busy. `systemctl stop fatwaqa` ya purana process band karein. |
| `502 Bad Gateway` | App band hai. `systemctl status fatwaqa` aur `journalctl -u fatwaqa`. |
| HTTPS nahi khul raha | DNS A record check karein; Caddy logs: `journalctl -u caddy`. |
| Catalog build par 403 | Cloudflare block. Phone se `catalog.json` copy karein. |
| Disk full | `df -h`; `output/` aur `data/tmp/` saaf karein. |
| PWA install option nahi | HTTPS zaroori hai; page ek dafa reload karein. |
| PDF banne mein waqt | Bari selection; concurrency kam; sabr karein. |

---

# Launch checklist

- [ ] VPS + domain tayyar
- [ ] Node.js + qpdf install
- [ ] `catalog.json` server par
- [ ] `systemctl enable --now fatwaqa`
- [ ] Caddy HTTPS chal raha
- [ ] `https://domain/api/status` → 200
- [ ] Mobile par page theek khul raha
- [ ] Add to Home screen kaam kar raha
- [ ] Basic auth / Cloudflare Access laga
- [ ] Disclaimer footer mein
- [ ] Uptime monitor laga
- [ ] Backup script
