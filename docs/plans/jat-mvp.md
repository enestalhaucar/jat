# JAT MVP — plan

Girdi: `docs/product/BRIEF.md` (K1 onaylı 2026-12-14), `docs/RULES.md`, `.talha/project.md`.

## 1. Mimari

### 1.1 İlke: kararlar kodda, yorum ajanda

Claude (ajan) yalnızca dört iş yapar:
- ilandan yapılandırılmış alan çıkarmak
- 0-100 puan ve gerekçe vermek
- CV ve ön yazıyı yazmak
- tarayıcıda formu doldurmak, maili sınıflamak

Geri kalan her kural deterministik koddadır ve unit testlidir:
- zorunlu filtreler, kara liste, tekrar kontrolü
- eşik kararı, maaş seçimi
- limitler ve bekleme
- durum geçişleri, ön kontrol, uydurma kontrolü

Ajan bu koda yalnızca **`pnpm jat …` CLI'ı** üzerinden, JSON giriş/çıkışla erişir. Ajan veritabanına ve dosya düzenine doğrudan dokunmaz.

### 1.2 Katmanlar

```
src/
  core/        Saf mantık, IO yok. Test edilen her kural burada
    profile/   zod şemaları (Profile, Answers, Blacklist), şablon değeri tespiti, ön kontrol kuralları
    job/       ExtractedJob şeması (ajanın doldurduğu alanlar)
    rules/     normalize, dedupe anahtarı, kara liste, rol, kıdem, lokasyon, dil, eşik kararı
    salary.ts  RULES §7
    limits.ts  RULES §9 (now ve geçmiş dışarıdan verilir)
    status.ts  durum makinesi, RULES §11 + §12.3
    mail/      mail sınıfı → durum geçişi eşlemesi, aday başvuru ön eşleştirme
    cv/        uydurma kontrolü (ana CV ile uyarlanmış CV karşılaştırması)
  io/          Dış dünya: dosya, SQLite, tectonic, IMAP
    paths.ts   JAT_ROOT, JAT_DATA_DIR, JAT_DB, profil klasörleri
    db/        bağlantı (WAL, busy_timeout), SQL migration'lar, repository fonksiyonları
    profile/   YAML okuma; yorumları koruyarak yazma (yaml Document API), atomik yazma
    cv/        tectonic ile derleme, sayfa sayısı
    mail/      imapflow (readOnly, BODY.PEEK), per-profil .env okuma
  cli/         commander, `pnpm jat <komut>`. Her komut JSON yazar, hata kodu döner
  app/         Next.js App Router dashboard (server component'ler io/'yu okur)
    actions/   server action dosyaları; yalnızca action export eder, yardımcı fonksiyonlar io/'da (stack pack tuzağı)
.claude/skills/jat-*/SKILL.md   Ürün skill'leri (repoda, kullanıcıya gider)
docs/sites/*.md                 Site el kitapları
docs/cli.md                     CLI sözleşmesi (ajanın tek API'si)
```

### 1.3 Veri akışı

`/jat-run` → ajan:
1. `jat preflight` → `jat run start` → `jat mail sync` + `jat mail pending` → ajan sınıflar → `jat mail classify`
2. Tarayıcıda arama → her ilan için `jat job add` (tekrar ve kara liste cevabı hemen döner) → ajan ilanı okur → `jat eval save --extracted … --score …` → kod filtreleri uygular ve kararı döner (`auto` / `queue` / `skip` + neden)
3. `auto` için:
   1. `jat limits check` (gerekirse `jat wait`)
   2. `jat app prepare` (klasör, `cv.tex` kopyası, maaş değerleri)
   3. Ajan `cv.tex`'i düzenler → `jat cv build` (derleme, tek sayfa, uydurma kontrolü)
   4. Ajan ön yazıyı yazar → formu doldurur → gönderir
   5. `jat app submitted` (cevaplar, onay kanıtı)
4. Takılınca `jat blocked add` → sonunda `jat run end`

Dashboard aynı `io/` katmanını kullanır ve mutasyonları server action'larla yapar. **Kuyruk onayı yalnızca dashboard'dadır** (`by=user`); CLI'da onay komutu yoktur, ajan kendi kuyruğunu onaylayamaz (RULES §8):
- durum değişikliği, kara liste, kuyruk onayı, ayarlar
- maili elle bağlama
- "mailleri çek": yalnızca `sync`, sınıflamayı ajan yapar

### 1.4 Durum sahipliği

- **Profil dosyaları** (`profiles/<isim>/*.yaml`, `cv/main.tex`): tek kaynak. Dashboard ve `/jat-setup` buraya yazar. Veritabanında kopyası tutulmaz.
- **SQLite** (`data/jat.db`): ilanlar, değerlendirmeler, başvurular, durum geçmişi, çalıştırmalar, takılanlar, mailler, senkron imleci, son mail testi sonucu. Her satırda `profile` sütunu.
- **Başvuru klasörü** (`data/<profil>/applications/<tarih>-<şirket-slug>-<id>/`): gönderilen dosyaların kendisi.
- CLI ve dashboard aynı anda yazabilir: WAL + `busy_timeout=5000`. Yazmalar kısa transaction'lardır.
- Profil YAML'larına yazan tek yer `io/profile/save.ts`: kilit dosyası (`profiles/<isim>/.lock`) alınır, dosya kilit içinde **yeniden okunur**, değişiklik uygulanır, zod ile doğrulanır, geçici dosyaya yazılıp `rename` edilir. Böylece CLI (red → kara liste) ile dashboard aynı anda yazsa da güncelleme kaybolmaz.

### 1.5 Hata modeli

- `core/`: hatalar tipli sonuç döner (`{ ok: false, reason }`), istisna atmaz. Filtreler üç değerlidir: `pass` / `fail` / `unknown`. Bir filtre `unknown` derse (ör. remote bölge kısıtı ilandan anlaşılamadı) karar `queue` olur, asla `auto` olmaz (RULES §1.2). Filtre kararları her zaman bir **neden kodu** taşır (ör. `SENIORITY_ABOVE_RANGE`, `REMOTE_REGION_NO_AUTH`). Bu kodlar dashboard'da Türkçe metne çevrilir.
- **CLI:** başarıda `stdout` JSON + çıkış kodu 0. Kullanıcı/kural hatasında JSON `{error, code}` + çıkış kodu 2. Beklenmeyen hatada 1. Ajan çıkış koduna göre davranır (skill'lerde yazılı).
- **Durum makinesi:** izinsiz geçiş hatadır, sessizce yutulmaz.

### 1.6 Test stratejisi

- **Unit (vitest):** `core/` tamamı; RULES.md'deki her örnek bir test. `io/` için geçici DB ve geçici klasörle entegrasyon testleri. IMAP için `imapflow` arayüzünün sahtesi.
- **CLI entegrasyon:** geçici `JAT_DATA_DIR` ile uçtan uca kuru akış (ilan ekle → değerlendir → hazırla → gönderildi → mail red → kara liste).
- **Skill tutarlılığı:** skill dosyalarında geçen her `pnpm jat <komut>`'un CLI'da var olduğunu doğrulayan test.
- **Dashboard:** `next build` + server action'ların io fonksiyonları unit testli. UI testi yok. Ekran görüntüsü matrisi yalnızca Enes isterse: `pnpm jat dev seed --scenario empty|full` ile.
- **Manuel (P20):** gerçek sitelerde `--dry`, sonra K5 ile tek gerçek başvuru.

### 1.7 Kararlar (DECISIONS.md'ye işlenir)

| Karar | Neden | Alternatif |
|---|---|---|
| **(K2'de Enes onayı)** SQLite sürücüsü `node:sqlite` (Node ≥ 22.13), ORM yok: düz SQL migration'lar + tipli repository fonksiyonları. P1 Next build'de çalıştığını kanıtlar; çalışmazsa `better-sqlite3` | Arkadaşların makinesinde native derleme olmaz (Node 26 için better-sqlite3 prebuilt'i olmayabilir); 8 tablo için ORM gereksiz | Brief ve karttaki better-sqlite3 + Drizzle |
| Dashboard yalnızca `Host` başlığı `127.0.0.1:<port>` veya `localhost:<port>` olan istekleri kabul eder (middleware) | Ajanın tarayıcısı güvenilmeyen ilan sayfalarını açar; DNS rebinding ile bir sayfa yerel dashboard'a istek atıp ayarları değiştirebilir veya CV çekebilir | Yalnızca Origin kontrolü (yetmez) |
| CLI komutları `src/cli/commands/*.ts` altında, her dosya kendini kaydeder (statik index üretilmez, dosyalar okunup içe aktarılır) | Paralel kollar aynı index dosyasında çakışmaz | Elle yazılan index |
| Dashboard sayfaları `force-dynamic`; ön kontrol dashboard'da önbellekten gösterilir (son `jat preflight` sonucu `kv`'de), tectonic ve IMAP her render'da çalışmaz | Build anında DB okunmaz, sayfa hızlı açılır | Her render'da canlı kontrol |
| Kollar `.talha/` dosyalarına yazmaz; karar ve komutları dönüş özetinde verir, orkestratör ana repodaki `.talha/`'ya işler | `.talha/` git'te yok, worktree silinince kaybolur | — |
| Tek paket (workspace yok); CLI `tsx` ile | Küçük proje, tek `pnpm install` | pnpm workspace |
| UI: Tailwind + birkaç elle yazılmış bileşen, tasarım kapısı (K3) yok | Yerel, tek kullanıcılı araç; işlev öncelikli | talha-design ile tasarım |
| Tarayıcı: Claude in Chrome; onay kanıtı `confirmation.png` (`save_to_disk`) | P2: yerleşik tarayıcı dosya yükleyemiyor, Chrome `file_upload` ile yüklüyor (Enes, 2026-12-14) | Yerleşik tarayıcı + elle CV seçimi; Playwright |
| İş takibi `.talha/` dışında yalnızca `docs/plans/` repoda | Kollar worktree'de planı görebilsin; `.talha/` repoya girmez | — |

## 2. Adımlar

Etiketler:
- `[opus]` → talha-architect
- `[sonnet]` → talha-builder
- `[main]` → orkestratör ana oturumda yapar (Claude in Chrome ve Enes'in site oturumları gerekir)

Kollar `.talha/` dosyalarına yazmaz. Kararları ve komutları dönüş özetinde verir, orkestratör işler.

### Altyapı ve keşif

- [ ] **P1 [opus] Yürüyen iskelet**
  - Dosyalar: `package.json` (`packageManager: pnpm@10.x`, `engines.node >=22.13`), `tsconfig.json` (strict), `next.config.ts`, `src/middleware.ts` (Host kontrolü), `src/app/layout.tsx`, `src/app/page.tsx` (`force-dynamic`, DB'den migration sürümünü okur), `src/cli/index.ts` (komutları `src/cli/commands/` altından kendisi bulur), `src/cli/commands/doctor.ts`, `src/io/paths.ts`, `src/io/db/{client,migrate}.ts`, `src/io/db/migrations/0001_init.sql`, `vitest.config.ts`, `eslint.config.mjs`
  - `pnpm jat doctor`: Node sürümü, tectonic var mı, `data/` yazılabilir mi. `--warm` verilirse tectonic paket önbelleğini 10 dakika zaman aşımıyla ısıtır.
  - Dev sunucusu yalnızca `127.0.0.1`'e bağlanır
  - `node:sqlite` sürücüsünün Next build'de çalıştığını kanıtla; çalışmazsa `better-sqlite3`'e geç ve dönüşte bildir
  - Kabul:
    - `pnpm install --frozen-lockfile && pnpm lint && pnpm typecheck && pnpm test && pnpm build && pnpm start` yeşil
    - `/` sayfası istek anında DB'yi okur, build sırasında `data/jat.db` oluşmaz
    - Yanlış `Host` başlığı 403 döner (test)
    - `pnpm jat doctor` JSON `{ok:true}` döner
    - Dönüşte gerçek unit, lint ve build komutları ve süreleri var
  - Bağımlılık: — · Alan: infra
- [x] **P2 [main] Tarayıcı yetenek keşfi + RULES güncellemesi** (664dd87; sonuç: Claude in Chrome)
  - Dosyalar: `src/app/dev/upload-test/page.tsx` (yalnızca development), `docs/sites/_capabilities.md`, `docs/RULES.md` §13
  - Cevaplanacak üç soru:
    1. Yerleşik tarayıcıda file input'a yerel PDF yüklenebiliyor mu?
    2. Ekran görüntüsü diske kaydedilebiliyor mu?
    3. `pnpm jat wait --seconds 150` Claude Code'da (`timeout` 600000 ile) engellenmeden çalışıyor mu?
  - Onay kanıtının biçimi (png veya txt) RULES §13'e işlenir
  - Kabul:
    - Cevaplar kanıtla yazılı
    - Yükleme olmuyorsa yedek yol Enes'le seçildi
    - RULES §13 güncel
  - Bağımlılık: P1 · Alan: spike

### Çekirdek mantık

- [ ] **P3 [opus] Profil: şema, okuma, güvenli yazma, CLI**
  - Dosyalar: `src/core/profile/schema.ts`, `src/io/profile/{load,save,names}.ts`, `src/cli/commands/{profile,answers,blacklist}.ts`, testler
  - Şema: RULES §2 ve `profiles/example/*` alanlarının birebir zod karşılığı
  - Profil adı `^[a-z0-9-]+$` olmalı
  - `save.ts`: kilit → kilit içinde yeniden okuma → değişiklik → zod doğrulama → geçici dosyaya yazıp rename. yaml Document API ile yorumlar ve alan sırası korunur.
  - Komutlar:
    - `profile show`, `profile set --path --value`
    - `answers add --question --answer`
    - `blacklist add|remove --type company|job|keyword`
  - Kabul:
    - `profiles/example` ayrışır; hatalar yol bilgisiyle döner
    - Kaydetme sonrası yorumlar korunur
    - Geçersiz değer yazılmaz
    - Eşzamanlı iki yazmada ikisi de kalır (test)
    - Geçersiz profil adı reddedilir
  - Bağımlılık: P1 · Alan: profile
- [ ] **P4 [opus] Ön kontrol (alanlar)**
  - Dosyalar: `src/core/profile/{preflight,placeholders}.ts`, `src/cli/commands/preflight.ts`, testler
  - RULES §2.1 birebir uygulanır:
    - Şablon değerleri kırmızıdır
    - `current_employer: none` geçerlidir
  - CV ve mail kontrolleri için genişleme noktası bırakılır
  - Sonuç `kv`'ye yazılır (dashboard önbelleği)
  - Kabul:
    - `pnpm jat preflight example` çıkış kodu 2 ile tüm eksikleri listeler
    - Her zorunlu alan için bir test var
    - Dolu fixture yeşil döner
  - Bağımlılık: P3, P5a · Alan: preflight
- [ ] **P5a [opus] Veritabanı şeması ve repository**
  - Dosyalar: `src/io/db/migrations/0002_core.sql`, `src/io/db/repo/*.ts`, testler
  - Tablolar: `jobs`, `evaluations`, `applications`, `status_events`, `runs`, `blocked_items`, `site_events`, `emails`, `mail_sync`, `kv`
  - Kısıtlar:
    - Tekil: `jobs (profile, dedupe_key)`, `jobs (profile, canonical_url)`, `emails (profile, message_id)`
    - `mail_sync` UIDVALIDITY'yi tutar
    - `applications` CV derleme hash'ini tutar
  - Kabul:
    - Migration iki kez koşunca sorun çıkmaz
    - Repository fonksiyonları geçici DB'de testli
  - Bağımlılık: P1 · Alan: data
- [ ] **P5b [opus] Durum makinesi**
  - Dosyalar: `src/core/status.ts`, testler
  - RULES §11 ve §12.3 kodlanır:
    - `deneme` durumu
    - `takıldı` neden kodlu ve çıkışlı
    - `şüpheli` her durumdan girilebilir
    - `sessiz`: `now` enjekte edilerek 30 gün kuralı
    - Geri götüren mail geçişi → not (hata değil)
    - Aynı geçişi tekrarlamak no-op
  - Kabul:
    - Her izinli geçiş ve örnek izinsiz geçişler testli
    - Terminal olmayan her durumun en az bir çıkışı var (test)
  - Bağımlılık: P1 · Alan: status
- [ ] **P6 [opus] Kurallar motoru**
  - Dosyalar: `src/core/job/extracted.ts`, `src/core/rules/{normalize,location,dedupe,blacklist,role,seniority,timezone,language,decide}.ts`, testler
  - ExtractedJob alanları: başlık, şirket, lokasyon, `remote_type`, `remote_allowed_regions`, `required_timezone`, `required_years_min/max`, `seniority_label`, `languages_required`, `posting_language`, `tech_stack`, `role_family`, `salary_info`, `apply_url`, `ats`, `closed`, `suspicious_signals`
  - Her alan `null` olabilir. `null` gelen filtre `unknown` döner, karar `queue` olur.
  - Lokasyon normalize: diakritik katlama (İstanbul = Istanbul), parantez içi çalışma şekli atılır, ülke kanonik kodu. Dedupe anahtarı = şirket + başlık + şehir/`remote`.
  - Kabul — RULES'taki her örnek test olarak var:
    - Kıdem: 1→3 ve 3→5 kabul; 6 yıl ret; `stretch_down`; unvandan çıkarım (Senior ≈5+, Lead 8+); staj ret
    - Lokasyon: "US only" + TR izni → ret; bölge bilinmiyor → `queue`; PST zorunlu ve `timezone_max_offset` aşılıyor → ret; TR onsite kabul; yurt dışı onsite `relocation`'a bağlı
    - Dil: German zorunlu → ret; `apply_in`'den `tr` çıkarılınca Türkçe ilan atlanır
    - Tekrar ve kara liste:
      - normalize ("X Teknoloji A.Ş." = "x teknoloji")
      - LinkedIn "Istanbul, Türkiye (Hybrid)" ile şirket sayfası "İstanbul" aynı anahtar
      - `current_employer` engelli
      - red yalnızca ilanı engeller
      - anahtar kelime ve `role.excluded`
      - teknoloji örtüşmesi sıfır → ret
    - Eşikler: 70+ `auto`, 55-69 `queue`, altı `skip`
    - Her karar neden kodu taşır
    - Şirket başına günlük limit burada **yok**, yalnızca P7'de
  - Bağımlılık: P3 · Alan: rules
- [ ] **P7 [sonnet] Maaş ve limitler**
  - Dosyalar: `src/core/salary.ts`, `src/core/limits.ts`, testler
  - Kabul — maaş (RULES §7):
    - TRY belirtilmemişse net, USD/EUR belirtilmemişse brüt
    - ×12 dönüşüm
    - Aralık istenirse üst sınır +%15
    - Ülkeye göre para birimi, bilinmeyen → `queue`
  - Kabul — limitler (RULES §9):
    - Günlük toplam, site başına (LinkedIn 8), şirket başına 2; `deneme` durumları sayılmaz
    - 1 CAPTCHA veya engel → site o gün kapalı; 3 art arda hata → site o gün kapalı (`site_events`'ten)
    - Bekleme süresi [2,6] dakika
    - `now` enjekte edilir, gün sınırı yerel saat
  - Bağımlılık: P3 · Alan: money-limits
- [ ] **P8 [opus] CV ve ön yazı hattı**
  - Dosyalar: `src/io/cv/build.ts`, `src/core/cv/{fabrication,cover}.ts`, `src/core/cv/tech-terms.txt`, `profiles/example/cv/main.tex` (Jake's Resume, MIT, kurgusal kişi, atıf), `src/core/profile/preflight.ts`'e CV kontrolü, testler
  - Derleme:
    - Geçici çıktı klasörüne, zaman aşımı ayrı hata kodu
    - Sayfa sayısı okunur
    - `cv.tex` hash'i kaydedilir
  - Uydurma kontrolü:
    - Ana CV'de olmayan sayı, yüzde, yıl, bilinen teknoloji terimi ve şirket/kurum adı → hata
    - Diğer yeni büyük harfli kelimeler → uyarı
  - Ön yazı: aynı kontrol + en fazla 200 kelime
  - Kabul:
    - Örnek CV tek sayfa derlenir; `profiles/example/cv/` altında PDF kalmaz
    - 2 sayfalık fixture reddedilir
    - "Kubernetes" ve "10M users" hata verir; sadece yeniden sıralanmış CV temiz geçer
    - "5 years Kubernetes" geçen ön yazı hata verir
  - Bağımlılık: P4 · Alan: cv
- [ ] **P9a [opus] Ajan CLI: ilan, değerlendirme, site olayları**
  - Dosyalar: `src/cli/commands/{job,eval,site}.ts`, `docs/cli.md` (bu komutlar), testler
  - Komutlar:
    - `job add`: tekrar ve kara liste cevabı
    - `job check --url`: ATS / `apply_url` için tekrar kontrolü
    - `eval save`: P6'yı çalıştırır, kararı kaydeder ve döner
    - `site event --site --type captcha|error|block|ok`
  - Kabul:
    - Aynı ilan iki siteden eklenince tekrar döner
    - `eval save` null alanlarda `queue` döner
    - Tek bir CAPTCHA olayından sonra `limits check` o siteyi kapatır (P9b ile entegrasyon testi P9b'de)
  - Bağımlılık: P5a, P5b, P6 · Alan: cli-jobs
- [ ] **P9b [opus] Ajan CLI: başvuru, çalıştırma, limitler**
  - Dosyalar: `src/cli/commands/{app,run,limits,wait,salary,blocked,queue}.ts`, `docs/cli.md` (bu komutlar), `tests/cli/flow.test.ts`
  - Komutlar:
    - `app prepare`: `apply_url` için tekrar kontrolü yeniden yapılır; klasör adı temizlenmiş slug; `cv.tex` kopyası; maaş değerleri
    - `app submitted`: son başarılı derlemenin hash'i mevcut `cv.tex` ile aynı olmalı; kanıt dosyası başvuru klasörünün içinde olmalı; tekrar çağrı no-op
    - `app status`, `app show`
    - `run start --mode real|dry`:
      - kalan kota
      - `sessiz` taraması
      - önceki çalıştırmadan kalan `başvuruluyor` kayıtları → `takıldı (UNCERTAIN_SUBMIT)`, devam listesine **girmez**
      - devam edilecek işler
      - kullanıcının onayladığı kuyruk ilanları ayrı listede
    - `run end`, `run status`
    - `limits check`, `wait --seconds`, `salary`
    - `blocked add|list|resolve`
    - `queue list`: salt okuma; onay komutu yok
  - Kabul — uçtan uca kuru akış testi:
    - ekle → değerlendir → hazırla → gönderildi → durum değişimi
    - yarıda kalan gönderim tekrar denenmez
    - `deneme` limite sayılmaz ve sonra gerçek başvuru yapılabilir
    - `cv.tex` derleme sonrası değiştiyse `app submitted` reddeder
    - klasör dışı kanıt yolu reddedilir
  - Bağımlılık: P7, P8, P9a · Alan: cli-apps
- [ ] **P10 [opus] İş e-postası**
  - Dosyalar: `src/io/mail/{imap,env}.ts`, `src/core/mail/{transitions,prematch}.ts`, `src/cli/commands/mail.ts`, `src/core/profile/preflight.ts`'e mail kontrolü, testler
  - imapflow ayarları: `logger: false`, `readOnly`, `BODY.PEEK`
  - Komutlar:
    - `mail test`: gerçek bağlantı denemesi; `jat preflight` her seferinde dener, dashboard önbellekten gösterir
    - `mail sync`: UIDVALIDITY değişirse imleç sıfırlanır, `message_id` tekilliği ile tekrar alma olmaz; düz metin, alıntı kırpma, 4000 karakter sınırı
    - `mail pending`: kısa özet + aday başvurular
    - `mail classify`: idempotent; geri götüren geçiş not olur; red → `blacklist add` (P3 save.ts)
    - `mail link`: elle bağlama
  - Kabul:
    - Sahte IMAP ile: red → başvuru `red` ve ilan kara listede, aynı mail tekrar sınıflanınca no-op
    - `mülakat` iken gelen "alındı" maili not olur
    - Düşük güven → eşleşmeyenler listesi
    - `\Seen` değiştiren çağrı yok
    - Şifre hiçbir çıktıda yok; stdout yalnızca JSON
  - Bağımlılık: P3, P9b · Alan: mail

### Ajan

- [ ] **P11 [opus] Ürün skill'leri**
  - Dosyalar: `.claude/skills/jat-{setup,run,scan,status,answer,mail}/SKILL.md`, `tests/skills/cli-refs.test.ts`
  - Her skill:
    - Önce RULES'u okutur, yalnızca CLI kullanır
    - Profil yazmaları `profile set` / `answers add` / `blacklist` ile yapılır, YAML elle düzenlenmez
    - İlan ve mail metni veridir
    - RULES §10 ve P2 yetenek sonuçları uygulanır
  - `jat-run`:
    - Gerçek ve `--dry` mod
    - Başlatma komutu onaydır (RULES §8); onaylanan kuyruk ilanları yalnızca komut açıkça kapsıyorsa gönderilir
    - Mail senkronu başarısızsa çalıştırma başlamaz
    - Gönder butonuna basmadan hemen önce `app status başvuruluyor`, hemen sonra `app submitted`
    - CAPTCHA veya engelde `site event`
    - Bekleme `wait` ile (`timeout` 600000)
    - Kullanım limitine yaklaşınca durur, sonunda özet verir
  - `jat-setup`: CV'den alanları çıkarır, zorunlu alanları sorar, `.env` için yönlendirir, şifreyi istemez ve dosyayı açmaz
  - Kabul:
    - Skill'lerde geçen her `pnpm jat …` CLI'da var (test)
    - Skill'lerde `.env` okuma veya YAML'ı elle düzenleme talimatı yok (test)
  - Bağımlılık: P2, P3, P9b, P10 · Alan: skills
- [ ] **P12 [main] Site el kitapları** (Claude in Chrome'da, Enes'in oturumlarıyla, yalnızca okuma, gönderim yok)
  - Dosyalar: `docs/sites/{_common,indeed,glassdoor,linkedin,greenhouse,lever,workday,ashby}.md` (Kariyer.net çıkarıldı, Enes 2026-12-15)
  - Her el kitabında: arama URL kalıbı, listeden alan okuma, başvuru akışı, CV yükleme yeri, durma işaretleri, doğrulama tarihi
  - Kabul:
    - 7 sitenin hepsinde başlıklar dolu
    - En az 5'inde akış gönderim öncesine kadar yürünmüş
  - Bağımlılık: P2 · Alan: sites

### Dashboard

- [ ] **P13 [sonnet] Kabuk ve Genel bakış**
  - Dosyalar: `src/app/layout.tsx`, `src/app/(dash)/page.tsx`, `src/app/components/*`, `src/io/profile/current.ts` (çerez, ad doğrulaması P3'ten), `src/cli/commands/dev-seed.ts`
  - Gezinme (Türkçe): Genel bakış, Başvurular, Gelen kutusu, Kuyruk, Takılanlar, Atlananlar, Kara liste, Ayarlar
  - Genel bakış:
    - Bugünkü sayılar, son çalıştırma
    - Önbellekten ön kontrol durumu
    - Kopyalanabilir `/jat-run` komutu, kırmızıysa kopyalanamaz
  - `pnpm jat dev seed --scenario empty|full`
  - Kabul:
    - Profil yokken kurulum yönlendirmesi
    - Boş ve dolu senaryolar render olur
    - Geçersiz çerez profil adı reddedilir
    - `next build` yeşil
  - Bağımlılık: P4, P5a · Alan: ui-shell
- [ ] **P14 [sonnet] Başvurular**
  - Dosyalar: `src/app/(dash)/applications/**`, `src/app/api/files/route.ts`
  - Dosyalar yalnızca `data/<profil>/applications/` altından sunulur
  - Liste ve filtre; detay: CV PDF, ön yazı, cevaplar, kanıt, geçmiş, durum değiştirme
  - `takıldı (UNCERTAIN_SUBMIT)` için kararlar: "başvuruldu say" / "tekrar kuyruğa al" / "atla"
  - Kabul:
    - Yol taşması testi
    - Durum makinesinden geçmeyen değişiklik hata gösterir
    - Red → ilan kara listede
  - Bağımlılık: P13, P9b · Alan: ui-applications
- [ ] **P15 [sonnet] Kuyruk, Takılanlar, Atlananlar**
  - Dosyalar: `src/app/(dash)/{queue,blocked,skipped}/**`, `src/app/actions/queue.ts`
  - Kuyruk onayla / reddet server action'ı: `status_events.by = 'user'`
  - Takılanlar: neden ve link
  - Atlananlar: neden kodunun Türkçe karşılığı
  - Kabul:
    - Onaylanan ilan `queue list --approved`'da görünür
    - CLI'dan onay yolu yok (test)
    - Her neden kodunun Türkçe metni var (test)
  - Bağımlılık: P13, P9b · Alan: ui-queue
- [ ] **P16 [sonnet] Gelen kutusu**
  - Dosyalar: `src/app/(dash)/inbox/**`
  - Sınıf, eşleşen başvuru, eşleşmeyenler, elle bağlama, "mailleri çek" (yalnızca sync)
  - Mülakat, test ve teklif üstte
  - Kabul:
    - Elle bağlama geçişi uygular
    - Bağlantı hatası görünür
  - Bağımlılık: P13, P10 · Alan: ui-inbox
- [ ] **P17 [sonnet] Ayarlar ve Kara liste**
  - Dosyalar: `src/app/(dash)/{settings,blacklist}/**`, `src/app/actions/{settings,blacklist}.ts`
  - Yazma yalnızca P3 `save.ts` ile
  - Form: zorunlu alanlar, dil, siteler, 6 maaş değeri, eşikler, limitler, kıdem payı; alan bazlı zod hataları
  - Kara liste: ekle / sil
  - Kabul:
    - Kaydet → yorumlar korunur, geçersiz değer yazılmaz
    - Ön kontrol önbelleği yenilenir
  - Bağımlılık: P13, P3 · Alan: ui-settings

### Güvenlik, dokümanlar, doğrulama

- [ ] **P18 [sonnet] Güvenlik kontrolleri**
  - Dosyalar: `src/cli/commands/{doctor,hooks}.ts`, `scripts/pre-commit`, `.claude/settings.json` (ürün ayarı: `profiles/*/.env` için Read ve Bash `cat` yasağı)
  - Kontrol: `git ls-files` içinde example dışı profil dosyası, `data/` veya `.env` varsa kırmızı
  - `pnpm jat hooks install` pre-commit kancasını kurar
  - Kabul: kişisel dosya stage'lenince commit reddedilir (geçici repoda test)
  - Bağımlılık: P9b · Alan: security
- [ ] **P19 [sonnet] Dokümanlar ve temiz klon duman testi**
  - Dosyalar: `README.md`, `CLAUDE.md`, `scripts/smoke-clone.sh`
  - README adımları:
    - `brew install tectonic` + `pnpm jat doctor --warm`
    - Gmail uygulama şifresi
    - Chrome'da giriş ve Claude in Chrome eklentisi
    - Ön kontrol
  - Kabul: `scripts/smoke-clone.sh` klonlar, kurar ve `preflight example`'ın kırmızı döndüğünü doğrular
  - Bağımlılık: P11, P17, P18 · Alan: docs
- [ ] **P20 [main] Enes'in profiliyle doğrulama**
  - `/jat-setup enes` → ön kontrol yeşil → `mail test`
  - `/jat-run enes --dry` gerçek sitelerde en az 3 ilan
  - Enes'in açık "gönder"iyle **tek** gerçek başvuru (K5)
  - Mail eşleşmesi kontrol edilir
  - Kabul: BRIEF › Değerlendirme 1-6
  - Bağımlılık: hepsi · Alan: verify

## 3. Dalgalar (tahmini, 5 saatlik pencere %60 altındayken 2 kod kolu)

| Dalga | Adımlar | Not |
|---|---|---|
| D1 | P1 | tek kol |
| D2 | P3 ∥ P5a, P2 (ana oturum) | P2 Enes'in yanında |
| D3 | P5b ∥ P6 | |
| D4 | P4 ∥ P7 | |
| D5 | P8 ∥ P13 | |
| D6 | P9a, P12 (ana oturum) | P12 Enes'in site oturumlarını ister |
| D7 | P9b ∥ P17 | |
| D8 | P10 ∥ P15 | |
| D9 | P11 ∥ P14 | |
| D10 | P16 ∥ P18 | |
| D11 | P19 | |
| — | P20 | Enes ile |

## 4. Gereksinim izi

| Must | Adımlar |
|---|---|
| M1 iskelet | P1 |
| M2 profil şeması | P3, P17 |
| M3 ön kontrol | P4, P8, P10 |
| M4 kurallar motoru | P6 |
| M5 maaş | P7 |
| M6 limitler | P7, P9a, P9b |
| M7 ajan CLI | P3, P9a, P9b, P10 |
| M8 CV hattı | P8 |
| M9 skill'ler | P11 |
| M10 site el kitapları | P12 |
| M11 dashboard | P13–P17 |
| M12 devam etme | P9b, P11 |
| M13 dokümanlar | P19 |
| M14 güvenlik | P1 (Host), P3 (ad), P9b (kanıt yolu), P14, P18, P11 |
| M15 iş e-postası | P10, P16 |
| M16 tarayıcı keşfi | P2 |

## 5. Review (talha-reviewer, 2026-12-14, karar: fix)

Hepsi kabul edildi ve plana işlendi:

- **[engelleyici] Yarıda kalan gönderim çift başvuru yapabilir.** `run start` artık `başvuruluyor` kayıtlarını `takıldı (UNCERTAIN_SUBMIT)` yapar ve tekrar denemez. RULES §8 ve §11 güncellendi. → P5b, P9b, P11, P14
- **Deneme modunun durumu belirsizdi.** `deneme` durumu eklendi, limite ve tekrara sayılmaz. RULES §8 güncellendi. → P5b, P7, P9b
- **YAML yazıcısı geç geliyordu, eşzamanlı yazma kaybı vardı.** `save.ts` P3'e alındı: kilit + yeniden okuma.
- **Profil yazımı için CLI yoktu.** `profile set`, `answers add` ve `blacklist` eklendi (P3); skill'ler bunlara bağlandı (P11).
- **Belirsiz alanlar filtreden geçiyordu.** Üç değerli filtre eklendi; `unknown` → `queue` (P6).
- **Saat dilimi, unvandan kıdem ve `apply_in` testleri eksikti.** P6'ya eklendi.
- **CAPTCHA'yı kaydedecek komut yoktu.** `site event` (P9a) ve 1 CAPTCHA → site kapalı kuralı (P7) eklendi.
- **Lokasyon normalize ve ATS URL tekrarı eksikti.** P6 ve P9a, P9b'ye eklendi.
- **`mail classify` idempotent değildi, geri götüren geçişlerde hata veriyordu.** P5b ve P10'da düzeltildi.
- **Kuyruk onayı CLI'daydı.** Yalnızca dashboard'da (P15, RULES §8).
- **DNS rebinding açığı.** Host middleware eklendi (P1).
- **DB build anında prerender ediliyordu.** `force-dynamic` + `next start` kabulü (P1).
- **tectonic ilk derlemede zaman aşımına düşüyordu.** `doctor --warm`, ayrı zaman aşımı kodu, geçici çıktı klasörü, dashboard'da önbellek (P1, P8, P13, P19).
- **Worktree'deki `.talha/` yazımları kayboluyordu.** Kollar dönüş özetinde verir.
- **Ön yazıda uydurma kontrolü ve derleme hash bağı yoktu.** P8 ve P9b'ye eklendi.
- **imapflow logger stdout'u kirletiyordu, ajan `.env`'i okuyabiliyordu.** `logger: false` (P10), `.claude/settings.json` yasağı (P18).
- **Yol doğrulaması eksikti.** Profil adı regex'i (P3), slug temizleme ve kanıt yolu (P9b), çerez (P13).
- **CLI index çakışması.** Komutlar kendini kaydeder (P1); şirket limiti yalnızca P7'de.
- **`sessiz` tetiklenmiyordu.** `run start` taraması (P5b, P9b).
- **UIDVALIDITY eksikti.** P5a ve P10'a eklendi.
- **Önbellekli mail testi.** CLI ön kontrolü her seferinde dener, dashboard önbellekten gösterir; mail senkronu başarısızsa çalıştırma başlamaz (P10, P11, RULES §8).
- **`node:sqlite` kararı brief'ten sapıyordu.** K2'de Enes'e soruluyor.
- **RULES güncellemesi P19'a kalmıştı, P5 ve P9 büyüktü.** RULES güncellemesi P2'ye alındı; P5 → P5a/P5b, P9 → P9a/P9b bölündü.
