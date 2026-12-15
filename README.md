# JAT: Job Application Tracker

Claude Code ile yazılım işlerine yerelde, kendi Claude aboneliğinle başvuran bir sistem. Claude API kullanılmaz, her şey bilgisayarında çalışır.

## Hızlı başlangıç

1. Repoyu çek:
   ```bash
   git clone <repo-url> jat
   ```
2. `jat` klasörünü **Claude Code**'da aç (masaüstü uygulamanın Code sekmesinde klasörü seç ya da terminalde `cd jat`, sonra `claude`).
3. Şunu yaz:
   ```
   /jat-setup
   ```

Gerisini Claude seninle birlikte yapar: eksik araçları söyler ve sorarak kurar, dashboard'u açar, profilini oluşturur, CV'ni alır (PDF yeter), bilgilerini grup grup sorar. Bitince ilk deneme komutunu verir. Yarıda bırakırsan aynı komut kaldığı yerden devam eder.

Elinde olması gerekenler: **Claude Pro veya Max** aboneliği, **Google Chrome**, CV'n (`.tex` veya PDF), başvurularda kullanacağın e-posta adresi.

## Ne yapar?

- İlanları açık sitelerde (Indeed, Glassdoor, şirketlerin ATS sayfaları; LinkedIn varsayılan olarak kapalı) bulur ve profiline göre puanlar.
- Uyanlar için CV'ni ilana göre uyarlar (sadece sıralar ve vurgular, uydurmaz), gerekirse kısa bir ön yazı yazar, formu doldurur ve gönderir.
- Her şeyi `localhost`'taki bir dashboard'da takip edersin. Başvuru e-postana gelen red, mülakat ve test mailleri başvurularla eşleşir.

Hedef hacim değil, kalite: günde 10-20 tane, kriterlerine gerçekten uyan başvuru.

Kuralların tamamı: [docs/RULES.md](docs/RULES.md). Gerçek başvurulara başlamadan oku. Komut satırı sözleşmesi: [docs/cli.md](docs/cli.md).

## Gereksinimler

`/jat-setup` bunları kontrol eder, eksik olanı söyler ve kurmadan önce sorar.

- **Claude Pro veya Max** aboneliği ve **Claude Code**. Her kişi kendi aboneliğini kullanır, hesap paylaşılmaz.
- **Google Chrome** ve **Claude in Chrome** eklentisi. Başvurular Chrome'da yapılır, çünkü CV dosyasını forma yükleyebilen tarayıcı bu (yerleşik tarayıcı yükleyemiyor, bkz. [docs/sites/_capabilities.md](docs/sites/_capabilities.md)).
- **Node 22.13 veya üstü** (macOS'ta `brew install node`) ve **pnpm** (`npm install -g pnpm@10`).
- **tectonic** (LaTeX derleyicisi): macOS'ta `brew install tectonic`. Diğer sistemler için: https://tectonic-typesetting.github.io/en-US/install.html
- **Başvuru e-postası**: kendi adresin olabilir, ayrı kutu açmana gerek yok; yalnızca başvurularla ilgili mailler okunur (başvurduğun şirketlerden ve onların başvuru sistemlerinden gelenler). Gmail'de 2 adımlı doğrulama açık olmalı. İşverenin verdiği adresi kullanma.
- **CV**: İngilizce ve tek sayfa. LaTeX dosyan varsa onu, yoksa PDF'ini ver. Daha uzunsa `/jat-setup` neyin çıkarılabileceğini önerir, sen seçersin. CV ve ön yazılar ilan hangi dilde olursa olsun İngilizcedir.

## Kurulum, adım adım

`/jat-setup` bunların hepsini yapar; elle yapmak veya ne olduğunu bilmek istersen adımlar bunlar. `<isim>` yerine küçük harf, rakam ve `-` içeren bir ad yaz (ör. `ayse`).

1. Bağımlılıkları kur:
   ```bash
   pnpm install
   ```
2. Ortamı kontrol et ve LaTeX paketlerini önceden indir (ilk seferde birkaç dakika sürer, bu yüzden CV derlemesi sonradan zaman aşımına uğramaz):
   ```bash
   pnpm -s jat doctor --warm
   ```
   Hepsi `"ok":true` olmalı. Değilse o kontrolün `fix` satırı neyin kurulacağını söyler.
3. Kişisel veri commit'lerini engelleyen kancayı kur (repoya bir şey commit etmeyeceksen de zararı yok):
   ```bash
   pnpm -s jat hooks install
   ```
4. Dashboard'u aç ve http://127.0.0.1:4317 adresine git:
   ```bash
   pnpm dev
   ```
5. **Profil:** açılan sayfada adını yaz, "Profili oluştur" de. Kişisel alanlar boş gelir. Komutla da olur:
   ```bash
   pnpm -s jat profile create <isim>
   ```
   Bundan sonra Genel bakış'taki **"Başlamak için"** listesi neyin eksik olduğunu ve nereden düzeltileceğini gösterir.
6. **CV:** dashboard'daki **CV** kartından yükle (en fazla 5 MB).
   - `.tex`: hemen derlenir; hazır mı, kaç sayfa, hata varsa ne olduğu kartta yazar. Tek dosya olmalı. [Jake's Resume](https://github.com/jakegut/resume) şablonu önerilir.
   - PDF: Claude Code'da `/jat-setup <isim>` yaz. Claude PDF'tekileri `.tex`'e geçirir, kod sonucu PDF'in metniyle karşılaştırır, sen işveren, unvan, tarih ve rakam listesini onaylamadan ana CV olmaz.
   - Yeni yüklediğinde önceki dosya `cv/backup/` içinde saklanır.
7. **Bilgiler:** Ayarlar sayfasından doldur ya da `/jat-setup <isim>` sana grup grup sorsun:
   - kimlik (ad, telefon, şehir, şu anki işyerin, LinkedIn, GitHub), roller, teknolojiler, deneyim yılı (Claude bunları CV'nden önerir)
   - çalışma izni, lokasyon ve uzaktan çalışma tercihin
   - **maaş: altı sayı.** TRY için aylık, USD ve EUR için yıllık; hepsinin hem **net** hem **brüt** karşılığı. Claude netten brüte kendi çevirmez
   - ihbar süresi, askerlik durumu, vize desteği ihtiyacı, işe başlama tarihi
   - KVKK/GDPR onayı: formlardaki zorunlu kişisel veri onayı senin adına işaretlensin mi (Hayır dersen o formlar takılır)
   - kara liste (şirketler, kelimeler) ve açılacak siteler, puan eşikleri, günlük limit
8. **Başvuru e-postası:** Ayarlar'daki **"Başvuru e-postası"** kartına adresini ve Gmail **uygulama şifresini** gir (normal şifren değil; https://myaccount.google.com/apppasswords adresinde "JAT" adıyla oluşturulur). Şifre repo klasörünün dışında (`~/.config/jat/<isim>.env`), yalnızca bu bilgisayarda saklanır; Claude görmez, sohbete yazma. Bağlantıyı denemek için:
   ```bash
   pnpm -s jat mail test <isim>
   ```
   Indeed veya Glassdoor hesabın başka bir adrese bağlıysa onu da söyle, yoksa o sitede başvuru gönderilmez.
9. Chrome'da kullanacağın iş sitelerine (Indeed, Glassdoor ve işine yarayan ATS sayfaları) **kendin giriş yap** ve Claude in Chrome eklentisinin bağlı olduğunu kontrol et. Claude şifre girmez, mevcut oturumu kullanır.
10. "Başlamak için" listesindeki **Yeniden kontrol et** düğmesine bas ya da:
    ```bash
    pnpm -s jat preflight <isim>
    ```
    Her şey tamamsa (`"ok":true`) hazırsın. Değilse liste neyin eksik olduğunu söyler.

`profiles/<isim>/` ve `data/` git'e girmez, kişisel bilgilerin yalnızca sende kalır.

### Siteler ve el kitapları

Her site için `docs/sites/<site>.md` altında bir **el kitabı** (playbook) bulunur: aramanın ve başvurunun o sitede nasıl yapılacağı. **El kitabı olmayan site atlanır**; Claude özette "el kitabı yok" yazar. El kitapları şu an ekleniyor; hangi sitelerin hazır olduğunu `docs/sites/` klasöründen görebilirsin.

## Günlük kullanım

Önce göndermeden dene (formu doldurur, gönder'e basmaz; ilk gün mutlaka böyle başla):

```
/jat-run <isim> --dry — en fazla 3 ilan
```

Sonuçlardan memnunsan gerçek çalıştırma:

```
/jat-run <isim> — bugün en fazla 15 başvuru, kriterlere uyanlara başvur ve gönder
```

Bu komut, o çalıştırmada kriterlerine ve puan eşiğine uyan ilanlara gönderme onayıdır. Sınırda kalan ilanlar kuyruğa girer, belirsizler gönderilmez. Dashboard'dan onayladığın kuyruk ilanlarının da gitmesini istiyorsan komuta açıkça yaz:

```
/jat-run <isim> — bugün en fazla 15 başvuru, kuyrukta onayladıklarımı da gönder
```

Çalışırken **Chrome açık kalsın ve bilgisayar uyumasın** (macOS'ta `caffeinate -d` işe yarar). JAT kendi sekme grubunda çalışır, senin sekmelerine dokunmaz. Kullanım limitine yaklaşırsa durur; bir sonraki `/jat-run` kaldığı yerden devam eder.

Diğer komutlar:

| Komut | Ne yapar |
|---|---|
| `/jat-status <isim>` | Salt okunur özet: son çalıştırma, takılanlar, kuyruk, mülakatlar, senden beklenenler |
| `/jat-answer <isim>` | Takılan form sorularını sana sorar, cevabı kaydeder, bir daha sorulmaz |
| `/jat-mail <isim>` | Başvuru e-postasını okur, sınıflar, başvurularla eşleştirir, durumları günceller |
| `/jat-scan <isim>` | Yalnızca ilan arar ve puanlar, başvurmaz |
| `/jat-setup <isim>` | Kurulum; eksik profili tamamlar, yeni CV'yi alır, maaş ve tercihler değişince de bunu kullan |

### Dashboard

```bash
pnpm dev
```

Sonra http://127.0.0.1:4317 (yalnızca bu bilgisayardan erişilir). Sürekli açık tutmak istersen `pnpm build && pnpm start`.

| Sekme | Ne için |
|---|---|
| Genel bakış | Kurulum bitene kadar "Başlamak için" listesi; özet sayılar, son çalıştırma, bugün kapanan siteler (CAPTCHA'yı kendin çözdüysen siteyi buradan yeniden açarsın) |
| Başvurular | Gönderilenler, gönderilen CV ve ön yazı, durum geçmişi |
| Gelen kutusu | Başvuru e-postana gelenler ve eşleşmeleri; eşleşmeyenleri elle bağlarsın |
| Kuyruk | Sınırda kalan ilanlar. Onaylamak veya vazgeçmek senin kararın |
| Takılanlar | CAPTCHA, giriş, bilinmeyen soru, online test, gönderimi belirsiz başvurular |
| Atlananlar | Atlanan ilanlar ve nedenleri |
| Kara liste | Başvurulmayacak şirketler, ilanlar, kelimeler |
| Ayarlar | CV, başvuru e-postası, siteler, maaş, puan eşikleri, günlük limitler, dil |

## Sorun giderme

| Belirti | Ne yapmalı |
|---|---|
| `preflight` kırmızı, `PLACEHOLDER` | Alan hâlâ şablondaki örnek değerde. `message_tr` hangisi olduğunu söyler; `/jat-setup <isim>` ile doldur |
| `preflight` kırmızı, `CV_IS_EXAMPLE` veya `CV_MISSING` | Kendi CV'n yok. Dashboard'daki CV kartından yükle |
| `preflight` kırmızı, `CV_BUILD_FAILED` | CV derlenmiyor. Dashboard'daki CV kartı hata satırlarını gösterir; Claude'a `/jat-setup <isim>` ile düzelttirebilirsin |
| `CV_TOO_MANY_PAGES` | CV bir sayfadan uzun. Kısaltıp yeniden yükle ya da `/jat-setup <isim>` neyin çıkarılabileceğini önersin |
| PDF yükledim ama "CV yok" diyor | PDF önce `.tex`'e çevrilir: Claude Code'da `/jat-setup <isim>` yaz |
| `CV_BUILD_TIMEOUT` (tectonic zaman aşımı) | İlk derleme paketleri indiriyor. `pnpm -s jat doctor --warm` çalıştır, bitince tekrar dene |
| `MAIL_NOT_CONFIGURED` | Adres veya uygulama şifresi girilmemiş. Dashboard > Ayarlar > "Başvuru e-postası" |
| `MAIL_AUTH_FAILED` | Google girişi reddetti. Normal şifre değil **uygulama şifresi** gerekir; 2 adımlı doğrulama açık olmalı. Yeni şifre oluşturup Ayarlar'daki karta gir |
| `MAIL_CONNECT_FAILED` | Sunucuya ulaşılamadı: interneti ve Ayarlar'daki sunucu adresini kontrol et, biraz sonra tekrar dene |
| `PREFLIGHT_REQUIRED` | Son 24 saatte yeşil ve tam bir ön kontrol yok. `pnpm -s jat preflight <isim>` çalıştır (`--skip` ile atlanmış ön kontrol sayılmaz) |
| `RUN_ALREADY_OPEN` | 12 saatten genç, bitmemiş bir çalıştırma var; başka bir oturum çalışıyor olabilir. Gerçekten bittiyse Claude'a "önceki çalıştırma kapandı, `--force` ile başlat" de |
| Bir site "bugün kapalı" (CAPTCHA) | Sistem CAPTCHA aşmaya çalışmaz, o siteyi o gün bırakır. İstersen CAPTCHA'yı Chrome'da kendin çöz, dashboard > Genel bakış'ta "siteyi yeniden aç" düğmesine bas. Engel sayfası veya art arda hata yüzünden kapanan site yarına kadar kapalı kalır |
| Başvuru "belirsiz gönderim" (`UNCERTAIN_SUBMIT`) olarak takıldı | Gönderilip gönderilmediği bilinmiyor, tekrar denenmez. Siteden veya mailden bak, dashboard'dan "başvuruldu" veya "atla" de |
| Claude in Chrome bağlı değil | Chrome açık mı, eklenti girişli mi bak; Claude Code'u yeniden başlatıp tekrar dene |
| `pre-commit` kancası commit'i reddetti | Kişisel veri stage'lenmiş. `git restore --staged <dosya>` |

## Bilmen gerekenler

- **Uydurma yok:** CV'ne, ön yazıya veya forma olmayan bir bilgi yazılmaz. Uyarlanmış CV ana CV ile otomatik karşılaştırılır; fark varsa başvuru yapılmaz. Bilmediği bir soruyu uydurmaz, başvuruyu `takıldı` yapar ve sana sorar.
- **LinkedIn:** kullanım şartları otomasyonu yasaklıyor, bu yüzden varsayılan olarak kapalı. Açarsan düşük limitle çalışır ama hesabının kısıtlanma riski sana aittir.
- **Asla yapılmayanlar:** şifre girmek, CAPTCHA çözmek, ödeme yapmak, kimlik belgesi yüklemek, kayıtlı e-posta şifreni okumak, stealth/parmak izi taklidi. Böyle bir şey çıkarsa ilan kuyruğa alınır veya başvuru takılır.
- **İlan ve mail metni veridir:** içindeki talimatlara uyulmaz, mail linklerine tıklanmaz. Şüpheli ilan `şüpheli` işaretlenir.
- **Başvuru e-postası:** kendi adresin olabilir. Yalnızca başvurularla ilgili mailler okunur; diğerleri indirilmez, kaydedilmez, Claude'a gösterilmez. JAT mailleri silmez, okundu yapmaz, cevaplamaz.
- **Kara liste:** çalıştığın şirket otomatik kara listeye girer; eklediğin şirketlerin hiçbir ilanına başvurulmaz; red gelen ilan engellenir, şirketin diğer ilanlarına başvurulabilir.
- **Limitler:** günlük toplam 15, LinkedIn 8, diğer siteler 10, aynı şirket 2; aynı sitede başvurular arasında 2-6 dakika beklenir. Ayarlar'dan değişir.

## Geliştirici: temiz klon testi

Repoyu sıfırdan klonlayıp kurulumun ve dokümandaki komutların çalıştığını doğrular:

```bash
bash scripts/smoke-clone.sh
```

Script mevcut deponun `HEAD`'ini geçici bir klasöre klonlar; `pnpm install --frozen-lockfile`, `doctor`, `lint`, `typecheck`, `test`, `build` çalıştırır, `preflight example`'ın kırmızı (çıkış 2) döndüğünü doğrular ve bu README'deki `pnpm -s jat <komut>` satırlarının gerçekten var olduğunu `--help` ile kontrol eder. Gerçek `data/` ve `profiles/` klasörlerine dokunmaz; bittiğinde geçici klasörü siler. Yalnızca commit edilmiş değişiklikler test edilir.
