# فتویٰ آرکائیور (FatwaQA Archiver)

fatwaqa.com (دارالافتاء اہلسنت) کے فتاویٰ ڈاؤن لوڈ کر کے ایک PDF یا ہر کیٹیگری کی الگ PDF بنانے کا سسٹم۔

یہ ٹول ویب سائٹ کے اسی ڈاؤن لوڈ بٹن والے لنک استعمال کرتا ہے۔ کچھ فتاویٰ PDF میں ہیں اور کچھ تصویر (JPG) میں — دونوں کو ملا کر ایک ہی PDF بنائی جاتی ہے۔

---

## Requirements

- Node.js 18+
- `qpdf` (PDF merge ke liye)

Termux / Android par:

```bash
pkg install nodejs qpdf
npm install
```

---

## Quick start

```bash
# 1) Pehli baar catalog banayein (site se fehrist, chand minute)
node cli.js catalog

# 2) Web UI chalayein
node cli.js serve
# browser me kholein: http://127.0.0.1:8080
```

### PC / laptop par

1. [Node.js](https://nodejs.org) 18 ya us se naya install karein.
2. `qpdf` install karein:
   - Ubuntu/Debian: `sudo apt install qpdf`
   - macOS: `brew install qpdf`
   - Windows: qpdf ki release download karke `qpdf.exe` ko PATH me rakhein.
3. Is folder me terminal kholein:

```bash
npm install
node cli.js catalog
node cli.js serve
```

Phir browser me `http://127.0.0.1:8080` kholein.

> Note: `start.sh` Android/Termux ke liye likhi gayi hai. PC par seedha `node cli.js serve` chalayein.

Web UI me:

- کیٹیگری منتخب کریں یا سرچ کریں
- فتاویٰ پر ٹک لگائیں (یا "اس فلٹر کے سب منتخب کریں")
- "ایک PDF" یا "ہر کیٹیگری الگ PDF" چنیں
- **"تمام صفحات A4"** کا خانہ علامت (✓) رہنے دیں — ہر صفحہ ایک جیسے A4 سائز میں فٹ ہو جائے گا (تصویر اور PDF دونوں)
- **PDF بنائیں** دبائیں
- تیار PDF پر کلک کر کے ڈاؤن لوڈ کریں

کسی مخصوص فتویٰ کا لنک بھی اوپر والے باکس میں لگا کر شامل کیا جا سکتا ہے۔

### فہرست، عنوان صفحہ اور صفحہ نمبر

بنائی گئی PDF میں اب تین چیزیں خود بخود شامل ہوتی ہیں (UI میں ✓ ہٹا کر بند کی جا سکتی ہیں):

- **عنوان صفحہ** — پریمیم اسٹائل میں: «دارالافتاء اہلسنت (دعوتِ اسلامی)»، کتاب کا نام (ایک ہی کیٹیگری ہو تو اس کا اردو نام، ورنہ «فتاویٰ») اور کل فتاویٰ کی تعداد۔
- **فہرست** — شروع میں اردو فہرست: ہر فتویٰ کا عنوان اور اس کا صفحہ نمبر، تاکہ فتویٰ ڈھونڈنا آسان ہو؛ ہر عنوان سے پہلے ترتیب نمبر (1، 2، 3 …)، اور صفحہ نمبر بائیں؛ بڑا فونٹ۔
- **صفحہ نمبر** — ہر صفحے کے **اوپر بیچ میں** ایک **چھوٹے باکس** میں، Latin digits (1، 2، 3 …)، fatwe کے اوپر؛ اوپر کی جگہ reserve رہتی ہے تاکہ number content سے نہ ٹکرائے۔

نمبر شمار **اصل فتاویٰ کے صفحوں** پر ہوتا ہے اور 1 سے شروع ہوتا ہے؛ عنوان صفحہ اور فہرست کے صفحات بغیر نمبر رہتے ہیں، اور فہرست میں دیے گئے نمبر اسی شمار کے مطابق ہوتے ہیں۔

«ہر کیٹیگری الگ PDF» میں ہر PDF کا اپنا عنوان صفحہ، فہرست اور نمبر ہوتے ہیں۔

### موبائل پر (ایپ کی طرح)

صفحہ اب موبائل کے لیے پوری طرح بنا ہوا ہے:

- نیچے ہمیشہ **PDF بار** رہتی ہے — منتخب فتاویٰ کی تعداد اور «PDF بنائیں» بٹن۔
- بار پر ٹیپ کرنے سے **PDF کے اختیارات** (ایک/ہر کیٹیگری، A4، فائل کا نام) کھلتے ہیں۔
- **کیٹیگریز** نیچے سے اٹھنے والی sheet میں کھلتی ہیں (43 کیٹیگریز آسانی سے ٹیپ ہو جاتی ہیں)۔
- نوچ/سسٹم بار کے لیے safe-area، بڑے ٹچ بٹن، اور کوئی افقی سکرول نہیں۔

**ہوم اسکرین پر ایپ کی طرح لگائیں:** Chrome میں صفحہ کھول کر مینو → **Add to Home screen / Install app**۔ اس کے بعد یہ پوری اسکرین میں کھلے گا (browser کا ایڈریس بار نہیں دکھے گا)۔

---

## Download ke baad file delete (khudkar)

- Jab aap PDF par tap kar ke download karte hain, **download mukammal hone ke baad** server (app data) se woh file khud delete ho jati hai.
- Phone par aap ki copy `Downloads` folder mein rehti hai.
- Adhoori ya cancel ki gayi download par file delete **nahi** hoti.
- Jo PDF kabhi download nahi hui, woh **24 ghante** baad khud delete ho jati hai. Isse badalna ho to:

```bash
OUTPUT_TTL_HOURS=48 node cli.js serve
```

- Download ke baad wahi link dobara kholne par aap ko "یہ فائل اب موجود نہیں" ka page milega — dobara PDF bana lein.

---

## GitHub par files bhejna (phone se)

Phone ka file manager `~/projects/fatwaqa` nahi dekh sakta (yeh app ki private storage hai). Is liye files seedha GitHub par bhejne ka tool:

```bash
# pehle check karein kaun si files jayengi (kuch upload nahi hoga)
node tools/push-github.js USERNAME/fatwaqa --dry-run

# phir asli upload
GITHUB_TOKEN=ghp_xxxxxxxx node tools/push-github.js USERNAME/fatwaqa
```

Token: github.com → **Settings → Developer settings → Personal access tokens → Tokens (classic)** → Generate new token → scope **`repo`** → copy.

Kaam ke baad token **revoke** kar dein: `github.com/settings/tokens`.

---

## Internet par live karna (doosron ke liye)

Poori step-by-step guide: **[`deploy/DEPLOY.md`](deploy/DEPLOY.md)**

Tayyar config files:

| File | Kaam |
|---|---|
| `render.yaml` | **Render.com — free Docker deploy (sirf clicks)** |
| `deploy/oracle-setup.sh` | **Oracle Cloud free server — ek command install** |
| `deploy/CPANEL.md` | **cPanel (shared hosting) par live karna** |
| `deploy/fatwaqa.service` | systemd — server 24/7 chalayega |
| `deploy/Caddyfile` | Caddy — automatic HTTPS |
| `deploy/nginx.conf` | Nginx + Certbot alternative |
| `deploy/Dockerfile` | Docker image |
| `deploy/docker-compose.yml` | Docker Compose |

Chhota khulasa:

1. **Sab se aasan (free, koi command nahi):** Render.com — GitHub par files upload karein, Render Blueprint se deploy, link tayyar. (512 MB RAM, 15 min baad sleep.)
2. **Behtar (free, 24/7, 200 GB):** Oracle Cloud Always Free — 2 CPU / 12 GB RAM; `sudo bash deploy/oracle-setup.sh fatwa.yourdomain.com`.
3. **Netlify / InfinityFree / Vercel kaam nahi karenge** — woh static hosting hain, Node.js + `qpdf` nahi chala sakte.
4. **cPanel** par bhi chal sakti hai — agar "Setup Node.js App" mojood ho: [`deploy/CPANEL.md`](deploy/CPANEL.md). `qpdf` na ho to app khud pdf-lib se merge kar leti hai.
5. **Security:** public karne se pehle basic auth ya Cloudflare Access lagayein.
6. **Legal:** material دعوتِ اسلامی کا hai — public karne se pehle ijazat lein, ads na lagayein.

---

## CLI

```bash
# categories ki fehrist
node cli.js categories

# search
node cli.js search "نماز" --category namaz --limit 20

# ek category ki PDF
node cli.js download --category namaz --limit 100 --out namaz.pdf

# poori category
node cli.js download --category roza --out roza.pdf

# har category ki alag PDF
node cli.js download --all --per-category --outdir output

# sirf kuch makhsoos fatwe (link se)
node cli.js download \
  --url https://fatwaqa.com/ur/fatawa/namaz/gloves-pehan-kar-namaz-padhne-ka-hukum \
  --url https://fatwaqa.com/ur/fatawa/roza/roze-ka-kaffara-syed-ko-dena \
  --out mera-intikhab.pdf
```

### Options

| Option | Matlab |
|---|---|
| `--category <slug>` | ek category |
| `--q "<text>"` | title/search se selection |
| `--url <url>` | specific fatwa (bar bar istemal ho sakta hai) |
| `--all` | tamam fatawa |
| `--limit N` | sirf N fatwe |
| `--offset N` | shuru se N chhor dein |
| `--per-category` | har category ki alag PDF |
| `--out name.pdf` | single PDF ka naam |
| `--outdir dir` | output folder |
| `--concurrency N` | parallel downloads (default 3) |
| `--force` | disk space warning ignore |
| `--keep-temp` | temp files na delete karein |
| `--no-uniform` | pages ko A4 par fit na karein (original page sizes) |
| `--no-cover` | shuru me unwan waraq na banayein |
| `--no-toc` | shuru me Urdu fehrist na banayein |
| `--no-page-numbers` | pages par safha number na lagayein |

Output `output/` folder me jati hai.

---

## Disk space — zaroori baat

Site par taqreeban **14,000 fatwe** hain. Sample ke mutabiq average file ~1.1 MB hai, yani poora archive **~16 GB** ke qareeb hai.

- Poora archive phone ki internal storage par mumkin nahi (yahan sirf ~200 MB free hai).
- Chhoti selections (kuch so fatwe) phone par bhi ban sakti hain.
- Poora archive banane ke liye PC/laptop ya khaali SD card istemal karein.
- Job shuru hone se pehle free space check hoti hai; kam ho to warning aati hai.

---

## cPanel / Pure PHP version (Node.js ke bina)

Agar aap ke cPanel me Node.js nahi hai, to `php/` folder wala backend istemal karein:

- Ready package: `deploy/fatwaqa-php-cpanel.tar.gz`
- Upload wali guide: `deploy/CPANEL_PHP.md`
- **GitHub → cPanel terminal clone:** `deploy/CPANEL_GIT.md`
- GitHub push tool: `tools/push-github-php.js` (repo root = cPanel document root)
- Source: `php/index.php`, `php/lib/*`

Ye version **sirf PHP 8+** par chalta hai. `curl`, `json`, `mbstring` extensions chahiye; `gd` sirf PNG fatwon ke liye optional hai. Na Composer, na npm, na qpdf, na SSH/exec, na cron.

UI bilkul wohi hai (`public/`), API bhi wohi (`/api/status`, `/api/catalog`, `/api/fatwa`, `/api/jobs`, `/api/pending`). Har poll par 2 fatwe process hote hain, is liye progress bhi dikhta hai aur shared hosting ka `max_execution_time` bhi cross nahi hota.

> Note: عنوان صفحہ، اردو فہرست اور صفحہ نمبر فی الحال صرف **Node.js version** میں ہیں؛ PHP backend میں بعد میں شامل ہوں گے۔

Test result: 3 PDF fatwe → 8 pages A4, merge 0.36s; JPG fatwa → A4 PDF; qpdf check clean; download ke baad server se file delete.

---

## Note

Material ka haq دارالافتاء اہلسنت (دعوتِ اسلامی) کے پاس ہے۔ یہ ٹول ذاتی/آف لائن مطالعے کے لیے ہے۔ ڈاؤن لوڈ شدہ مواد دوبارہ شائع یا تجارتی استعمال نہ کریں۔
