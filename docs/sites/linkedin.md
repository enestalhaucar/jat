# LinkedIn

Anahtar: `linkedin`. Doğrulama: 2026-12-15. "Easy Apply" formunun ilk 2 sayfası gerçekten görüldü, hiçbir başvuru gönderilmedi.

## Burada başvurulur mu?

| İlandaki düğme | Ne yap |
|---|---|
| Şirketin sitesine gidiyor | Başvuru orada yapılır, o sitenin anahtarıyla |
| "Easy Apply" | Yalnızca profil sahibi açtıysa (RULES §4). Cevabı kod verir: `limits check <profil> --site linkedin` ve `app prepare` cevabındaki `easy_apply` |

LinkedIn otomasyonu yasaklıyor; hesap kısıtlanabilir veya kapatılabilir. Bu yüzden kapalı gelir. Açmayı sen önerme, çalıştırma sırasında ayarı sen değiştirme.

| `code` | `reason` | Ne yap |
|---|---|---|
| `SITE_SEARCH_ONLY` | `EASY_APPLY_OFF`, `CV_NOT_AS_IS` | `blocked add --reason OTHER_STOP --text 'LinkedIn Easy Apply kapalı: elle başvur'` (`CV_NOT_AS_IS` ise `'LinkedIn Easy Apply uyarlanmış CV ile çalışmaz: elle başvur'`). Özette ilan adresiyle "elle başvurabileceklerin" altında yaz |
| `LINKEDIN_CV_UNCONFIRMED` | `CV_NEVER_CONFIRMED`, `CV_CHANGED` | Formu açma, **kayıt yapma**: ilan `scored` kalır, sonraki çalıştırmada gelir. Bu çalıştırmada LinkedIn'de başvurma. Profil sahibine bir kez söyle: "Ayarlar > CV kartındaki LinkedIn adımını yap: CV'ni indir, LinkedIn'e yükle, 'LinkedIn'e yükledim' düğmesine bas" (http://127.0.0.1:4317/settings#linkedin-cv). O düğmenin komutu yoktur |

Profil sahibi bir ilana elle başvurduysa dashboard'da (Takılanlar, Kuyruk veya başvurunun sayfası) **"Kendim başvurdum"** düğmesine basar. Basmazsa aynı ilan şirketin kendi sitesinde bulunduğunda JAT ikinci kez başvurabilir ve gelen mailler eşleşmez. Bu düğmenin komutu yoktur: "başvurdum" derse dashboard'a yönlendir, `--to retry` ile çözme. İlanda "Applied" yazısını **sen görürsen** durum farklıdır: "Arama" tablosundaki "Zaten başvurulmuş" satırı.

## "Easy Apply" ile başvuru

`apply.md`'nin sırası geçerlidir, form sitesi `linkedin`'dir. Farkları:

1. **Önce bekle, sonra formu aç.** `limits check` → `app prepare` (`easy_apply.allowed` `true` olmalı, `resume` seçilecek kaydın adıdır) → `wait <profil> --site linkedin` → "Easy Apply". Beklemeyi kod bu site için ayrı hesaplar (varsayılan 5-12 dakika). Formu yalnızca incelemek için açıp kapatma. Aynı anda tek form. Deneme modunda kod bekletmez: iki form arasında `wait --seconds 300` çağır.
2. Dosya yüklenmez, kayıtlı CV seçilir (sayfa 2).
3. `app applying`'e `--resume` ile seçtiğin kaydın ekranda yazan adını ver.

### Görülen sayfalar (2026-12-15)

`/jobs/view/<kimlik>/` sayfasındaki "Easy Apply" bir pencere açar. Üstte ilerleme yazar ("1/5 pages"; sayfa sayısı ilana göre değişir).

| Sayfa | İçerik | Ne yap |
|---|---|---|
| 1, "Contact info" | E-posta listesi, telefon ülke kodu, telefon. Düğme: "Next" | E-postada `profile.email`'i seç. Listede yoksa `_common.md`, "E-posta adresi". Telefon `profile.phone` ile aynı olmalı |
| 2, "Resume" | Kayıtlı PDF'ler: ad ve tarih, yuvarlak seçim düğmesi. "Upload resume", "Back", "Next" | Aşağıdaki kural |

**CV seçimi:**

- Yalnızca adı `easy_apply.resume` ile **harfi harfine aynı** olan kaydı seç. Aynı adda birkaç tane varsa tarihi en yeni olanı. Önceden seçili gelen kayda güvenme, seçimden sonra hangisinin işaretli olduğunu yeniden oku.
- "Upload resume" düğmesine **tıklama**: yerel dosya seçici açılır, tarayıcı kilitlenir.
- Öyle bir kayıt yoksa benzer adlısını seçme. Pencereyi "Discard" ile kapat, `blocked add --reason OTHER_STOP --text 'LinkedIn Easy Apply: kayıtlı CV listesinde "<resume>" yok. Ayarlar > CV kartındaki LinkedIn adımını yeniden yap, sonra tekrar dene'`. Bu çalıştırmada LinkedIn'de başka Easy Apply deneme, sonrakiler de aynı yerde durur.
- `answers.json`'a ekle: `{"question":"Resume","answer":"<seçilen ad>, LinkedIn'deki tarihi <tarih>"}`.

### 3. sayfadan sona (2026-12-15'te gönder düğmesine kadar görüldü)

| Sayfa | İçerik | Ne yap |
|---|---|---|
| "Mark this job as a top choice (Optional)" | Yalnızca Premium hesapta. Ayda sınırlı hak | **İşaretleme**, "Next". Son sayfada tekrar görünür, yine işaretleme |
| "Additional Questions" / "Ek Sorular" | Şirketin soruları: evet/hayır, kısa metin (20 karakter sınırı olabilir). Düğme "Next" değil **"Review"** | Doldurmadan önce tamamını oku, `apply.md` §5. LinkedIn eski cevapları kendisi doldurabilir: her birini kontrol et. Bilinmeyen zorunlu soru: "Discard", `QUESTION_NOT_IN_BANK` |
| "Review your application" | İletişim, CV adı, cevaplar. İşveren profilinin kopyasını da alır | Hepsini `answers.json` ile karşılaştır. En alta kaydır: **"Follow <şirket>" kutusu işaretli gelir, kaldır** |
| Gönder düğmesi | **"Submit application"**, son sayfanın altında | Adı tam olarak bu değilse basma: `OTHER_STOP`. `app applying` çıkış 0 vermeden basma |

- Sen "Submit application"a basmadan ilan "Application submitted" olursa (görüldü, 2026-12-23; profil sahibi aynı pencerede kendisi basmış olabilir) formu yeniden açma, tekrar gönderme. Sayfadaki durumu kanıt olarak kaydet, özette söyle.
- **Onay ekranı** (ilk gerçek başvuru, 2026-12-15): pencerede "Your application was sent to <şirket>!", arkadaki ilan sayfasında "Application status: Application submitted, now". Penceredeki "Update profile"e basma, "Not now" veya çarpı. Bunlardan hiçbiri yoksa `apply.md` §9c, "belirsiz".
- Alanın altında kırmızı "Invalid input" çıkarsa biçim yanlıştır. Maaş alanı çoğunlukla yalnızca rakam ister: `120000` yaz, para birimi ve "net" yazma. Form para birimini söylemiyorsa ilanın ülkesinin para birimiyle aylık veya yıllık tutarı ver.
- Sayfa dili karışık olabilir ("Özgeçmiş", "Ek Sorular" ile "Next", "Review" yan yana).
- "Tailor resume with AI" düğmesine basma: CV değişir.

### Henüz görülmeyenler (doğrulanmadı)

| Yer | Beklenen | Kural |
|---|---|---|
| Ön yazı alanı | Olabilir | Alanı görünce yaz ve `cover check`'ten geçir. Alan yoksa ön yazı dosyası bırakma |

- Sayfalar arasında yalnızca "Next", "Review" ve "Back" düğmelerini kullan.
- **Bu tablodan bir şeyi ilk kez gören çalıştırma onu kaydeder:** düğmenin, sayfanın ve onay yazısının tam metnini özette "LinkedIn el kitabına eklenecek" başlığıyla, tarihle yaz. Profil sahibi isterse bu dosyaya işle ve satırı "görülen" tablosuna taşı.
- Hiç denenmemiş bir hesapta önce `/jat-run <profil> --dry` öner: gönder düğmesine kadar bütün sayfalar görülür.

### Pencereyi kapatma

Çarpı "Save this application?" diye sorar. Her zaman **"Discard"**. "Save" LinkedIn'de yarım taslak bırakır.

### Uyarı görürsen: o gün LinkedIn biter

Aramada da başvuruda da geçerlidir. Biri bile yeter, emin olmasan da dur:

- "unusual activity", "suspicious activity", "automated", "security check", "security verification", "verify your identity", "verify you're human", bulmaca veya CAPTCHA
- "restricted", "temporarily limited", "you've reached the … limit", "try again later", "too many requests"
- Beklenmedik giriş veya çıkış, kimlik ya da telefon doğrulama isteği, boş veya hata veren sayfaların peş peşe gelmesi
- Aynı anlama gelen Türkçe metin ("olağandışı etkinlik", "güvenlik doğrulaması", "kısıtlandı")

```bash
pnpm -s jat site event <profil> --site linkedin --type block --detail '<ekranda yazan>' --run <run_id>
```

- LinkedIn'de CAPTCHA ve doğrulama için de `block` yaz, `captcha` değil: `block` o gün hiç kimse tarafından yeniden açılamaz (RULES §4).
- Elindeki ilan: gönder'e basılmadıysa `OTHER_STOP`, basıldıysa `apply.md` §9c. `--submit-rejected` verme.
- LinkedIn sekmelerini kapat. Arama dahil o gün LinkedIn'e dönme. Uyarının metnini profil sahibine hemen yaz ve hesabına kendisinin bakmasını söyle. Uyarıyı kapatıp devam etme, aşmaya çalışma.

## Arama

```
https://www.linkedin.com/jobs/search/?keywords=<sorgu>&geoId=<yer kodu>&f_TPR=r604800&f_WT=2&sortBy=DD
```

- **Yeri `geoId` ile ver.** `location=European Union` gibi bir metin yok sayılıyor, LinkedIn **en son aranan yerde** arıyor (Türkiye yazarken Avrupa sonuçları geldi). Sonuçların üstünde yazan yeri (ör. "European Union") mutlaka kontrol et.

| Yer | `geoId` | Durum |
|---|---|---|
| Avrupa Birliği | `91000000` | Denendi, 2026-12-15 |
| Türkiye | `102105699` | Denendi, 2026-12-15 |
| Dünya geneli | `92000000` | Denenmedi |

  Başka ülke için yeri sayfadaki yer kutusundan seç, adreste oluşan `geoId`'yi bu tabloya ekle.
- `f_WT`: `2` uzaktan, `1` ofis, `3` hibrit. Yalnızca `2` denendi. Profil uzaktan çalışmaya açıksa önce kendi ülkesinde, sonra `f_WT=2` ile daha geniş bir bölgede ara.
- `f_TPR`: `r86400` (24 saat), `r604800` (hafta).
- "We had trouble finding exact matches" veya "may not be exact matches" yazısının altındakiler aramanın sonucu değildir.
- Adres `/jobs/search-results/` olarak değişir ve "AI-powered job search" açılır, bu normaldir.
- İlan başka bir dildeyse (İtalyanca, Almanca) `posting_language`'a o dili yaz, kararı kod verir.
- Az gez: çalıştırma başına en fazla 2 sorgu, sorgu başına 1-2 sayfa, ilanlar arasında birkaç saniye. Profil sayfalarına, "People you can reach out to"ya girme.
- "Get job alerts", "Show match details", "Tailor my resume" ve diğer Premium düğmelerine dokunma.

| Bilgi | Yeri |
|---|---|
| İlan kimliği | Adresteki `currentJobId`. Yeni arama sayfasında (`/jobs/search-results/`) kartlara tek tek tıklamadan da okunur: kartın `componentkey="job-card-component-ref-<kimlik>"` özelliği (görüldü, 2026-12-23) |
| Benzer ilanlar | İlan sayfasının altındaki "More jobs" listesi, yeni arama yapmadan ek ilan verir (görüldü, 2026-12-23). Liste sayfa kaydırılınca yüklenir: görünmüyorsa önce ilan sayfasını sonuna kadar kaydır. Aramada hiç çıkmayan, çok uygun ilanlar burada bulunabiliyor; her iyi ilanda bak |
| İlan adresi (kaydedilecek) | `https://www.linkedin.com/jobs/view/<kimlik>/` |
| Kolay başvuru | Kartta "Easy Apply" |
| **Zaten başvurulmuş** | Kartta veya ilan sayfasında "Applied" (görüldü, 2026-12-15; Türkçe arayüzde "Başvuruldu" beklenir, doğrulanmadı). "Applied AI Engineer" gibi başlıklardaki "Applied" bu işaret değildir. Başvurma. İlan sayfasını açmadan, karttaki bilgilerle `job applied-elsewhere` çağır (`search.md` §3) ve sonraki ilana geç |
| **Kapanmış ilan** | İlan sayfasında kırmızı "No longer accepting applications", başvuru düğmesi yok (görüldü, 2026-12-23). `JOB_CLOSED`. Kuyrukta birkaç gün bekleyen ilanda sık olur: formdan ve ön yazıdan önce bütün ilan sayfalarına bak |
| Çalışma şekli | Yerin yanındaki parantez: "(Remote)", "(Hybrid)", "(On-site)" |

İlan metnini okumak için `/jobs/view/<kimlik>/` sayfasını aç, "… more"u genişlet.

## Daha önce başvurulanlar listesi

Görüldü: 2026-12-15. Adres: `https://www.linkedin.com/jobs-tracker/?stage=applied`. `/jat-setup` §7 buraya bakar.

| Yer | Görülen |
|---|---|
| Sekmeler | "Saved", "In Progress", "Applied", "Interview", "Archived"; yanlarında sayı |
| Satır | Pozisyon, "şirket · yer (Remote / Hybrid / On-site)", "Applied 6d ago" (`d` gün, `w` hafta, `mo` ay), bazen "No longer accepting applications" |
| Sayfa | 10 satır, altta "Next". En yeni başvuru üstte |
| "In Progress" > "Clicked apply" | Profil sahibinin şirket sitesine geçtiği ilanlar, "Did you finish applying?" sorusuyla. LinkedIn bitirip bitirmediğini **bilmez** |

- Yalnızca profil sahibi isterse, yalnızca listeyi oku. **İlan, şirket ve profil sayfası açma.** En fazla 3 liste sayfası, sayfalar arasında 5-10 saniye. Bu sayfalar o günün LinkedIn aramasından düşer: aynı gün başka arama yapma.
- İlanın adresini bağlantıdaki kimlikle kur: `https://www.linkedin.com/jobs/view/<kimlik>/`. Kimlik görünmüyorsa o satırı atla, sayısını söyle.
- "Clicked apply" listesini **kaydetme**: profil sahibine "bunlara başvurmuş muydun?" diye tek seferde sor. Cevap gelene kadar bu ilanlara başvurma.
- "Did you hear back?" ve "Did you finish applying?" düğmelerine basma.
- "Uyarı görürsen" bölümü burada da geçerlidir: dur, kalanını okuma.

## Başvuru düğmesi (`/jobs/view/<kimlik>/`)

| Düğme | Nereye |
|---|---|
| "Apply" ve yanında dışarı ok (bağlantı, adı "Apply on company website") | Şirketin sitesi. Açılan adrese göre `_common.md` tablosu |
| "Easy Apply" | "Burada başvurulur mu?" tablosu. Yanlışlıkla açılırsa: çarpı → "Discard" |
