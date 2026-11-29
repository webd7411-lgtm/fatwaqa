# cPanel par live karna (apni hosting par)

Agar aap ke paas cPanel hai jahan Laravel chalta hai, to yeh app bhi wahin chal sakti hai — **magar ek shart hai**: cPanel mein **"Setup Node.js App"** (Node.js Selector) mojood ho.

> Laravel PHP par chalta hai. Hamari app **Node.js** par chalti hai. Agar hosting Node.js support nahi karti to yeh tareeqa kaam nahi karega — us surat mein Oracle/VPS istemal karein (`DEPLOY.md` section 0.3).

---

## Step 0 — pehle check karein

cPanel → **Software** section mein dekhein:

- ✅ **Setup Node.js App** — mojood hai to aage barhein
- ❌ nahi hai to hosting support se kahein: *"Please enable Node.js Selector / Passenger for my account"*

Aur **Terminal** (Advanced section) bhi dekhein — kaam aasan ho jayega. Na ho to koi baat nahi, File Manager se bhi ho jayega.

---

## Step 1 — files cPanel par le jayein

### Tareeqa A — GitHub se (behtar)

Agar aap ne pehle GitHub par files bhej di hain:

cPanel → **Terminal**:

```bash
cd ~
git clone https://github.com/AAPKA-USERNAME/fatwaqa.git fatwaqa
```

### Tareeqa B — ZIP upload

1. cPanel → **File Manager** → `public_html` ke bahar, ghar (home) folder mein jayein
2. **Upload** → `fatwaqa.zip`
3. ZIP par right-click → **Extract** → folder ka naam `fatwaqa` rakhein

> ZIP banane ka tareeqa: project folder ko compress karein, magar **`node_modules` aur `output` chhor dein**. `data/catalog.json` (3 MB) zaroor sath ho — isi mein 13,512 fatwe ki list hai.

### Zaroori: catalog

Check karein ke yeh file mojood hai:

```
~/fatwaqa/data/catalog.json
```

Nahi hai to app khulegi magar fatawa list khali hogi.

---

## Step 2 — Node.js app banayein

cPanel → **Setup Node.js App** → **Create Application**

| Field | Value |
|---|---|
| Node.js version | **20** ya **22** (jo mojood ho) |
| Application mode | Production |
| Application root | `fatwaqa` |
| Application URL | **subdomain** — jaise `fatwa.yourdomain.com` |
| Application startup file | **`app.js`** |

**Create** dabayein.

> **Subdomain kyun?** Agar aap `yourdomain.com/fatwaqa` chunein to app ke andar `/app.js`, `/style.css` jaise absolute raste toot jayenge. Subdomain (`fatwa.yourdomain.com`) par sab theek chalta hai. Subdomain banane ke liye cPanel → **Domains → Create A New Domain** → subdomain `fatwa`, document root khali chhor dein.

---

## Step 3 — dependencies install karein

Usi page par neeche **"Run NPM Install"** button hai — dabayein.

Yeh `pdf-lib` install karega (~2 MB). 1–2 minute lagte hain.

Agar button na ho, Terminal se:

```bash
cd ~/fatwaqa
npm install --omit=dev
```

---

## Step 4 — environment variables

Usi "Setup Node.js App" page par **Environment variables** section:

| Name | Value |
|---|---|
| `NODE_ENV` | `production` |
| `OUTPUT_TTL_HOURS` | `24` |

> **`PORT` na dein** — cPanel/Passenger khud deta hai (unix socket). App usay samajh leti hai.

Agar hosting ki RAM kam ho (512 MB) to yeh bhi add karein:

| Name | Value |
|---|---|
| `NODE_OPTIONS` | `--max-old-space-size=400` |

**Save** → **Restart** dabayein.

---

## Step 5 — test

Browser mein kholein:

```
https://fatwa.yourdomain.com/api/status
```

Aana chahiye:

```json
{"ok":true,"catalog":{"total":13512,"categories":43,...}}
```

Phir `https://fatwa.yourdomain.com` — app khul jayegi. Mobile par **Add to Home screen** bhi kaam karega (HTTPS cPanel AutoSSL se aa jata hai).

---

## qpdf ka masla — hal ho gaya

Pehle merge ke liye `qpdf` program chahiye tha. **Shared hosting par qpdf nahi hota** aur install ki permission bhi nahi hoti.

Ab app khud check karti hai:

- `qpdf` mile → wohi istemal (tez)
- na mile → **pdf-lib** se merge (pure JavaScript)

Nateeja bilkul wahi: har page **A4 (595×842 pt)**, ek hi PDF. Farq sirf yeh ke pdf-lib wala tareeqa thora slow hai aur zyada RAM leta hai — is liye **ek waqt mein 6 PDFs** load karta hai (batching), taake 512 MB par bhi chal jaye.

Test (phone par, qpdf ke baghair): 13 fatwe → 48 pages, sab A4, 15.9 MB, ~18 second.

---

## cPanel ki limits — dhyan rakhein

| Cheez | Asar |
|---|---|
| **RAM** (aksar 512 MB–1 GB) | 50–100 fatwe tak theek. 500+ par hosting process kill kar sakti hai. |
| **CPU limits** (LVE/CloudLinux) | Bari job par "Resource Limit Reached" aa sakta hai. |
| **Disk quota** | Temp files `data/tmp/` mein banti hain, job ke baad khud delete. PDF download ke baad bhi delete. |
| **Passenger timeout** | Kuch hosts 120 second baad request kaat dete hain. Job background mein chalti rehti hai; page refresh karne par progress mil jayega. |
| **Outbound HTTPS** | fatwaqa.com se download ke liye khula hona chahiye (aksar khula hota hai). |

**Sifarish:** shared hosting par logon ko **chhoti selection** (10–50 fatwe) ki hidayat dein, ya `MAX_ITEMS` limit laga dein.

---

## Troubleshooting

| Masla | Hal |
|---|---|
| **503 Service Unavailable** | App crash hui. cPanel → Setup Node.js App → **Logs** / `~/logs/*.log` dekhein. |
| `Cannot find module 'pdf-lib'` | **Run NPM Install** nahi chala. Dobara chalayein. |
| Page khulti hai magar CSS nahi | Aap ne subfolder URL chuna hai. **Subdomain** istemal karein. |
| Fatawa list khali | `data/catalog.json` missing. Upload karein. |
| "Resource Limit Reached" | Bari selection. Chhoti karein ya hosting upgrade. |
| PDF banti nahi / atak jati | Logs dekhein; aksar RAM. `NODE_OPTIONS=--max-old-space-size=400` add karein. |
| HTTPS warning | cPanel → **SSL/TLS Status** → **Run AutoSSL**. |

---

## Update karna

```bash
cd ~/fatwaqa
git pull
npm install --omit=dev
```

Phir cPanel → Setup Node.js App → **Restart**.

---

## cPanel vs Oracle — kaun sa behtar?

| | cPanel (shared) | Oracle Always Free |
|---|---|---|
| Setup | 15 minute, koi naya account nahi | 30–40 minute |
| Kharcha | Hosting ka hissa | Free |
| RAM / CPU | 512 MB–1 GB, shared | **12 GB / 2 CPU** |
| Bari jobs | Resource limit ka khatra | Aaram se |
| 24/7 | Haan | Haan |

**Agar aap ke paas pehle se cPanel hai** to wahan try karna sab se tez hai. Bari selection ya bohat se users ki tawaqqo ho to Oracle behtar.
