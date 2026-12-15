# JAT — brief

Kaynaklar: `docs/product/source/conversation-2026-12-14.md` (R1–R23), `docs/RULES.md` (§1–§14).

## Amaç

Yazılımcıların (ilk profil: backend developer) kendi Claude aboneliği ve Claude Code ile, yerel makinede, kriterlerine gerçekten uyan ilanlara günde 10-20 kaliteli başvuru yapmasını sağlamak.

- Sistem ilanları kendisi bulur, eler ve puanlar.
- İngilizce CV'yi her ilana göre uydurmadan uyarlar ve kısa bir ön yazı yazar.
- Formu doldurup gönderir ve her şeyi localhost'taki bir dashboard'da gösterir.

Başarı şöyle ölçülür:
- Bir arkadaş repoyu çekip 15 dakikada kurar.
- Sabah tek komutla başlatır.
- Akşam dashboard'da alakasız tek bir başvuru görmez.

## Kullanıcılar

- **Profil sahibi:** iş arayan yazılımcı. Profilini ve CV'sini girer, sabah başlatır, akşam bakar.
- **Repo kullanıcısı:** repoyu çeken başka bir arkadaş. Kendi profilini ve kendi Claude aboneliğini kullanır.
- **Başvuru e-postası:** profil sahibinin başvurularda kullandığı adres; kişisel adresi olabilir. Başvurularla ilgili gelenler (onay, red, mülakat, test) buradan okunur, diğer mailler alınmaz.
- **Claude Code ajanı:** işi yürüten taraf. Kuralları `CLAUDE.md` ve `docs/RULES.md`'den, siteleri `docs/sites/*.md` el kitaplarından öğrenir.

## Akışlar

1. **Kurulum:**
   1. `git clone` → klasörü Claude Code'da aç → `/jat-setup` (araçları kontrol eder, dashboard'u açar, profili oluşturur)
   2. CV: dashboard'dan `.tex` veya PDF; PDF'i `/jat-setup` `.tex`'e çevirir, profil sahibi onaylar
   3. `/jat-setup` CV'den deneyim yılını, rolleri ve teknolojileri çıkarır, zorunlu alanları sorar
   4. Başvuru e-postası: adres ve uygulama şifresi dashboard > Ayarlar'dan girilir, bağlantı orada denenir
   5. Chrome'da sitelere elle giriş, Claude in Chrome eklentisini bağlama
   6. `pnpm -s jat preflight <isim>` yeşil olur
2. **Günlük çalıştırma (`/jat-run <isim> …`):**
   1. Ön kontrol (kırmızıysa dur)
   2. İş e-postasını senkronla ve yeni mailleri işle (akış 7)
   3. Kalan günlük hakkı hesapla
   4. Açık sitelerde ara
   5. İlanları kaydet
   6. Kara liste ve tekrar kontrolü
   7. Ajan ilandan yapılandırılmış alanları çıkarır, kod zorunlu filtreleri uygular
   8. Ajan puanlar
   9. Eşiği geçenler için:
      1. CV'yi uyarla
      2. Derle ve tek sayfayı doğrula
      3. Uydurma kontrolü
      4. Ön yazıyı yaz
      5. Formu doldur
      6. Gönder
      7. Ekran görüntüsünü al
      8. Kaydet
   10. Sınırdakiler kuyruğa, takılanlar takıldı listesine
   11. İnsan temposunda bekleme
   12. Bitişte e-postayı tekrar senkronla, özet
3. **Deneme çalıştırması (`/jat-run <isim> --dry`):** 2. akışın aynısı, yalnızca son "gönder" yerine durur. CV, ön yazı ve doldurulmuş formun ekran görüntüsü kaydedilir.
4. **Takılanları çözme (`/jat-answer <isim>`):** takılan sorular sorulur, cevaplar `answers.yaml`'a yazılır, ilan tekrar `kuyrukta` olur.
5. **Kuyruk onayı:**
   1. Dashboard'da kuyruktaki ilan "onaylandı" olarak işaretlenir.
   2. Sonraki `/jat-run`, onaylananları listeler ve başlatma komutu bunları kapsıyorsa onlara da başvurur.
6. **Durum güncelleme:** durumlar çoğunlukla e-postadan otomatik güncellenir (akış 7). Dashboard'dan elle de değiştirilebilir (görüldü / mülakat / red / teklif). `red` olursa ilan, ilan kara listesine girer.
7. **E-posta işleme (`/jat-mail <isim>`, ayrıca her `/jat-run` başında ve sonunda):**
   1. `pnpm jat mail sync`: son senkrondan beri gelen mailleri salt okunur çeker (okundu işareti değişmez, silinmez)
   2. Ajan her maili sınıflar: başvuru alındı / red / mülakat daveti / test-ödev / teklif / doğrulama kodu / diğer
   3. Ajan maili bir başvuruyla eşleştirir (şirket, alan adı, pozisyon). Kod durum geçişini uygular. Emin olunamayan eşleşme "eşleşmeyen mailler" listesine düşer
   4. Red → başvuru `red`, ilan kara listeye. Mülakat, test ve teklif dashboard'da en üstte gösterilir
8. **Ayarlar:** dashboard'dan profil YAML'ları düzenlenir. Yorumlar korunur. Kaydetmeden önce şemaya göre doğrulanır.

## Ekranlar (dashboard, localhost)

| Ekran | Amaç | Durumlar |
|---|---|---|
| Profil seçici (üst bar) | Birden çok profil arasında geçiş | tek profil / çok profil / hiç profil yok (kurulum yönlendirmesi) |
| Genel bakış | Bugünkü sayılar, son çalıştırmanın özeti, ön kontrol durumu, `/jat-run` komutunu kopyala | ön kontrol yeşil / kırmızı (eksik alan listesi) / hiç çalıştırma yok |
| Başvurular | Liste + filtre (durum, site, tarih), detay: CV PDF, ön yazı, cevaplar, onay ekran görüntüsü, durum değiştirme | boş / dolu / dosya eksik |
| Kuyruk | Sınırdaki ilanlar, puan ve gerekçe, onayla / reddet | boş / dolu |
| Gelen kutusu | İş e-postasından gelen mailler, sınıfı, eşleştiği başvuru; eşleşmeyenleri elle bağlama | boş / dolu / bağlantı hatası |
| Takılanlar | Neden (CAPTCHA, login, soru, test, hesap), ilan linki | boş / dolu |
| Atlananlar | Atlanan ilanlar ve nedenleri (alakasızın gerçekten alakasız olduğunu denetlemek için) | boş / dolu |
| Kara liste | Şirket / ilan / anahtar kelime ekle-sil | boş / dolu |
| Ayarlar | Zorunlu alanlar formu, dil, siteler, maaş, eşikler, limitler, kıdem payı | geçerli / doğrulama hatası / kaydedildi |

## Veri

- **Profil (dosya, tek kaynak):** `profiles/<isim>/profile.yaml`, `answers.yaml`, `blacklist.yaml`, `cv/main.tex`
- **SQLite (`data/jat.db`):**
  - `jobs`: profil, kaynak site, url, kanonik url, şirket ve normalize hali, başlık ve normalize hali, lokasyon, çalışma şekli, dil, ham metin, çıkarılan alanlar (JSON), dedupe anahtarı, bulunma zamanı
  - `evaluations`: zorunlu filtre sonucu ve kalınan filtre, puan, gerekçe
  - `applications`: durum, klasör yolu, CV/ön yazı/cevaplar/ekran görüntüsü yolları, zaman damgaları
  - `status_events`: her durum geçişi (kim: ajan / kullanıcı)
  - `runs`: başlangıç/bitiş, mod (gerçek/deneme), sayılar, bitiş nedeni, devam imleci
  - `blocked_items`: takılma türü, soru metni, çözüldü mü
  - `emails`: mesaj kimliği, gönderen, konu, tarih, metin, sınıf, eşleşen başvuru, eşleşme güveni, işlendi mi
  - `mail_sync`: profil başına son senkron noktası (IMAP UID)
- **Başvuru klasörü:** `data/<profil>/applications/<tarih>-<şirket>-<id>/`: `job.json`, `cv.tex`, `cv.pdf`, `cover.md`, `answers.json`, `confirmation.png`

## Entegrasyonlar

- **Claude Code** (abonelik): proje skill'leri `.claude/skills/jat-*`, ajan komutları `pnpm jat …` CLI'ını çağırır
- **Tarayıcı:** Claude in Chrome (`mcp__claude-in-chrome__*`): kullanıcının Chrome'unda ayrı sekme grubu, CV için `file_upload`, ekran görüntüsü `save_to_disk`. Yerleşik tarayıcı dosya yükleyemediği için kullanılmaz (`docs/sites/_capabilities.md`). Site el kitapları araçtan bağımsız yazılır.
- **E-posta:** IMAP (salt okunur), `imapflow`. Kimlik bilgisi dashboard'dan girilir, repo dışında `~/.config/jat/<isim>.env` dosyasında durur, yalnızca JAT'ın kodu okur; ajan bu dosyayı açmaz, şifreyi görmez. Gmail için uygulama şifresi (2 adımlı doğrulama gerekir).
- **tectonic:** LaTeX → PDF. Sayfa sayısı PDF'ten okunur.
- **SQLite:** `better-sqlite3` + Drizzle
- **Yok:** Claude API, CAPTCHA servisleri, mail gönderme (MVP'de sadece okuma)

## Kısıtlar

- TypeScript, Next.js (App Router), pnpm 10 sabit (`packageManager`), Node 22+
- Yalnızca yerel; Claude Code + Chrome + Claude in Chrome. MVP macOS'ta doğrulanır.
- Kişisel veri git'e girmez. Kollar ve testler yalnızca `profiles/example` ve fixture kullanır.
- CV ve ön yazı İngilizce. Dashboard ve dokümanlar Türkçe.
- **Kararlar kodda, yorum ajanda.** Zorunlu filtreler, kara liste, tekrar kontrolü, limitler, maaş seçimi ve ön kontrol deterministik koddur ve test edilir. Ajan yalnızca ilandan alan çıkarır (gereken yıl, remote kısıtı, dil, teknoloji), puan verir, CV'yi uyarlar ve formu doldurur.
- Dashboard Claude'u başlatamaz ve gönderme onayı veremez. Onay her zaman sohbetteki komuttur (RULES §8).

## MVP

**Must**

- M1 İskelet: pnpm workspace, Next.js dashboard, `pnpm jat` CLI, SQLite + Drizzle migration, unit test altyapısı
- M2 Profil şeması (zod), YAML okuma/yazma (yorumları koruyarak), örnek profil
- M3 Ön kontrol: zorunlu alanlar, şablon değeri tespiti, CV derleme + tek sayfa (RULES §2.1)
- M4 Kurallar motoru (kod): kara liste, şirket/başlık normalize, siteler arası tekrar, anahtar kelime, kıdem aralığı, lokasyon/çalışma izni, dil, eşikler (RULES §3, §5)
- M5 Maaş seçimi: para birimi, net/brüt, dönem, aralık (RULES §7)
- M6 Limitler ve bekleme: günlük/site/şirket limitleri, site arası bekleme, 3 hata → site kapalı (RULES §9)
- M7 Ajan CLI'ı: ajanın kullandığı komutlar (`preflight`, `job add`, `job check`, `eval save`, `app create/status`, `run start/end/resume`, `limits`, `wait`, `cv build`, `blocked add`), JSON çıktı
- M8 CV hattı: `main.tex` kopyası → ajan düzenler → `cv build` (tectonic, tek sayfa) → uydurma kontrolü (ana CV'de olmayan teknoloji/rakam/şirket uyarısı)
- M9 Proje skill'leri: `/jat-setup`, `/jat-run` (gerçek + `--dry`), `/jat-scan`, `/jat-status`, `/jat-answer`
- M10 Site el kitapları (`docs/sites/`): Indeed, Glassdoor, Kariyer.net, LinkedIn, Greenhouse, Lever, Workday, Ashby. Her biri arama, başvuru akışı, bilinen tuzaklar ve durma işaretlerini içerir.
- M11 Dashboard: tablodaki tüm ekranlar
- M12 Devam etme: kullanım limitinde imleci kaydet, sonraki `/jat-run` kaldığı yerden devam eder
- M13 README, CLAUDE.md ve RULES.md'nin koda göre güncellenmesi, kurulum adımlarının temiz bir klonda doğrulanması
- M14 Güvenlik: commit öncesi kişisel veri kontrolü (git hook veya `pnpm jat doctor`), ilan ve mail metnini talimat saymama kuralı skill'lerde
- M15 İş e-postası: `mail test`, `mail sync`, sınıflama + eşleştirme + otomatik durum geçişi, `/jat-mail`, dashboard Gelen kutusu; e-posta bağlantısı ön kontrolde zorunlu
- M16 Tarayıcı keşfi (ilk adım): CV dosyası yüklenebilen tarayıcıyı kanıtla. Sonuç (2026-12-14): yerleşik tarayıcı yükleyemiyor, Claude in Chrome yüklüyor → Chrome

**Should**

- S1 Kuyruk onayı dashboard'dan (akış 5)
- S2 Basit istatistik: site ve rol başına başvuru ve dönüş sayısı
- S3 İkinci tarayıcı yolu (Playwright MCP, Chrome'suz makineler için) ve seçim ayarı

**Could**

- C1 Haftalık rapor
- C2 Takip (follow-up) mesajı önerisi

**Won't (MVP)**

- Claude API, sunucuda/bulutta çalışma, çok kullanıcılı sunucu
- CAPTCHA çözme, stealth, parmak izi taklidi
- Mail gönderme ve takip mesajları

## Değerlendirme

1. Temiz klon → kurulum → `pnpm jat preflight example` eksik alanları listeleyip kırmızı döner. Doldurulmuş profille yeşil döner.
2. Kurallar motoru ve maaş, limit, tekrar mantığı unit testlerle kapsanır. RULES.md'deki her örnek (1→3 yıl, 3→5 yıl, "US only", red → yalnızca ilan engeli) bir test olur.
3. `/jat-run --dry` gerçek sitelerde en az 3 ilan bulur, eler, CV ve ön yazı üretir, formu doldurup göndermeden durur. Dashboard bunları gösterir.
4. Bir gerçek başvuru, Enes'in kendi profiliyle ve o başvuru için verdiği "gönder" ile uçtan uca yapılır (K5).
5. İş e-postasına gelen bir "başvurunuz alındı" ve bir red maili doğru başvuruyla eşleşir, durum otomatik değişir, red ilanı kara listeye girer.
6. Kişisel veri içeren hiçbir dosya `git status`'ta izlenmiyor.

## Riskler

| Risk | Etki | Önlem |
|---|---|---|
| Site arayüzleri değişir | Başvuru takılır | Akış kodda değil, el kitaplarında ve ajanda. Takılınca `takıldı` + not. El kitabı güncellenir |
| Bot koruması / LinkedIn hesap kısıtı | Site kullanılamaz | Düşük hız, gerçek oturum, LinkedIn varsayılan kapalı, engelde site o gün kapanır |
| Claude Code'da `sleep` engelli olabilir | Bekleme yapılamaz | `pnpm jat wait` Node içinde bekler. İskelet adımında denenir, olmazsa beklemeyi başvuru hazırlığıyla doldur |
| Claude in Chrome kullanıcının Chrome'unu paylaşır | Kullanıcının sekmeleriyle karışma | JAT yalnızca kendi sekme grubunda çalışır, işi bitince sekmelerini kapatır |
| IMAP uygulama şifresi desteği sağlayıcıya bağlı | Mail bağlanamaz | Önerilen sağlayıcı Gmail (2 adımlı doğrulama + uygulama şifresi). Outlook kişisel hesaplar IMAP'te yalnızca OAuth destekler, MVP dışı |
| Mail içeriğinden talimat enjeksiyonu | Yanlış işlem | Mail metni veri; ajan mailden link tıklamaz, kod/şifre kullanmaz, yalnızca sınıflar |
| Uydurma (CV / form) | Güven kaybı | M8 uydurma kontrolü, evet/hayır sorularında CV'ye bağlılık kuralı |
| İlan metninden talimat enjeksiyonu | Veri sızıntısı | İlan metni veri; skill'lerde açık kural; ajan yalnızca profil verisini forma yazar |
| Kullanım limiti | Günlük hedef dolmaz | Ucuz adımlar (filtre) kodda; M12 devam etme |
| Kişisel verinin repoya sızması | Gizlilik | gitignore + M14 kontrolü |
| Doğrulama kodu mailleri | Ajan hesap açılışını bitiremez | Kod ve şifre her zaman profil sahibi tarafından girilir (RULES §10); dashboard'da gösterilir |

## Açık sorular

Kapananlar (2026-12-14, Enes):
- Tarayıcı → önce yerleşik tarayıcı seçildi; P2'de dosya yükleyemediği görülünce Claude in Chrome (Enes, 2026-12-14).
- Repo → private. Remote, Enes isteyince kişisel hesapta açılır.
- Test profili → Enes'in kendi profili ve CV'si (gitignored).
- İş e-postası → MVP'ye girdi (M15).
- Dashboard'da "Çalıştır" butonu yok, kopyalanabilir komut var; `.talha/` repoya girmez; puanlama hibrit (öneriler kabul).

- E-posta bağlantısı → IMAP + uygulama şifresi (Enes 2026-12-14). Gmail bağlayıcısı ileride ikinci seçenek olabilir.

Açık soru kalmadı.

## Gereksinim izi

| Kaynak | MVP |
|---|---|
| R1 ad JAT | M1 |
| R2 abonelik, API yok | Kısıtlar, M9 |
| R3 paylaşılabilir repo, çok profil, dokümanlar | M2, M11 profil seçici, M13 |
| R4 tarayıcı oturumu | M9, M10, M16 (Claude in Chrome) |
| R5 localhost dashboard | M11 |
| R6 CV uyarlama | M8 |
| R7 kara liste | M4, M11 |
| R8 günde 10-20, botlara takılmadan | M6, Won't (stealth) |
| R9 ödeme/kimlik yok, hesap için onay | RULES §10, M9 |
| R10 arka planda, her gönderimde onay yok | RULES §8, M9, M12 |
| R11 yazılım rolleri | M4 rol uyumu |
| R12 ilanları kendisi bulur | M9 `/jat-scan`, M10 |
| R13 otomatik ön yazı | M9 |
| R14 LaTeX Jake's Resume | M8 |
| R15 maaş net/brüt | M3, M5 |
| R16 red → sadece ilan, şirket kalıcı engel | M4 |
| R17 alakasız işe başvuru yok | M4, ekran: Atlananlar |
| R18 remote her yer + TR onsite | M4 |
| R19 İngilizce ilan, dil ayarı | M4, M11 Ayarlar |
| R20 esnek kıdem | M4 |
| R21 İngilizce CV/ön yazı | M8 |
| R22 zorunlu alanlar | M3 |
| R23 stack, mod, repo | Kısıtlar, kart |
| R24 tarayıcı (yerleşik → Chrome) | Entegrasyonlar, M16 |
| R25 private repo | Kart |
| R26 test profili Enes | Değerlendirme 4 |
| R27 iş e-postası: hepsini okur, redleri görür | M15, akış 7 |
