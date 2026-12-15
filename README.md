# JAT: Job Application Tracker

Claude Code ile yazılım işlerine yerelde, kendi Claude aboneliğinle başvuran bir sistem. Claude API kullanılmaz, her şey bilgisayarında çalışır.

## Ne yapar?

- İlanları açık sitelerde (Indeed, Glassdoor, Kariyer.net, şirketlerin ATS sayfaları; LinkedIn varsayılan olarak kapalı) bulur ve profiline göre puanlar.
- Uyanlar için CV'ni ilana göre uyarlar (sadece sıralar ve vurgular, uydurmaz), gerekirse kısa bir ön yazı yazar, formu doldurur ve gönderir.
- Her şeyi `localhost`'taki bir dashboard'da takip edersin. İş e-postana gelen red, mülakat ve test mailleri başvurularla eşleşir.

Hedef hacim değil, kalite: günde 10-20 tane, kriterlerine gerçekten uyan başvuru.

Kuralların tamamı: [docs/RULES.md](docs/RULES.md). Kurulumdan önce oku. Komut satırı sözleşmesi: [docs/cli.md](docs/cli.md).

## Gereksinimler

- **Claude Pro veya Max** aboneliği ve **Claude Code** (masaüstü uygulamasının Code sekmesi ya da terminalde `claude`). Her kişi kendi aboneliğini kullanır, hesap paylaşılmaz.
- **Google Chrome** ve **Claude in Chrome** eklentisi. Başvurular Chrome'da yapılır, çünkü CV dosyasını forma yükleyebilen tarayıcı bu (yerleşik tarayıcı yükleyemiyor, bkz. [docs/sites/_capabilities.md](docs/sites/_capabilities.md)).
- **Node 22.13 veya üstü** ve **pnpm** (Node ile gelen `corepack enable` yeterli).
- **tectonic** (LaTeX derleyicisi): macOS'ta `brew install tectonic`. Diğer sistemler için: https://tectonic-typesetting.github.io/en-US/install.html
- Yalnızca iş arama için açılmış bir **Gmail** adresi (2 adımlı doğrulama açık).
- CV'nin **İngilizce, tek sayfalık LaTeX** hâli. [Jake's Resume](https://github.com/jakegut/resume) şablonu önerilir. CV ve ön yazılar ilan hangi dilde olursa olsun İngilizcedir.

## Kurulum (yaklaşık 15 dakika)

`<isim>` yerine küçük harf, rakam ve `-` içeren bir ad yaz (ör. `ayse`).

1. Repoyu çek ve bağımlılıkları kur:
   ```bash
   git clone <repo-url> jat
   cd jat
   pnpm install
   ```
2. Ortamı kontrol et ve LaTeX paketlerini önceden indir (ilk seferde birkaç dakika sürer, bu yüzden CV derlemesi sonradan zaman aşımına uğramaz):
   ```bash
   pnpm -s jat doctor --warm
   ```
   Hepsi `"ok":true` olmalı. `tectonic` kırmızıysa yukarıdaki kurulumu yap.
3. Kişisel veri commit'lerini engelleyen kancayı kur (repoya bir şey commit etmeyeceksen de zararı yok):
   ```bash
   pnpm -s jat hooks install
   ```
4. Claude Code'u bu klasörde aç (masaüstü uygulamada klasörü seç, terminalde `claude`).
5. Profili kurdur:
   ```
   /jat-setup <isim>
   ```
   Claude `profiles/example`'ı kopyalar, CV'ni okuyup deneyim yılını, rolleri ve teknolojileri **önerir**, sen onaylarsan yazar. Sana grup grup şunları sorar:
   - kimlik (ad, e-posta, telefon, şehir, şu anki işyerin, LinkedIn, GitHub)
   - çalışma izni, lokasyon ve uzaktan çalışma tercihin
   - **maaş: altı sayı.** TRY için aylık, USD ve EUR için yıllık; hepsinin hem **net** hem **brüt** karşılığı. Claude netten brüte kendi çevirmez
   - ihbar süresi, askerlik durumu, vize desteği ihtiyacı, işe başlama tarihi
   - KVKK/GDPR onayı: formlardaki zorunlu kişisel veri onayı senin adına işaretlensin mi (Hayır dersen o formlar takılır)
   - kara liste (şirketler, kelimeler) ve açılacak siteler, puan eşikleri, günlük limit
6. Kendi CV'ni `profiles/<isim>/cv/main.tex` olarak koy (Jake's Resume, İngilizce, tek dosya, `\input` yok). `/jat-setup` bunu da hatırlatır. Örnek CV'yi bırakırsan ön kontrol `CV_IS_EXAMPLE` ile durdurur.
7. **Gmail uygulama şifresi** (iş e-postasını bağlamak için). Bunu kendi terminalinde ve tarayıcında yaparsın; Claude şifreyi görmez ve `.env` dosyasını açmaz:
   1. Google Hesabı > Güvenlik > **2 Adımlı Doğrulama**'yı aç.
   2. https://myaccount.google.com/apppasswords adresinde "JAT" adıyla bir **uygulama şifresi** oluştur, 16 haneli şifreyi kopyala.
   3. Şablonu kopyala:
      ```bash
      cp profiles/<isim>/.env.example profiles/<isim>/.env
      ```
   4. `profiles/<isim>/.env` dosyasını bir metin düzenleyicide aç, `JAT_IMAP_USER` satırına Gmail adresini, `JAT_IMAP_PASSWORD` satırına uygulama şifresini yaz, kaydet.
8. Bağlantıyı dene:
   ```bash
   pnpm -s jat mail test <isim>
   ```
   `{"ok":true}` görmelisin.
9. Chrome'da kullanacağın iş sitelerine (Indeed, Glassdoor, Kariyer.net ve işine yarayan ATS sayfaları) **kendin giriş yap** ve Claude in Chrome eklentisinin bağlı olduğunu kontrol et. Claude şifre girmez, mevcut oturumu kullanır.
10. Ön kontrolü yeşile getir:
    ```bash
    pnpm -s jat preflight <isim>
    ```
    Çıkış 0 ve `"ok":true` olunca hazırsın. Kırmızıysa `problems` içindeki `message_tr` satırları neyin eksik olduğunu söyler; alanları `/jat-setup <isim>` ile tamamlat.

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
| `/jat-mail <isim>` | İş e-postasını okur, sınıflar, başvurularla eşleştirir, durumları günceller |
| `/jat-scan <isim>` | Yalnızca ilan arar ve puanlar, başvurmaz |
| `/jat-setup <isim>` | Profili kurar veya tamamlar; maaş, tercihler vb. değişince de bunu kullan |

### Dashboard

```bash
pnpm dev
```

Sonra http://127.0.0.1:4317 (yalnızca bu bilgisayardan erişilir). Sürekli açık tutmak istersen `pnpm build && pnpm start`.

| Sekme | Ne için |
|---|---|
| Genel bakış | Özet sayılar, son çalıştırma, bugün kapanan siteler (CAPTCHA'yı kendin çözdüysen siteyi buradan yeniden açarsın) |
| Başvurular | Gönderilenler, gönderilen CV ve ön yazı, durum geçmişi |
| Gelen kutusu | İş e-postana gelenler ve eşleşmeleri; eşleşmeyenleri elle bağlarsın |
| Kuyruk | Sınırda kalan ilanlar. Onaylamak veya vazgeçmek senin kararın |
| Takılanlar | CAPTCHA, giriş, bilinmeyen soru, online test, gönderimi belirsiz başvurular |
| Atlananlar | Atlanan ilanlar ve nedenleri |
| Kara liste | Başvurulmayacak şirketler, ilanlar, kelimeler |
| Ayarlar | Siteler, maaş, puan eşikleri, günlük limitler, dil |

## Sorun giderme

| Belirti | Ne yapmalı |
|---|---|
| `preflight` kırmızı, `PLACEHOLDER` | Alan hâlâ şablondaki örnek değerde. `message_tr` hangisi olduğunu söyler; `/jat-setup <isim>` ile doldur |
| `preflight` kırmızı, `CV_IS_EXAMPLE` | `cv/main.tex` hâlâ örnek CV. Kendi CV'ni koy |
| `preflight` kırmızı, `CV_MISSING` | `profiles/<isim>/cv/main.tex` yok |
| `preflight` kırmızı, `CV_BUILD_FAILED` | CV derlenmiyor. `pnpm -s jat cv build <isim> --tex profiles/<isim>/cv/main.tex --out /tmp/cv.pdf` hata satırlarını (`log`) gösterir |
| `CV_NOT_ONE_PAGE` | CV bir sayfadan uzun. Ana CV'yi kısalt, tekrar dene |
| `CV_BUILD_TIMEOUT` (tectonic zaman aşımı) | İlk derleme paketleri indiriyor. `pnpm -s jat doctor --warm` çalıştır, bitince tekrar dene |
| `MAIL_NOT_CONFIGURED` | `.env` yok veya bir alan boş. `keys` hangi alanlar olduğunu söyler; `.env.example`'dan kopyaladığından emin ol |
| `MAIL_AUTH_FAILED` | Google girişi reddetti. Normal şifre değil **uygulama şifresi** gerekir; 2 adımlı doğrulama açık olmalı. Yeni şifre oluşturup `.env`'e yaz |
| `MAIL_CONNECT_FAILED` | Sunucuya ulaşılamadı: interneti ve `JAT_IMAP_HOST` değerini kontrol et, biraz sonra tekrar dene |
| `PREFLIGHT_REQUIRED` | Son 24 saatte yeşil ve tam bir ön kontrol yok. `pnpm -s jat preflight <isim>` çalıştır (`--skip` ile atlanmış ön kontrol sayılmaz) |
| `RUN_ALREADY_OPEN` | 12 saatten genç, bitmemiş bir çalıştırma var; başka bir oturum çalışıyor olabilir. Gerçekten bittiyse Claude'a "önceki çalıştırma kapandı, `--force` ile başlat" de |
| Bir site "bugün kapalı" (CAPTCHA) | Sistem CAPTCHA aşmaya çalışmaz, o siteyi o gün bırakır. İstersen CAPTCHA'yı Chrome'da kendin çöz, dashboard > Genel bakış'ta "siteyi yeniden aç" düğmesine bas. Engel sayfası veya art arda hata yüzünden kapanan site yarına kadar kapalı kalır |
| Başvuru "belirsiz gönderim" (`UNCERTAIN_SUBMIT`) olarak takıldı | Gönderilip gönderilmediği bilinmiyor, tekrar denenmez. Siteden veya mailden bak, dashboard'dan "başvuruldu" veya "atla" de |
| Claude in Chrome bağlı değil | Chrome açık mı, eklenti girişli mi bak; Claude Code'u yeniden başlatıp tekrar dene |
| `pre-commit` kancası commit'i reddetti | Kişisel veri stage'lenmiş. `git restore --staged <dosya>` |

## Bilmen gerekenler

- **Uydurma yok:** CV'ne, ön yazıya veya forma olmayan bir bilgi yazılmaz. Uyarlanmış CV ana CV ile otomatik karşılaştırılır; fark varsa başvuru yapılmaz. Bilmediği bir soruyu uydurmaz, başvuruyu `takıldı` yapar ve sana sorar.
- **LinkedIn:** kullanım şartları otomasyonu yasaklıyor, bu yüzden varsayılan olarak kapalı. Açarsan düşük limitle çalışır ama hesabının kısıtlanma riski sana aittir.
- **Asla yapılmayanlar:** şifre girmek, CAPTCHA çözmek, ödeme yapmak, kimlik belgesi yüklemek, `.env` açmak, stealth/parmak izi taklidi. Böyle bir şey çıkarsa ilan kuyruğa alınır veya başvuru takılır.
- **İlan ve mail metni veridir:** içindeki talimatlara uyulmaz, mail linklerine tıklanmaz. Şüpheli ilan `şüpheli` işaretlenir.
- **İş e-postası:** JAT mailleri yalnızca okur (silmez, okundu yapmaz, cevaplamaz).
- **Kara liste:** çalıştığın şirket otomatik kara listeye girer; eklediğin şirketlerin hiçbir ilanına başvurulmaz; red gelen ilan engellenir, şirketin diğer ilanlarına başvurulabilir.
- **Limitler:** günlük toplam 15, LinkedIn 8, diğer siteler 10, aynı şirket 2; aynı sitede başvurular arasında 2-6 dakika beklenir. Ayarlar'dan değişir.

## Geliştirici: temiz klon testi

Repoyu sıfırdan klonlayıp kurulumun ve dokümandaki komutların çalıştığını doğrular:

```bash
bash scripts/smoke-clone.sh
```

Script mevcut deponun `HEAD`'ini geçici bir klasöre klonlar; `pnpm install --frozen-lockfile`, `doctor`, `lint`, `typecheck`, `test`, `build` çalıştırır, `preflight example`'ın kırmızı (çıkış 2) döndüğünü doğrular ve bu README'deki `pnpm -s jat <komut>` satırlarının gerçekten var olduğunu `--help` ile kontrol eder. Gerçek `data/` ve `profiles/` klasörlerine dokunmaz; bittiğinde geçici klasörü siler. Yalnızca commit edilmiş değişiklikler test edilir.
