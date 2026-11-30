# GitHub → cPanel (terminal se clone) — FatwaQA

Ye guide unke liye hai jo cPanel me **Terminal** use karke GitHub se clone karna chahte hain.

**Repo layout (push tool ne yahi banaya hai):**

```
repo root/
├── index.html         ← UI (static, seedha Apache serve karta hai)
├── catalog.json       ← catalog fallback (agar /api/catalog na chale)
├── style.css, app.js, sw.js, icons...  ← static assets (root me bhi)
├── index.php          ← PHP backend (/api/*)
├── .htaccess          ← URL rewrite
└── fatwaqa/
    ├── data/catalog.json
    ├── data/details.json
    ├── lib/            ← pdfmerge, job, site, http
    └── public/         ← UI, CSS, JS, icons, PWA
```

Iska faida: **clone karte hi document root me `index.php` hai** — cPanel me document root badalne ki zarurat nahi.

---

## 1. Code GitHub par bhejein (phone se)

Repo pehle se bani hui hai. Usme jo bhi code hai, naya package usi me add/overwrite ho jayega.

```bash
cd ~/projects/fatwaqa
GITHUB_TOKEN=ghp_xxxxxxxx node tools/push-github-php.js AAPKA_USERNAME/AAPKA_REPO
```

Pehle dekhna ho kaun si files jayengi:

```bash
node tools/push-github-php.js AAPKA_USERNAME/AAPKA_REPO --dry-run
```

> Token: GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic) → `repo` scope.

---

## 2. cPanel Terminal se clone

cPanel → **Advanced → Terminal** kholein:

```bash
cd ~/public_html

# agar pehle se 'fatwa' folder hai to safety ke liye rename kar dein
[ -d fatwa ] && mv fatwa fatwa-old-$(date +%F)

git clone https://github.com/AAPKA_USERNAME/AAPKA_REPO.git fatwa
cd fatwa
ls -la
```

Aapko `index.php`, `.htaccess` aur `fatwaqa/` dikhein chahiye.

 agar purana `index.html` root me hai to delete kar dein (warn Apache usay pehle dikha sakta hai):

```bash
rm -f index.html
```

---

## 3. Permissions (sirf is project ke andar)

```bash
cd ~/public_html/fatwa

mkdir -p fatwaqa/data/jobs fatwaqa/data/output fatwaqa/data/tmp

chmod 644 index.php .htaccess
find fatwaqa -type f -exec chmod 644 {} \;
find fatwaqa -type d -exec chmod 755 {} \;
chmod 775 fatwaqa/data fatwaqa/data/jobs fatwaqa/data/output fatwaqa/data/tmp
```

### Kya is se doosre cPanel software par asar hoga?

**Nahi.** reasons:

- Ye commands sirf `~/public_html/fatwa` ke andar chal rahi hain.
- cPanel terminal aap ke **apne user** se chalta hai (root nahi) — email, databases, cron, doosre domains ya cPanel khud affect nahi hote.
- `public_html` ya apne home directory par `chmod` **mat karein** — bas project folder par karein.
- `fatwa-old-...` backup folder ko chhoot dena; uska permission change nahi kiya.

---

## 4. PHP settings (cPanel UI)

cPanel → **Select PHP Version**:

- PHP **8.0+**
- Ticks: `curl`, `json`, `mbstring` (`gd` optional)

Koi Node/Composer/qpdf/exec nahi chahiye.

---

## 5. SSL + test

cPanel → **SSL/TLS Status** → domain select → **Run AutoSSL**.

Phir browser me:

```
https://fatwa.aapkedomain.com/api/status
```

Expected:

```json
{"ok":true,"catalog":{"total":13512,"categories":43},...}
```

Aur:

```
https://fatwa.aapkedomain.com/
```

App khul jayega.

---

## 6. Future updates

Phone se naya code push karein, phir cPanel terminal me:

```bash
cd ~/public_html/fatwa
git pull
```

Agar nayi folders aayein to permissions wali 3-line command dobara chalayein.

---

## Troubleshooting

| Masla | Fix |
|---|---|
| Purana placeholder dikhe | Root `index.html` hamari UI copy hai; usay delete na karein. Purana cPanel placeholder alag hota hai |
| 403 / Forbidden / root download | `.htaccess` me `DirectoryIndex index.html index.php` hona chahiye aur `RewriteRule ^$ index.php [L]` **nahi** hona chahiye. Root static `index.html` se serve hota hai; `/api/*` PHP ko jata hai |
| 404 on `/api/status` | `.htaccess` present? mod_rewrite on? `/index.php/api/status` try karein |
| 500 | cPanel → Error Log |
| Permission denied | `fatwaqa/data/*` ko 775 karein |
| Git pull conflict | `git status`; local changes ho to `git checkout -- .` phir pull |
| Download ke baad 410 | File already delete — dobara PDF banayein |
| `Connection refused` / `HTTP 0` | `http.php` IPv4 force + retries; `job.php` 10-fatwa batches + 3 min cooldown + block par 30 min auto-resume |
| `PDF parse nahi hua: 00NN.pdf` | `job.php` ab adhoori file skip kar ke baaki se PDF banata hai (`skipped` count dikhayein) |
