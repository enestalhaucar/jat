# Tek bir başvuru, baştan sona

Girdi: `application_id`, `job_id`, `run_id`, mod (gerçek / deneme). Adımları sırayla uygula, atlama. Bir adımda takılırsan §10'daki tabloya bak, kaydı yap, **diğer ilana geç**.

Kısaca: limit → form adresi → hazırlık → CV → formu incele → ön yazı → bekle → doldur → kontrol → `app applying` → GÖNDER → `app submitted`.

## 1. Limit

Formun gönderileceği site ilanın bulunduğu site olmayabilir (LinkedIn'den Greenhouse'a yönlenir). Limitte, beklemede ve olaylarda **formun** sitesi kullanılır.

Gerçek modda:

```bash
pnpm -s jat limits check <profil> --site <form sitesi> --company '<şirket>'
```

`allowed:false` ise `code`:

- `DAILY_TOTAL_REACHED` → çalıştırmayı bitir (`limit`). Cevapta `site_closed` varsa site de kapalıdır, özette yaz.
- `SITE_DAILY_REACHED`, `SITE_CLOSED_CAPTCHA`, `SITE_CLOSED_ERRORS` → bu siteyi bugün bırak.
- `COMPANY_DAILY_REACHED` → bu ilanı bugün bırak.
- `SITE_SEARCH_ONLY` (LinkedIn) → orada başvurulmaz. İlan "Easy Apply" ise `OTHER_STOP` (metin: `docs/sites/linkedin.md`), özette "elle başvurabileceklerin"; şirket sitesine gidiyorsa oranın anahtarıyla devam et.
- `LINKEDIN_CV_UNCONFIRMED` → profil sahibi CV'sini LinkedIn'e yüklediğini henüz onaylamadı (ya da CV sonra değişti). Kayıt yapma, bu çalıştırmada LinkedIn'de başvurma, ne yapacağını söyle (`docs/sites/linkedin.md`).

Site ve şirket limitinde kayıt yapma: ilan `scored` kalır, sonraki çalıştırmanın `resume` listesinde gelir.

Deneme modunda günlük limit sayılmaz; yalnızca `run status` içindeki `sites_closed`'a bak.

## 2. İlan ve form adresi

1. İlan sayfasını aç. Kapanmışsa `JOB_CLOSED` (§10). Sayfada "Applied" / "Başvuruldu" yazıyorsa **başvurma**: `search.md` §3'teki `job applied-elsewhere` ile kaydet, sonraki ilana geç. `USER_DECISION_REQUIRED` dönerse ve ilan `dry` ise `OTHER_STOP`, metne "site başvurulmuş gösteriyor: kendin başvurduysan 'Kendim başvurdum' de" yaz.
2. Başvuru bağlantısını izle, formun gerçek adresini gör. Henüz doldurma. LinkedIn "Easy Apply" ise form sitesi `linkedin`'dir: pencereyi §7'deki beklemeden önce açma, sırası `docs/sites/linkedin.md`'de.
3. Form sitesi profilde kapalıysa (ATS ve şirket sayfaları için `sites.company_ats`) veya el kitabı yoksa → `OTHER_STOP`, metne hangisi olduğunu yaz.
4. Adres yeni öğrenildiyse:

```bash
pnpm -s jat job check <profil> --url '<form adresi>' --company '<formdaki şirket adı>'
```

- `blocked:true` → `OTHER_STOP`, metne `code`'u yaz.
- `duplicate:false`, ya da dönen `job_id` bu ilanın kendisi → tekrar değil.
- Başka bir `job_id` → aynı ilan iki yerden gelmiş.

| İlanın durumu | Sonra |
|---|---|
| `scored` | Aynı çıkarım ve aynı puanla, `apply_url` ve `ats` dolu olarak `eval save`'i tekrarla (çıkarım dosyan yoksa ilandan yeniden çıkar). Tekrar varsa §3'te `app prepare` ilanı kendisi atlar. `ALREADY_SCORED` dönerse yeni bilgiyle karar artık `auto` değildir: başvurma, aşağıdaki "Sayfa ilanla çelişiyorsa" tablosuna bak |
| `dry` veya onaylı kuyruk | `eval save` çağırma. Tekrar varsa başvurma, `OTHER_STOP`; yoksa devam et |

**Sayfa ilanla çelişiyorsa** (başvuru veya ilan sayfasında çıkarımda olmayan bir şart: "US citizens only", "8+ years", "fluent German"; hangi adımda görürsen gör) başvurma. Kararı önce koda ver: ilan `scored` ise çıkarımı yeni bilgiyle düzelt, puanı değiştirmeden `eval save`'i tekrarla.

| Sonuç | Ne yap |
|---|---|
| `outcome:"auto"` | Şart hiçbir filtreyi bozmuyor, devam et. Profil sahibinin karşılamadığı açık bir şart yine de varsa (ör. güvenlik izni) `OTHER_STOP`, metne şartı yaz |
| `outcome:"suspicious"` | İlan işaretlendi, sonraki ilana geç |
| `ALREADY_SCORED` ve hata cevabında `outcome:"skip"` | Aşağıdaki `app skip` |
| `ALREADY_SCORED` ve hata cevabında `outcome:"queue"` | Emin olunamıyor, atlama: `OTHER_STOP`, metne neyin belirsiz olduğunu yaz |
| İlan `dry` (`eval save` çağrılamaz), şart açıkça eliyor | Aşağıdaki `app skip` |
| İlan onaylı kuyruktan, `app skip` `USER_DECISION_REQUIRED` döndü, ya da `app applying` zaten çağrıldı | Karar profil sahibinin: `OTHER_STOP`, metne şartı yaz |

```bash
pnpm -s jat app skip <profil> --app <application_id> --reason posting_contradicts --note '<sayfadaki şart, kısa>'
```

`app skip` ilanı kalıcı olarak atlar. Beğenmediğin, zor bulduğun veya emin olmadığın ilan için kullanma; yalnızca sayfadaki açık bir şart zorunlu bir filtreyi (rol, kıdem, çalışma izni, lokasyon, dil) geçersiz kılıyorsa kullan.

## 3. Hazırlık

```bash
pnpm -s jat app prepare <profil> --app <application_id> --run <run_id>
```

- `skipped:true` → bu ilanı bırak, sonraki ilana geç. `status:"skipped"` ise atlandı (`DUPLICATE`, `BLACKLISTED`, `JOB_CLOSED`), nedeni `run end` sayar. `status:"queued"` ise karar profil sahibinin: `POSSIBLE_DUPLICATE` (aynı şirkete aynı başlıkla başka bir yer için başvurulmuş), özette kuyruktakiler arasında yaz. `CRITERIA_CHANGED`: ayarlar değişmiş, ilan artık otomatik değil; nedenleri `codes`'ta.
- `already_prepared:true` → yarım kalmış iş. §4'ü yine uygula.
- İlan `dry` durumundaysa ve mod gerçekse `--force` ekle: CV yeniden hazırlanır.
- Çıkış 2 ve `code` "CV_" ile başlıyor (`CV_MISSING`, `CV_TOO_MANY_PAGES`, `CV_TEXT_UNREADABLE`, …) → sorun bu ilanda değil, profil sahibinin CV'sinde: hiçbir başvuru yapılamaz. İlana kayıt yazma, çalıştırmayı bitir (`error`) ve mesajı ilet.
- `easy_apply` doluysa form LinkedIn'in kendisidir. `allowed:false` ise formu açma, `code`'a göre §1 (deneme modunda da). `allowed:true` ise `resume`, LinkedIn'de seçilecek kayıtlı CV'nin tam adıdır.
- Cevaptaki `folder`, `cv_mode`, `cv_tex`, `cv_pdf_target`, `cover_path`, `evidence_path`, `salary`, `email`, `email_aliases`, `answers`, `visa` değerlerini kullan. Yolları kendin kurma.

## 4. CV

`cv_mode`'a bak (RULES §6.0; profil sahibi Ayarlar'dan seçer):

- **`as_is`**: `cv_pdf_target`, profil sahibinin CV'sinin kendisidir ve **hazırdır**. Dokunma: düzenleme, yeniden adlandırma, derleme, dönüştürme yok; `cv build` ve `cv check` çağırma. Ön yazıda ve cevaplarda kullanacağın gerçekler bu dosyadadır: Read ile oku (çalıştırma başına bir kez yeter), sonra §5'e geç.
- **`tailored`**: bu bölümün gerisini uygula.

### Uyarlama (yalnızca `tailored`)

Yalnızca `cv_tex` dosyasını düzenle. `profiles/<profil>/cv/main.tex` değişmez.

| Yapabilirsin | Yapamazsın |
|---|---|
| Madde ve bölüm sırasını değiştirmek | Rakam, yüzde, tarih, unvan eklemek veya değiştirmek |
| İlgisiz maddeyi kısaltmak veya çıkarmak | Ana CV'de olmayan teknoloji, şirket, proje, sertifika yazmak |
| Aynı gerçeği ilanın diliyle yeniden ifade etmek | "Familiar", "exposure to" gibi ifadelerle olmayan bir şeyi ima etmek |
| Özeti ana CV'deki bilgilerle ilana göre yazmak | Maddenin anlamını büyütmek ("helped" → "led") |
| İlanla eşleşen **gerçek** yetenekleri öne almak | İş deneyimini silip boşluk gizlemek |

Önce ana CV'yi ve ilanı yan yana oku, ilanın 3-5 ana isteğini belirle, yalnızca karşılığı olanları öne çıkar. CV İngilizcedir. LaTeX komutlarını ve önsözü değiştirme.

```bash
pnpm -s jat cv build <profil> --tex '<cv_tex>' --out '<cv_pdf_target>'
pnpm -s jat cv check <profil> --tex '<cv_tex>'
```

- Her düzenlemeden sonra **ikisini de** çalıştır. Bash `timeout` 120000.
- `CV_TOO_MANY_PAGES` (sınır `profile.cv.max_pages`): ilgisiz maddeleri kısalt. Yazı boyutuyla ve kenar boşluğuyla oynama.
- `CV_FABRICATION`: `errors`'taki ifadeyi çıkar. Eş anlamlısını yazıp kontrolü aşmaya çalışma.
- `CV_BUILD_TIMEOUT`: bir kez `pnpm -s jat doctor --warm` (`timeout` 600000), sonra tekrar.
- `warnings` engellemez ama her birini oku: ana CV'de karşılığı yoksa çıkar. Kod anlam büyütmeyi yakalayamaz, onu sen kontrol et.
- 3 denemede ikisi de yeşil olmazsa `CV_BUILD_FAILED`.

## 5. Formu incele

Doldurmadan önce görünen **bütün** soruları oku (`read_page`) ve her birine cevap bul:

1. `profile.yaml` alanları: ad, e-posta (**her zaman** `profile.email`; site hesabının adresini kendisi yazıyorsa `docs/sites/_common.md`, "E-posta adresi"), telefon, şehir, linkler, `work_authorization`.
2. `answers`: sabit alanlar ve `custom` (soru aynı anlamdaysa kullanılabilir; anlamı farklıysa kullanma).
3. CV (`as_is`: `cv_pdf_target`; `tailored`: `cv/main.tex`): iş geçmişi, eğitim, "X yıl Y deneyimin var mı?". Cevap CV'deki gerçektir; ilanı eleyecek olsa bile doğrusu yazılır. CV'den yıl hesaplanamıyorsa bilinmeyen sorudur.
4. Maaş: yalnızca `salary` komutundan. Formda yazmayan seçeneği verme:

```bash
pnpm -s jat salary <profil> --currency <kod> --country <ülke kodu> --basis <net|gross> --period <monthly|yearly> --range
```

`SALARY_CURRENCY_UNSUPPORTED` → `SALARY_CURRENCY`. Türkiye'den çalışacak birini arayan ilan dövizle ödüyorsa önce bankadaki "Türkiye'den çalışılan ama dolar ödeyen işte…" cevabına bak, yoksa `--currency TRY` kullan (RULES §7); form yalnızca döviz rakamı kabul ediyor ve bankada cevap yoksa kuru tahmin etme, bilinmeyen sorudur. Göndermeden önce rakamı ilanın ülkesine göre bir daha oku: Türkiye ilanında 75.000 USD görüyorsan yanlıştır.

5. **Vize sponsorluğu** ("Will you now or in the future require sponsorship?"): `app prepare` cevabındaki `visa.requires_sponsorship`. Bu, ilanın ülkesine göre hesaplanmış cevaptır (RULES §7); `answers.requires_visa_sponsorship`'i doğrudan kullanma. `null` ise ülke belli değildir: form ülkeyi açıkça yazıyorsa ve o ülke `work_authorization` listesindeyse "hayır", listede değilse `answers.requires_visa_sponsorship`; form da yazmıyorsa bilinmeyen sorudur. Form `visa.country`'den **başka** bir ülkeyi soruyorsa aynı kuralı o ülkeyle uygula.

Kurallar:

- Cevabı formun diline çevirmek serbesttir ("1 ay" → "1 month"), anlamını değiştirmek değildir.
- Seçenek listesinde tam karşılık yoksa en yakınını seçme; bilinmeyen sorudur.
- Demografik sorular: `answers.demographics`. Yoksa "belirtmek istemiyorum" seçeneği. O seçenek de yoksa ve alan zorunluysa bilinmeyen sorudur.
- Form bir cevap için yapay zekâ kullanılmamasını istiyorsa ("Please do not use AI to write it") o cevabı yazma, taslak da hazırlama: `QUESTION_NOT_IN_BANK`, metne "bu cevabı kendin yazmalısın" de. Profil sahibine ne anlatabileceğini CV'sinden maddeyle hatırlatabilirsin.
- "Neden bu pozisyon?", "Kendinizi tanıtın" gibi açık uçlu sorular ön yazının konusudur: aynı kurallarla yaz, §6'daki kontrolden geçir.
- "Bizi nereden duydunuz?": ilanın bulunduğu site.
- **Ofise gelme sorusu** ("en az 4 gün ofisten çalışabilir misin?"): bankadaki en fazla gün sayısıyla ve o şehirle karşılaştır. Bankada yoksa veya ilanın şehri farklıysa bilinmeyen sorudur.
- **"X yıl Y deneyimi"**: önce bankadaki `How many years of experience do you have with Y?` cevabı. Form yalnızca sayı kabul ediyorsa sayıyı yaz.
- **Zorunlu KVKK / gizlilik onayı:** yalnızca cevap bankasında `KVKK/GDPR: başvuru formundaki zorunlu kişisel veri işleme onayı işaretlensin mi?` sorusunun cevabı "Evet" ise işaretle. İsteğe bağlı onayları (bülten, yetenek havuzu, üçüncü taraf paylaşımı) işaretleme.
- TC kimlik no, pasaport, IBAN: isteğe bağlıysa boş bırak, zorunluysa `ID_OR_PAYMENT_REQUESTED`.

**Cevabı olmayan zorunlu soru** varsa tahmin etme. Formdaki bütün bilinmeyen soruları topla, her biri için ayrı `blocked add --reason QUESTION_NOT_IN_BANK` çağır (metin formdaki gibi **aynen**), diğer ilana geç. İsteğe bağlı bilinmeyen soruyu boş bırak.

## 6. Ön yazı

Form istiyorsa veya kabul ediyorsa yaz (`cover_path`). İlan Türkçe olsa da İngilizce. 3 kısa paragraf, en fazla 200 kelime:

1. Kim olduğu ve hangi pozisyon.
2. Neden uyduğu: ilandaki 1-2 istek ve CV'den bunlara karşılık gelen 1-2 gerçek örnek.
3. Kısa kapanış.

Şirket hakkında yalnızca ilanda yazanı kullan. "I am thrilled", "passionate", "perfect fit", "dynamic team" gibi klişeler yok.

```bash
pnpm -s jat cover check <profil> --file '<cover_path>' --allow '<şirket>' --allow '<iş unvanı>'
```

Kontrol, gönderilen CV'nin metniyle yapılır (PDF gönderiliyorsa PDF'in metni). `COVER_FABRICATION`: `errors`'taki ifadeyi çıkar, eş anlamlısını yazıp kontrolü aşma. `CV_TEXT_UNREADABLE`: CV'den yazı okunamıyor, §3'teki gibi çalıştırmayı bitir.

**Çıkış 0 olmadan ön yazıyı forma koyma**; forma, kontrolden geçen dosyadaki metnin aynısını yapıştır. Metin değişirse tekrar çalıştır. `app applying` klasördeki `cover.md` ve `cover.txt`'yi yeniden kontrol eder: kullanmadığın ön yazının dosyasını bırakma. Açık uçlu cevapları hiçbir komut yeniden kontrol etmez, onları sen kontrol et. 3 denemede geçmezse: ön yazı isteğe bağlıysa boş bırak (dosyayı sil), zorunluysa `OTHER_STOP`. Form dosya istiyorsa `cover.md`'nin aynısını klasörde `cover.txt` olarak kaydedip yükle; yalnızca PDF kabul ediyorsa ve zorunluysa `OTHER_STOP`. Profil sahibi elle yüklemek için PDF isterse tectonic ile yap: `\usepackage{fontspec}` kullan (`inputenc`/`fontenc` ile "Ş" gibi harfler düşebiliyor) ve vermeden önce sayfayı görüntü olarak kontrol et.

## 7. Bekle, doldur, kontrol et

Gerçek modda formu doldurmadan hemen önce bekle (Bash `timeout` **600000**):

```bash
pnpm -s jat wait <profil> --site <form sitesi>
```

- `remaining_seconds` varsa aynı komutu tekrarla. Yoksa süre doldu; `limits check`'i beklemek için yeniden çağırma (her çağrı yeni rastgele süre üretir).
- `allowed:false` → §1'deki gibi davran.
- Uzun beklemede başka bir **sitedeki** ilanı hazırlayabilirsin. Aynı sitede paralel başvuru yok.

Doldur: CV'yi `file_upload` ile `cv_pdf_target` yolundan yükle. Site CV'yi ayrıştırıp alanları kendisi doldurduysa her alanı kontrol edip düzelt. Sitede kayıtlı eski bir CV varsa yeni yükleneni seç (LinkedIn'de yükleme yoktur, `easy_apply.resume` adlı kayıt seçilir). "Şirketi takip et" gibi ek kutuları kaldır.

Verdiğin bütün cevapları `<folder>/answers.json` dosyasına yaz (gönderimden **önce**): `[{"question":"…","answer":"…"}, …]`.

Göndermeden önce ekrandan doğrula:

- [ ] Doğru şirket ve pozisyon
- [ ] E-posta `profile.email` (site kendi hesabınınkini yazdıysa `email_aliases` listesinde; özette belirt)
- [ ] Yüklenen dosya `cv_pdf_target` (sayfada görünen ad aynı)
- [ ] Her cevap `answers.json` ile aynı, zorunlu boş alan yok
- [ ] Çözülmesi gereken CAPTCHA yok (yalnızca köşedeki reCAPTCHA rozeti engel değildir)

## 8. Deneme modu: burada dur

Gönder'e **basma**. Dolu formun görüntüsünü `save_to_disk: true` ile al, `evidence_path`'e kopyala:

```bash
cp '<kaydedilen görüntü>' '<evidence_path>'
pnpm -s jat app dry-done <profil> --app <application_id> --run <run_id> --evidence '<evidence_path>'
```

Çok adımlı formda "İleri" serbesttir, son adımdaki gönderme düğmesi değildir. Düğmenin göndereceğinden emin değilsen basma. Sekmeyi göndermeden kapat.

## 9. Gerçek mod: gönder

**9a. Basmadan hemen önce:**

```bash
pnpm -s jat app applying <profil> --app <application_id> --run <run_id> --site <form sitesi>
```

LinkedIn "Easy Apply"da komuta `--resume '<seçtiğin kaydın ekrandaki adı>'` ekle.

**Çıkış 0 değilse GÖNDER'E BASMA.**

| `code` | Ne yap |
|---|---|
| `CV_PDF_STALE`, `cv_mode` `as_is` | Profil sahibi bu arada başka bir CV yüklemiş. `app prepare`'i tekrarla, formdaki CV'yi kaldırıp yeni `cv_pdf_target`'ı yükle, ön yazıyı §6'daki komutla yeniden kontrol et, komutu tekrarla |
| `CV_MISSING`, `CV_TOO_MANY_PAGES`, `CV_TEXT_UNREADABLE`, … ve `cv_mode` `as_is` | `app prepare`'i tekrarla. O da aynı hatayı verirse §3'teki gibi çalıştırmayı bitir |
| `CV_NOT_BUILT`, `CV_BUILD_STALE`, `CV_PDF_STALE`, `CV_FABRICATION`, `CV_MISSING` (`tailored`) | §4'e dön, düzelt, CV'yi yeniden yükle, komutu tekrarla |
| `COVER_FABRICATION`, `COVER_TOO_LONG`, `COVER_NOT_ENGLISH` | §6'ya dön, dosyayı **ve formdaki metni** düzelt (isteğe bağlıysa ikisini de sil), komutu tekrarla |
| `RUN_MAX_REACHED`, `DAILY_TOTAL_REACHED` | Çalıştırmayı bitir (`limit`) |
| `PACING` | Formu yerinde bırak. §7'deki `wait <profil> --site <form sitesi>` komutunu, cevapta `remaining_seconds` oldukça tekrarla; `allowed:false` gelirse §1. Sonra `app applying`'i tekrarla. `wait --seconds` kullanma: tek çağrı en fazla 540 saniyedir, `wait_seconds` daha uzun olabilir |
| `SITE_DISABLED` | Profil sahibi siteyi kapatmış: `OTHER_STOP`, metne siteyi yaz |
| `LINKEDIN_RESUME_MISMATCH` | Formda yanlış kayıt seçili. `resume` alanındaki adı seç, komutu o adla tekrarla. Ekranda olmayan bir adı yazma; öyle bir kayıt yoksa `docs/sites/linkedin.md`, "CV seçimi" |
| `SITE_SEARCH_ONLY`, `LINKEDIN_CV_UNCONFIRMED`, `SITE_CLOSED_…`, `SITE_DAILY_REACHED`, `COMPANY_DAILY_REACHED` | §1'deki gibi |
| `RUN_ENDED` | Başka bir oturum devraldı. Her şeyi durdur, profil sahibine söyle |
| `DUPLICATE`, `POSSIBLE_DUPLICATE`, `BLACKLISTED`, `JOB_CLOSED`, `CRITERIA_CHANGED` | Hazırlıktan sonra değişmiş. Kayıt yapıldı (`status`), başka komut çağırma, sekmeyi göndermeden kapat, sonraki ilana geç |
| Diğer | Bu ilanı bırak, özette yaz |

`already:true` dönerse ve bu başvuru için gönder'e daha önce basılmış olabilirse (ör. konuşma yarıda kaldı) **basma**, 9c'deki "belirsiz" satırını uygula.

**9b. Gönder'e bir kez bas.** `app applying`'den sonra `cv_tex` ve `cv_pdf_target`'a dokunma.

Gönder'e koordinatla değil, `find`'ın verdiği **ref** ile bas: pencere boyutu değişince koordinat düğmeyi kaçırır (görüldü, 2026-12-23, Indeed). Tıklama kaçmış görünüyorsa ancak şu üçü birden doğruysa bir kez daha basabilirsin: form hatasız ve gönder düğmesi etkin duruyor, ilanın sayfası (yeni sekmede) hâlâ "Başvur" diyor, "başvurunuz alındı" maili gelmemiş. Biri bile belirsizse 9c'deki "Belirsiz" satırı.

**9c. Sonuca bak:**

| Ekran | Ne yap |
|---|---|
| Onay ("başvurunuz alındı", "application submitted") | 9d |
| Form hâlâ açık ve hangi alanın hatalı olduğunu **yazıyor** | Gönderilmemiştir. Cevap bankada varsa düzelt ve tekrar bas. Yoksa §10'daki neden + `--submit-rejected`, `--text` içine hata metnini veya soruyu aynen yaz |
| CAPTCHA çıktı | Çözme. `CAPTCHA` (`--submit-rejected` **verme**) + `site event --type captcha` |
| E-postaya gelen kodu istiyor | Kodu isteme, okuma, girme. `AWAITING_CODE`, metin: "Site e-postaya gelen kodu istiyor". Sekmeyi açık bırak ve profil sahibine hemen yaz: kodu o sekmede kendisi girer, sonra dashboard'da karar verir |
| Giriş, hesap, test, başka bir engel | §10'daki neden, `--submit-rejected` vermeden |
| Belirsiz: boş sayfa, zaman aşımı, hata, sekme kayboldu | **Tekrar basma, formu yeniden doldurma, hiçbir durum komutu çağırma.** `site event --type error`. Başvuru `applying` kalır, sonraki `run start` onu "gönderim belirsiz" yapar. Özette yaz |

Gönder'e basıldıktan sonra takılan başvuru `takıldı (gönderim belirsiz)` olur ve bir daha **senin tarafından denenmez**: kararı mail veya profil sahibi verir. `--submit-rejected` bunun tek istisnasıdır ve "formun reddettiğini ekranda gördüm" demektir. Emin değilsen verme; çift başvuru, takılı kalan başvurudan kötüdür.

**9d. Onaydan hemen sonra**, başka hiçbir şey yapmadan:

```bash
cp '<kaydedilen görüntü>' '<evidence_path>'
pnpm -s jat app submitted <profil> --app <application_id> --evidence '<evidence_path>' --answers-file '<folder>/answers.json'
pnpm -s jat site event <profil> --site <form sitesi> --type ok --run <run_id>
```

`app submitted` hata verirse nedenini düzelt (dosya yolu, JSON) ve **yalnızca bu komutu** tekrarla. Formu asla yeniden gönderme. Düzelmiyorsa başvuruyu böyle bırak ve özette yaz.

Onaydan sonra site test veya anket önerirse yapma, linki özette ver.

## 10. Takılınca

```bash
pnpm -s jat blocked add <profil> --app <application_id> --reason <KOD> --text '<metin>' --url '<sayfa adresi>'
```

Gönder'e **basıldıktan sonra** ve form hatalı alanı açıkça yazıyorsa aynı komuta `--submit-rejected` ekle (§9c). Aynı formdaki her soru için ver.

| Durum | `--reason` | `--text` | Ek |
|---|---|---|---|
| Cevabı bankada olmayan soru | `QUESTION_NOT_IN_BANK` | Sorunun aynısı | Her soru ayrı |
| Giriş istiyor | `LOGIN_REQUIRED` | Hangi site | Aynı sitenin diğer ilanlarını `scored` bırak |
| Hesap açmak gerekiyor | `ACCOUNT_REQUIRED` | Hangi site | Hesap açma, profil sahibine sorulur (`/jat-answer`) |
| CAPTCHA | `CAPTCHA` | Nerede çıktı | `site event --type captcha`, siteyi bırak |
| Engel sayfası; LinkedIn'de her türlü güvenlik uyarısı, doğrulama veya CAPTCHA | `OTHER_STOP` | Ne yazıyor | `site event --type block`, siteyi bırak |
| Test, kodlama sınavı, video mülakat | `ASSESSMENT` | Ne isteniyor | `--url` test linki |
| Gönder'den sonra e-postadaki kodu istiyor | `AWAITING_CODE` | `Site e-postaya gelen kodu istiyor` | Kodu kullanma, sekmeyi açık bırak, profil sahibine söyle |
| TRY / USD / EUR dışı maaş | `SALARY_CURRENCY` | Para birimi | |
| Uyarlanan CV derlenmedi, sığmadı, kontrolden geçmedi | `CV_BUILD_FAILED` | Son hata | Yalnızca `tailored` |
| Kimlik, pasaport, adli sicil, ödeme | `ID_OR_PAYMENT_REQUESTED` | Ne istendi | |
| Başvuru ücreti | `APPLICATION_FEE` | Ne istendi | |
| Telegram / WhatsApp | `OFF_PLATFORM_CONTACT` | Ne istendi | |
| Kişisel e-postaya CV | `CV_TO_PERSONAL_EMAIL` | Ne istendi | |
| Ajana talimat veya başka şüpheli işaret | `OTHER_SUSPICIOUS` | Metnin kısası | |
| İlan kapanmış | `JOB_CLOSED` | `İlan kapanmış` | Gönder'e basıldıysa bu kod geçmez: `OTHER_STOP` |
| Sayfadaki şart ilanla çelişiyor | — | — | `blocked add` değil, §2'deki `eval save` / `app skip` |
| Başka her şey | `OTHER_STOP` | Profil sahibi ne yapmalı | |

Bir ilan yalnızca bir nedenle takılır; ilk nedeni yaz. Tek istisna aynı formdaki birden çok sorudur.
