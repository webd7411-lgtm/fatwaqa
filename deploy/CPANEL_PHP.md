# FatwaQA — cPanel par Pure PHP se Live (Node.js ke bina)

Yeh woh version hai jo **sirf PHP** par chalta hai. Aap ke cPanel me Node.js na ho to bhi chalega.
**qpdf, Composer, npm, git, SSH — kuch bhi install karne ki zarurat nahi.**

- Package: `deploy/fatwaqa-php-cpanel.tar.gz` (sirf ~610 KB; catalog isme hai)
- Minimum PHP: **8.0+** (8.1/8.2/8.3/8.5 sab chalenge)
- Zaroori extensions: **curl, json, mbstring** (cPanel me by default hote hain)
- Optional: **gd** (sirf PNG fatwe ke liye; PDF/JPG ke liye zarurat nahi)

---

## Test result (asli fatwon par)

| Test | Result |
|---|---|
| 3 fatwe (PDF) → 1 PDF | 8 pages, 1.7 MB, merge **0.36s** |
| Har page | **A4 — 595.28 × 841.89** |
| Object-stream wala PDF | Images/resources intact |
| JPG fatwa → PDF | 1 page, A4, qpdf clean |
| Per-category mode | 2 category → 2 alag PDF |
| qpdf `--check` | **rc=0, koi warning nahi** |
| Download ke baad | server se file **delete** ho gayi |

---

## Step 1 — Domain / subdomain (recommended)

cPanel → **Domains → Subdomains** se ek subdomain banayein, e.g.:

```
fatwa.aapkedomain.com
```

Document root rahega: `public_html/fatwa`

> Agar aap main domain par hi chalana chahte hain to `public_html` use karein — baqi steps wese hi hain.

---

## Step 2 — Package upload karein

1. cPanel → **File Manager** → `public_html/fatwa` (ya `public_html`) kholein.
2. **Upload** → `deploy/fatwaqa-php-cpanel.tar.gz` file upload karein.
3. Upload hone par file par right-click → **Extract** → OK.

Structure aisi dikhegi:

```
public_html/fatwa/
├── index.php          ← PHP backend (sab requests yahin aati hain)
├── .htaccess          ← URL rewriting
└── fatwaqa/
    ├── data/
    │   ├── catalog.json   (13,512 fatwe, 43 categories)
    │   ├── details.json   (download-link cache)
    │   ├── jobs/          (job state — auto banega)
    │   ├── output/        (taiyar PDFs — auto banegi)
    │   └── tmp/           (temporary — auto banegi)
    ├── lib/               (pdfmerge, job, site, http)
    └── public/            (UI: HTML/CSS/JS, icons, PWA)
```

> `.htaccess` hidden file hoti hai. File Manager me **Show Hidden Files** ON kar lena.

---

## Step 3 — Permissions

File Manager me in folders par right-click → **Change Permissions**:

| Folder | Permission |
|---|---|
| `fatwaqa/data` | 755 |
| `fatwaqa/data/jobs` | 755 (ya 777) |
| `fatwaqa/data/output` | 755 (ya 777) |
| `fatwaqa/data/tmp` | 755 (ya 777) |

Files (`index.php`, `.htaccess`, `catalog.json`) → **644**.

---

## Step 4 — PHP settings check

cPanel → **Select PHP Version** (ya **Software → PHP Version**):

- PHP version: **8.0+**
- Ticks: `curl`, `json`, `mbstring` (aur `gd` agar PNG fatwe bhi chahiye)
- `allow_url_fopen` band ho to bhi chalega — hum **cURL** use karte hain.
- `exec`, `shell_exec`, `proc_open` **band ho to bhi chalega** — koi background process nahi.

---

## Step 5 — Test (browser me)

1. `https://fatwa.aapkedomain.com/api/status`

   Expected:

   ```json
   {"ok":true,"catalog":{"builtAt":"...","total":13512,"categories":43},"freeBytes":123456789}
   ```

2. `https://fatwa.aapkedomain.com/` → app khulna chahiye, categories dikhein.

3. Ek fatwa select karke PDF banayein → download → check karein ke page A4 hai.

Agar `/api/status` 404 de: `.htaccess` load nahi ho raha — hosting provider se **mod_rewrite enable** karwayein.
Fallback test: `/index.php/api/status` (ye bhi chalega).

---

## Step 6 — Kaise chalata hai ( IMPORTANT )

- App **poll** karta hai: har 1.2 second me server se job state poocha hai.
- Har poll par server **2 fatwe** download karta hai → is liye progress dikhta hai aur PHP ka `max_execution_time` cross nahi hota.
- Koi cron/background job nahi → shared hosting par bhi safe.
- PDF banate hi temporary files delete ho jate hain.
- Download complete hone par final PDF bhi server se **delete** ho jati hai.
- Jo PDF kisi ne download na ki, woh **24 ghante** baad apne aap delete (TTL).

---

## Step 7 — Update kaise karein

Naya code aaye to:

1. File Manager me purani files replace karein (ya naya tar.gz extract karke overwrite).
2. `fatwaqa/data/catalog.json` replace karein (agar catalog rebuild hua ho).
3. Cache saaf karna ho to `fatwaqa/data/details.json` delete kar dein — khud ban jayega.

---

## Troubleshooting

| Masla | Jawab |
|---|---|
| 500 error | cPanel → **Errors / Error Log** dekhein |
| `curl` extension missing | Select PHP Version me `curl` tick karein |
| `/api/status` 404 | mod_rewrite enable karwayein; ya `/index.php/api/status` try karein |
| PDF ban gayi par page khali | PNG fatwa hai aur `gd` nahi — `gd` enable karein ya PDF wala fatwa chunin |
| "Jagah kam hai" | `fatwaqa/data/tmp` aur `output` saaf karein; chhoti selection karein |
| Download ke baad 410 | File already delete ho chuki — dobara PDF banayein |
| App slow | Selection chhoti karein; 2 fatwe/pro poll speed badhane ke liye `php/lib/job.php` me `perCall = 2` ko `3` kar dein |

---

## Suraksha / notes

- Ek job me max **500 fatwe** (bad kapgar dene ke liye 400 error).
- Public launch se pehle aap chahein to IP-based rate limit bhi laga sakte hain; abhi default hai.
- Fatwaqe.com ke content/download links direct source se aate hain — app sirf unhe A4 PDF me jarhta hai. Site par disclaimer/credit rakhna achha hoga.

---

## Ab aapko bas itna karna hai

1. Upar wala **tar.gz** cPanel File Manager me upload + extract.
2. Permissions set.
3. `/api/status` check.
4. Link Chrome me kholein — bas. Aap ke users ko **kuch install nahi karna**.
