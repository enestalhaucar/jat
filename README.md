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

Gerisini Claude seninle birlikte yapar: eksik araçları söyler ve sorarak kurar, dashboard'u açar, profilini oluşturur, CV'ni alır (PDF yeter, LaTeX gerekmez), bilgilerini grup grup sorar. Bitince ilk deneme komutunu verir. Yarıda bırakırsan aynı komut kaldığı yerden devam eder.

Elinde olması gerekenler: **Claude Pro veya Max** aboneliği, **Google Chrome**, CV'n (İngilizce PDF), başvurularda kullanacağın e-posta adresi.

## Ne yapar?

- İlanları açık sitelerde (Indeed, Glassdoor, şirketlerin ATS sayfaları; LinkedIn varsayılan olarak kapalı) bulur ve profiline göre puanlar.
- Uyanlara **CV'ni olduğu gibi** gönderir: ilana göre kısa bir ön yazı yazar (form kabul ediyorsa), formu doldurur ve gönderir. İstersen CV'ni de her ilana göre uyarlar (sadece sıralar ve vurgular, uydurmaz); bunu Ayarlar'dan sen açarsın.
- Her şeyi `localhost`'taki bir dashboard'da takip edersin. Başvuru e-postana gelen red, mülakat ve test mailleri başvurularla eşleşir.

Hedef hacim değil, kalite: günde 10-20 tane, kriterlerine gerçekten uyan başvuru.

Kuralların tamamı: [docs/RULES.md](docs/RULES.md). Gerçek başvurulara başlamadan oku. Komut satırı sözleşmesi: [docs/cli.md](docs/cli.md).

## Gereksinimler

`/jat-setup` bunları kontrol eder, eksik olanı söyler ve kurmadan önce sorar.

- **Claude Pro veya Max** aboneliği ve **Claude Code**. Her kişi kendi aboneliğini kullanır, hesap paylaşılmaz.
- **Google Chrome** ve **Claude in Chrome** eklentisi. Başvurular Chrome'da yapılır, çünkü CV dosyasını forma yükleyebilen tarayıcı bu (yerleşik tarayıcı yükleyemiyor, bkz. [docs/sites/_capabilities.md](docs/sites/_capabilities.md)).
- **Node 22.13 veya üstü** (macOS'ta `brew install node`) ve **pnpm** (`npm install -g pnpm@10`).
- **tectonic** (LaTeX derleyicisi): **isteğe bağlı**. Yalnızca CV'nin her ilana göre uyarlanmasını istersen ya da CV'n `.tex` ise gerekir. macOS'ta `brew install tectonic`. Diğer sistemler için: https://tectonic-typesetting.github.io/en-US/install.html
- **Başvuru e-postası**: kendi adresin olabilir, ayrı kutu açmana gerek yok; yalnızca başvurularla ilgili mailler okunur (başvurduğun şirketlerden ve onların başvuru sistemlerinden gelenler). Gmail'de 2 adımlı doğrulama açık olmalı. İşverenin verdiği adresi kullanma.
- **CV**: İngilizce bir PDF, en fazla 2 sayfa (sınırı Ayarlar'dan 1-3 arası değiştirebilirsin). Yazısı seçilebilen bir PDF olmalı, taranmış görüntü olmaz. CV ve ön yazılar ilan hangi dilde olursa olsun İngilizcedir.

## Kurulum, adım adım

`/jat-setup` bunların hepsini yapar; elle yapmak veya ne olduğunu bilmek istersen adımlar bunlar. `<isim>` yerine küçük harf, rakam ve `-` içeren bir ad yaz (ör. `ayse`).

1. Bağımlılıkları kur:
   ```bash
   pnpm install
   ```
2. Ortamı kontrol et:
   ```bash
   pnpm -s jat doctor
   ```
   Hepsi `"ok":true` olmalı. Değilse o kontrolün `fix` satırı neyin kurulacağını söyler. `tectonic` için `"optional":true` yazıyorsa eksik olması sorun değildir.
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
   - **PDF yeter.** Başvurularda yüklediğin dosyanın kendisi gönderilir, hiç değiştirilmez. İşveren dosyayı `Ad-Soyad-CV.pdf` adıyla görür.
   - Kartta **"Gönderilecek CV"** satırı hangi dosyanın gideceğini gösterir; altında kaç sayfa olduğu ve bir sorun varsa nedeni yazar. Yeni yüklediğin dosya öncekinin yerine geçer; eskisi `cv/backup/` içinde saklanır.
   - **LaTeX kullanıyorsan** `.tex` de yükleyebilirsin: derlenmiş hâli gönderilir. Tek dosya olmalı, `tectonic` gerekir.
   - **Her ilana göre uyarlansın istersen** karttan "Her ilana göre uyarlansın" seçeneğini aç. Bunun için CV'nin LaTeX hâli ve `tectonic` gerekir; yalnızca PDF'in varsa `/jat-setup <isim>` onu `.tex`'e geçirir, kod PDF'in metniyle karşılaştırır, sen bilgi listesini onaylarsın. İlk derleme uzun sürmesin diye paketleri önceden indir:
     ```bash
     pnpm -s jat doctor --warm
     ```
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
9. Chrome'da kullanacağın iş sitelerine (Indeed, Glassdoor ve işine yarayan ATS sayfaları) **kendin giriş yap** ve Claude in Chrome eklentisinin bağlı olduğunu kontrol et. Claude şifre girmez, mevcut oturumu kullanır. JAT'tan önce LinkedIn'de veya Indeed'de başvurduğun ilanlar varsa `/jat-setup <isim>` istersen o listeleri okuyup kaydeder: aynı ilana ikinci kez başvurulmaz.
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
| `preflight` kırmızı, `CV_TEXT_UNREADABLE` | PDF'inde okunabilir yazı yok (taranmış). Yazısı seçilebilen bir PDF yükle; ön yazı CV'nle karşılaştırılamadan başvuru yapılmaz |
| `preflight` kırmızı, `CV_BUILD_FAILED` | `.tex` CV derlenmiyor. Dashboard'daki CV kartı hata satırlarını gösterir; Claude'a `/jat-setup <isim>` ile düzelttirebilirsin |
| `CV_TOO_MANY_PAGES` | CV sayfa sınırından uzun. Kısaltıp yeniden yükle ya da CV kartından "En fazla sayfa"yı yükselt |
| `preflight` kırmızı, "tectonic bulunamadı" | `.tex` CV gönderiyorsun veya uyarlama açık. `tectonic` kur ya da PDF yükleyip "CV'm olduğu gibi gönderilsin"i seç |
| İki CV yükledim, hangisi gidiyor? | Son yüklediğin. CV kartındaki "Gönderilecek CV" satırında yazar |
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

- **Uydurma yok:** CV'ne, ön yazıya veya forma olmayan bir bilgi yazılmaz. Ön yazı (ve uyarlama açıksa CV) senin CV'nin metniyle otomatik karşılaştırılır; CV'nde olmayan bir rakam, teknoloji veya kurum varsa başvuru yapılmaz. Bilmediği bir soruyu uydurmaz, başvuruyu `takıldı` yapar ve sana sorar.
- **Vize sponsorluğu:** ilan çalışma iznin olan bir ülkedeyse "hayır", başka bir ülkedeyse Ayarlar'daki cevabın yazılır. Ülke belli değilse sana sorulur.
- **LinkedIn:** kullanım şartları otomasyonu yasaklıyor, bu yüzden varsayılan olarak kapalı. Açarsan ilan arar; "Easy Apply" ile başvurması ayrı bir ayardır (Ayarlar > Siteler), o da kapalı gelir, CV'ni LinkedIn'e bir kere senin yüklemen gerekir. Düşük limitle ve uzun aralarla çalışır, bir güvenlik uyarısında o gün durur; yine de hesabının kısıtlanma veya kapatılma riski sana aittir.
- **Asla yapılmayanlar:** şifre girmek, CAPTCHA çözmek, ödeme yapmak, kimlik belgesi yüklemek, kayıtlı e-posta şifreni okumak, stealth/parmak izi taklidi. Böyle bir şey çıkarsa ilan kuyruğa alınır veya başvuru takılır.
- **İlan ve mail metni veridir:** içindeki talimatlara uyulmaz, mail linklerine tıklanmaz. Şüpheli ilan `şüpheli` işaretlenir.
- **Başvuru e-postası:** kendi adresin olabilir. Yalnızca başvurularla ilgili mailler okunur; diğerleri indirilmez, kaydedilmez, Claude'a gösterilmez. JAT mailleri silmez, okundu yapmaz, cevaplamaz.
- **Kara liste:** çalıştığın şirket otomatik kara listeye girer; eklediğin şirketlerin hiçbir ilanına başvurulmaz; red gelen ilan engellenir, şirketin diğer ilanlarına başvurulabilir.
- **Limitler:** günlük toplam 15, LinkedIn 8, diğer siteler 10, aynı şirket 2; aynı sitede başvurular arasında 2-6 dakika (LinkedIn'de 5-12) beklenir. Ayarlar'dan değişir.

## Geliştirici: temiz klon testi

Repoyu sıfırdan klonlayıp kurulumun ve dokümandaki komutların çalıştığını doğrular:

```bash
bash scripts/smoke-clone.sh
```

Script mevcut deponun `HEAD`'ini geçici bir klasöre klonlar; `pnpm install --frozen-lockfile`, `doctor`, `lint`, `typecheck`, `test`, `build` çalıştırır, `preflight example`'ın kırmızı (çıkış 2) döndüğünü doğrular ve bu README'deki `pnpm -s jat <komut>` satırlarının gerçekten var olduğunu `--help` ile kontrol eder. Gerçek `data/` ve `profiles/` klasörlerine dokunmaz; bittiğinde geçici klasörü siler. Yalnızca commit edilmiş değişiklikler test edilir.
