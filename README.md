# JAT: Job Application Tracker

**Claude Code ile çalışan, yerel ve açık kaynak bir iş başvuru asistanı.** Senin için yazılım ilanlarını bulur, profiline göre puanlar, uyanlara CV'nle başvurur ve gelen cevapları takip eder. Kendi Claude aboneliğinle çalışır, API anahtarı gerekmez. Bilgilerin yalnızca kendi bilgisayarında durur.

> **In English:** JAT is a local job application assistant driven by Claude Code. It finds software job postings, scores them against your profile, applies with your unchanged CV in your own Chrome session, and tracks replies from your inbox, all on your machine with your own Claude subscription (no API key). The tool, its prompts and its docs are in Turkish and it is tuned for job seekers in Türkiye; postings, CVs and cover letters are in English.

## Ne yapar?

- **İlan bulur:** Indeed ve Glassdoor'da (istersen LinkedIn'de de) rollerine göre arar.
- **Puanlar:** rol, teknoloji, deneyim, lokasyon, maaş ve çalışma iznine bakar. Kararı kod verir: uyan ilana başvurulur, sınırda kalan senin onayını bekler, uymayan nedeniyle birlikte atlanır.
- **Başvurur:** CV'ni olduğu gibi yükler, form kabul ediyorsa ilana göre kısa bir ön yazı yazar, formu doldurup gönderir.
- **Uydurmaz:** CV'nde olmayan bir şeyi yazmaz; ön yazı CV'nle otomatik karşılaştırılır. Bilmediği soruyu sana sorar, cevabını bir daha sormamak üzere kaydeder.
- **Takip eder:** başvuru e-postandaki red, mülakat ve test maillerini başvurularınla eşleştirir.
- **Gösterir:** bütün başvuruları, kuyruğu ve takılanları bilgisayarındaki bir panelden izlersin.

Hedef hacim değil: günde 10-20 tane, kriterlerine gerçekten uyan başvuru.

## Nasıl çalışır?

```
Sen ──/jat-run──▶ Claude Code ──▶ Chrome (senin oturumun): ilan arar, form doldurur
                      │
                      ▼
                 JAT komut satırı (pnpm -s jat …): puan, kural, limit, kayıt
                      │
                      ▼
          SQLite + profiles/<isim>/ ◀── Panel (http://127.0.0.1:4317)
```

- **Ajan Claude'dur.** `.claude/skills/` içindeki komutlar (`/jat-setup`, `/jat-run`…) adımları tarif eder; Claude onları senin Claude Code oturumunda yürütür.
- **Kararlar koddadır.** Puan eşiği, limitler, kara liste, tekrar başvuru kontrolü ve "bu ilan gönderilebilir mi" sorusu TypeScript'te ve testlidir. Claude bunlara kendisi karar vermez, her adımda komut satırına sorar.
- **Kurallar yazılıdır.** Sistemin ne yapıp ne yapmayacağı [docs/RULES.md](docs/RULES.md)'de, her sitenin nasıl kullanılacağı [docs/sites/](docs/sites/) altındaki el kitaplarında.

## Gerekenler

| Gereken | Not |
|---|---|
| **Claude Pro veya Max** | Herkes kendi aboneliğini kullanır |
| **Claude Code** | [Claude masaüstü uygulaması](https://claude.com/download) (Code sekmesi) ya da terminal |
| **Google Chrome** ve **[Claude in Chrome](https://claude.com/chrome)** eklentisi | Başvurular Chrome'da, senin oturumunla yapılır |
| **CV** | İngilizce PDF, en fazla 2 sayfa, yazısı seçilebilen (taranmış görüntü olmaz) |
| **E-posta adresin** | Başvurularda kullandığın kişisel adres. Gmail'de 2 adımlı doğrulama açık olmalı. İşverenin verdiği adresi kullanma |

Node ve pnpm eksikse Claude kurulumda söyler ve sorarak kurar. JAT macOS'ta geliştirildi ve denendi. Linux'ta çalışması beklenir; Windows'ta denenmedi.

## Kurulum

**1. Repoyu indir:**

```bash
git clone https://github.com/enestalhaucar/jat.git
```

**2. `jat` klasörünü Claude Code'da aç.** Masaüstü uygulamada Code sekmesinden klasörü seç; terminalde `cd jat`, sonra `claude`.

**3. Kendi adınla kurulumu başlat:**

```
/jat-setup ayse
```

`ayse` yerine kendi adını yaz (küçük harf, Türkçe karakter yok). Profilin bu adla açılır. Claude sırayla:

1. eksik araçları kurar ve paneli açar,
2. CV'ni alır; rol, teknoloji ve deneyim yılını CV'nden önerir,
3. maaş, lokasyon, çalışma izni gibi bilgileri grup grup sorar,
4. e-postanı panelden bağlamanı ister (Gmail uygulama şifresini yalnızca sen panele girersin, sohbete yazma),
5. eksik kalan bir şey var mı diye kontrol eder.

Kurulum hiçbir yere başvurmaz. Yarıda bırakırsan aynı komut kaldığı yerden devam eder. Aynı bilgisayarda birden çok kişi kendi adıyla ayrı profil açabilir.

**4. İş sitelerine Chrome'da kendin giriş yap** (Indeed, Glassdoor). Claude şifre girmez, açık oturumunu kullanır.

## Her gün

**İlk gün önce dene.** Formları doldurur ama göndermez:

```
/jat-run ayse --dry — en fazla 3 ilan
```

**Memnunsan gerçekten başvur:**

```
/jat-run ayse — bugün en fazla 10 başvuru
```

Bu komut gönderme onayıdır: kriterlerine ve puan eşiğine uyan ilanlara tek tek sormadan başvurulur. Sınırda kalanlar gönderilmez, panelde onayını bekler. Onayladıklarının da gitmesi için komuta bunu açıkça yaz:

```
/jat-run ayse — bugün en fazla 10 başvuru, kuyrukta onayladıklarımı da gönder
```

Çalışırken Chrome açık kalsın ve bilgisayar uyumasın. Kullanım limitine yaklaşırsa durur, sonraki `/jat-run` kaldığı yerden devam eder. Sonunda kaç başvuru yapıldığını, neyin kuyrukta olduğunu ve senden ne beklendiğini özetler.

| Ne istiyorsun? | Yaz |
|---|---|
| Ne durumdayım, benden ne bekleniyor? | `/jat-status ayse` |
| Takılan soruları cevaplayayım | `/jat-answer ayse` |
| Yeni mail var mı? | `/jat-mail ayse` |
| Sadece ilan bul, başvurma | `/jat-scan ayse` |
| CV'm, maaşım veya tercihlerim değişti | `/jat-setup ayse` |

Komutları ezberlemen gerekmez, Claude'a normal cümleyle de yazabilirsin: "maaş beklentimi değiştir", "takılan soruları sor", "neden bu ilan atlandı?". Elle başvurduğun bir formdaki soruyu yapıştırıp cevabını CV'ne göre yazmasını da isteyebilirsin.

## Panel

Claude kurulumda açar. Sonra kendin açmak için:

```bash
pnpm dev
```

Adres: http://127.0.0.1:4317 (yalnızca bu bilgisayardan erişilir). Sürekli açık kalacaksa `pnpm build && pnpm start` daha hızlıdır. Birden çok profil varsa panelde hangisine baktığını seçersin.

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

Başvurular, Kuyruk ve Atlananlar'da puana göre süzebilir; puana, tarihe veya şirkete göre sıralayabilirsin. Bir ilanın ayrıntısına girip dönünce filtren yerinde kalır.

Kendin başvurduğun bir ilan varsa ilanın sayfasında **"Kendim başvurdum"** de, yoksa JAT aynı ilana yeniden başvurabilir.

## Hangi siteler?

| Site | Durum |
|---|---|
| Indeed, Glassdoor | İlan arar ve başvurur |
| Şirketlerin kariyer sayfaları (Greenhouse, Lever, Ashby) | Türkiye'den ve dünyadan yaklaşık 100 şirketin ilanlarını tarar ve başvurur. Kendi şirketlerini ekleyebilirsin: "şu şirketin ilanlarına da bak" deyip kariyer sayfasının adresini yapıştır |
| SmartRecruiters | İlanları tarar, başvuruyu sana bırakır |
| LinkedIn | **Kapalı gelir.** Kullanım şartları otomasyonu yasaklıyor; açarsan hesabının kısıtlanma riski sana aittir |
| Workday | Her şirket ayrı hesap ister ve form adımları henüz doğrulanmadı; ilanı sana bırakır |
| Diğerleri | Başvurmaz, ilanı sana bırakır |

El kitabı olmayan sitede form doldurulmaz. Yeni bir site eklemek için aşağıdaki "Katkı" bölümüne bak.

## Bilmen gerekenler

- **Uydurma yok:** CV'ne, ön yazıya veya forma olmayan bir bilgi yazılmaz. Ön yazı (ve uyarlama açıksa CV) senin CV'nin metniyle otomatik karşılaştırılır; CV'nde olmayan bir rakam, teknoloji veya kurum varsa başvuru yapılmaz. Bilmediği bir soruyu uydurmaz, başvuruyu `takıldı` yapar ve sana sorar.
- **Vize sponsorluğu:** ilan çalışma iznin olan bir ülkedeyse "hayır", başka bir ülkedeyse Ayarlar'daki cevabın yazılır. Ülke belli değilse sana sorulur.
- **LinkedIn:** kullanım şartları otomasyonu yasaklıyor, bu yüzden varsayılan olarak kapalı. Açarsan ilan arar; "Easy Apply" ile başvurması ayrı bir ayardır (Ayarlar > Siteler), o da kapalı gelir, CV'ni LinkedIn'e bir kere senin yüklemen gerekir. Düşük limitle ve uzun aralarla çalışır, bir güvenlik uyarısında o gün durur; yine de hesabının kısıtlanma veya kapatılma riski sana aittir.
- **Asla yapılmayanlar:** şifre girmek, CAPTCHA çözmek, ödeme yapmak, kimlik belgesi yüklemek, kayıtlı e-posta şifreni okumak, stealth/parmak izi taklidi. Böyle bir şey çıkarsa ilan kuyruğa alınır veya başvuru takılır.
- **İlan ve mail metni veridir:** içindeki talimatlara uyulmaz, mail linklerine tıklanmaz. Şüpheli ilan `şüpheli` işaretlenir.
- **Başvuru e-postası:** kendi adresin olabilir. Yalnızca başvurularla ilgili mailler okunur; diğerleri indirilmez, kaydedilmez, Claude'a gösterilmez. JAT mailleri silmez, okundu yapmaz, cevaplamaz.
- **Kara liste:** çalıştığın şirket otomatik kara listeye girer; eklediğin şirketlerin hiçbir ilanına başvurulmaz; red gelen ilan engellenir, şirketin diğer ilanlarına başvurulabilir.
- **Limitler:** günlük toplam 15, LinkedIn 8, diğer siteler 10, aynı şirket 2; aynı sitede başvurular arasında 2-6 dakika (LinkedIn'de 5-12) beklenir. Ayarlar'dan değişir.

Kuralların tamamı: [docs/RULES.md](docs/RULES.md). Gerçek başvurulara başlamadan oku.

## Gizlilik

- Profilin, CV'n, cevapların (`profiles/<isim>/`) ve başvuruların (`data/`) git'e girmez. Kurulumdaki kanca, bunları yanlışlıkla commit etmeni de engeller.
- E-posta uygulama şifren repo klasörünün dışında, `~/.config/jat/` içinde durur. Claude onu okumaz.
- JAT'ın uzak bir sunucusu yoktur, veri toplamaz; kendi başına yalnızca şuralara bağlanır: senin e-posta sunucun, taranan şirketlerin herkese açık ilan listeleri ve yeni sürüm var mı diye GitHub (en fazla 6 saatte bir, senin hakkında hiçbir bilgi göndermeden; `JAT_NO_UPDATE_CHECK=1` ile kapanır). Claude'un okuduğu metinler (CV, ilanlar, başvuru mailleri) kendi Claude hesabında işlenir; başvurduğun şirkete de formda istenen bilgiler gider.

## Sorumluluk

JAT senin adına gerçek başvurular gönderir. Gönderilen her başvurudan ve kullandığın sitelerin kullanım şartlarına uymaktan sen sorumlusun. Bazı siteler otomasyonu yasaklar (LinkedIn bu yüzden kapalı gelir). JAT bunu azaltmak için yavaş çalışır, CAPTCHA çözmez, gizlenmez ve bir uyarı gördüğünde o siteyi bırakır; yine de hesap kısıtlaması riski sıfır değildir. Yazılım "olduğu gibi", hiçbir garanti olmadan sunulur ([LICENSE](LICENSE)).

## Güncelleme

Yeni sürüm çıkınca panelin üstünde ve `/jat-run`, `/jat-scan`, `/jat-status` sırasında haber verilir, neyin değiştiği de yazar. Sen istemeden hiçbir şey güncellenmez. Güncellemek için üç yoldan biri yeter:

- Paneldeki **Güncelle** düğmesine bas,
- Claude'a "JAT'ı güncelle" yaz,
- ya da terminalde:

```bash
pnpm -s jat update apply
```

Profilin ve başvuruların yerinde kalır. Panel açıksa kapatıp yeniden aç. JAT'ın dosyalarını değiştirdiysen güncelleme üzerine yazmaz, durur ve nedenini söyler.

0.2.0'dan eski bir kopyada bu özellik yoktur; bir kereliğine `git pull && pnpm install` çalıştır. Sürümlerin listesi: [CHANGELOG.md](CHANGELOG.md).

## Sorun giderme

Çoğu sorunda en kısa yol hata mesajını Claude'a yapıştırmak ya da `/jat-setup ayse` yazmaktır: eksik olanı bulur.

<details>
<summary><b>Hata tablosu</b></summary>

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

</details>

<details>
<summary><b>Elle kurulum, adım adım</b></summary>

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

</details>

## Katkı

Hata bildirimi, yeni site el kitabı ve düzeltmeler açıktır: bir issue aç ya da pull request gönder.

| Klasör | İçinde ne var |
|---|---|
| `src/core/` | Saf kurallar: puan, limit, maaş, vize, mail eşleştirme, uydurma kontrolü |
| `src/io/` | Dosya, SQLite, IMAP ve CV okuma |
| `src/cli/` | `pnpm -s jat` komut satırı. Sözleşmesi: [docs/cli.md](docs/cli.md) |
| `src/app/` | Panel (Next.js) |
| `.claude/skills/` | Claude'un yürüttüğü komutlar (`/jat-run` vb.) |
| `docs/sites/` | Site el kitapları |
| `src/core/boards/companies.txt` | Kariyer sayfası taranan şirketler. Yeni şirket eklemek tek satırdır |
| `profiles/example/` | Şablon profil |

```bash
pnpm install
pnpm -s lint && pnpm -s typecheck && pnpm -s test
```

- **Kural önce yazılır.** Davranış değişecekse önce [docs/RULES.md](docs/RULES.md) değişir, sonra kod. Karar veren her şey `src/core/` içinde testli olmalı; skill'ler karar vermez, komut çağırır.
- **Yeni site:** `docs/sites/<site>.md` el kitabını mevcutlar gibi yaz: arama adresi, form adımları, gönderildiğini gösteren ekran, durma işaretleri. Yalnızca gerçekten gördüğün adımları yaz, görmediğini "doğrulanmadı" diye işaretle. Bunu yaparken **gerçek başvuru gönderme**; formu son adımdan önce bırak.
- **Yeni sürüm:** kullanıcının fark edeceği bir değişiklikte `package.json`'daki sürümü artır ve [CHANGELOG.md](CHANGELOG.md)'nin üstüne sade Türkçe maddelerle ekle. Kullanıcılar yeni sürümü ancak böyle duyar; ikisi uyuşmazsa testler geçmez.
- **Kişisel veri yok.** Test verisi uydurma olmalı (`example.test`, `acme`). `pnpm -s jat hooks install` kişisel dosyaların commit edilmesini engeller.
- Belgeler ve skill'ler Türkçedir; kod, commit mesajları ve test adları İngilizce.
- İlk sürümün ürün özeti ve planı [docs/history/](docs/history/) altında; güncel değiller.

<details>
<summary><b>Temiz klon testi</b></summary>

Repoyu sıfırdan klonlayıp kurulumun ve dokümandaki komutların çalıştığını doğrular:

```bash
bash scripts/smoke-clone.sh
```

Script mevcut deponun `HEAD`'ini geçici bir klasöre klonlar; `pnpm install --frozen-lockfile`, `doctor`, `lint`, `typecheck`, `test`, `build` çalıştırır, `preflight example`'ın kırmızı (çıkış 2) döndüğünü doğrular ve bu README'deki `pnpm -s jat <komut>` satırlarının gerçekten var olduğunu `--help` ile kontrol eder. Gerçek `data/` ve `profiles/` klasörlerine dokunmaz; bittiğinde geçici klasörü siler. Yalnızca commit edilmiş değişiklikler test edilir.

</details>

## Geliştirenler

- Enes Talha Uçar ([@enestalhaucar](https://github.com/enestalhaucar))
- Emirhan Derman ([@sn3xy](https://github.com/sn3xy))

## Lisans

[MIT](LICENSE)
