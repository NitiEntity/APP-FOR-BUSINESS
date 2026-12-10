# PHASE 1.7 — EXTERNAL CDN SECURITY REPORT

**Audited File:** `public/index.html`  
**Pre-Edit Source Backup:** `backups/source_phase1_7_20261209/public/index.html.bak` (SHA-256 `DBBD7DC6FCC444C9614F01B227AB76B9FFD6B9374E2E2A235D8B97AECB3E94CC`)  
**Browser Verification:** Live Chromium desktop (`1280x800`) and mobile (`390x844`) audit on isolated `http://127.0.0.1:3388` (`0` console errors)  

---

## 1. Dependency Inspection & Cryptographic Fetch Findings

| Dependency (`public/index.html`) | Redirect Target | CORS (`Access-Control-Allow-Origin`) | Cache Policy | SRI Supportability | Action Taken |
|---|---|---|---|---|---|
| `https://unpkg.com/@phosphor-icons/web` | `https://unpkg.com/@phosphor-icons/web@2.1.2/src/index.js` | `*` | `public, max-age=31536000` | **Supported** (`sha384-J7cw2fbG1T4C5MirTVUxsZGaMfw2m0XsCgOQEqUvB1OF9VIsHWuZF1GmyVRzs7eu`) | **Pinned to `@2.1.2` with verified SHA-384 `integrity` + `crossorigin="anonymous"`** (`public/index.html:35-36`) |
| `https://cdn.tailwindcss.com` | `https://cdn.tailwindcss.com/3.4.17` | `null` (omitted) | `max-age=14400` / `31536000` | **Unsupported / Unsafe with SRI** | **Preserved without fake `integrity`/`crossorigin`** (adding `crossorigin="anonymous"` fails CORS fetch in browsers when `ACAO` header is absent) |

---

## 2. Residual Supply-Chain Risks & Self-Hosting Recommendation

1. **Tailwind Play CDN (`https://cdn.tailwindcss.com`):**
   - **Risk:** Lacks `Access-Control-Allow-Origin` headers, preventing browser Subresource Integrity verification, and runs runtime client-side JIT compilation (`unsafe-eval` / dynamic rules). A future CDN outage or upstream compromise cannot be integrity-checked client-side.
   - **Recommended Production Mitigation (Self-Hosting):** Pre-compile Tailwind CSS at build time using the Tailwind CLI into a static local asset (`public/tailwind.min.css`) served from `'self'` (eliminating external script execution and runtime JIT overhead).
2. **Phosphor Icons Loader Dynamic CSS Injection (`@phosphor-icons/web@2.1.2/src/index.js`):**
   - **Observation Verified in Browser:** While the loader script itself (`unpkg.com/@phosphor-icons/web@2.1.2/src/index.js`) now enforces strict SHA-384 SRI, inspecting its 356-byte source confirms it dynamically appends 6 `<link rel="stylesheet">` tags pointing to `https://cdn.jsdelivr.net/npm/@phosphor-icons/web@2.1.2/src/{weight}/style.css` (`integrity: null`) plus `.woff2` font files.
   - **Recommended Production Mitigation (Self-Hosting):** Vendor the `@phosphor-icons/web` CSS + `.woff2` font files directly into `public/vendor/phosphor/` and serve from `'self'` alongside Google Fonts (or system font fallbacks), tightening `Content-Security-Policy` to remove third-party `script-src`/`style-src` origins prior to public commercial launch.

---

## 3. Live Browser Rendering Evidence (`http://127.0.0.1:3388`)

- `https://unpkg.com/@phosphor-icons/web@2.1.2/src/index.js` -> HTTP `200`, zero SRI validation failures, zero console errors.
- `389` Phosphor icon elements present in DOM; sampled `<i class="ph-bold ...">` elements rendered with non-zero dimensions (`20x28`, `14.4x20`, `16x24`).
- `https://cdn.tailwindcss.com/3.4.17` -> HTTP `200`; desktop sidebar (`256x800`), header (`1024x63.2`), main area (`1024x736.8`), cards, and responsive mobile drawer (`390x844`) rendered cleanly without style breakage.
