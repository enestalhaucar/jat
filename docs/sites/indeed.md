# Indeed

Anahtar: `indeed`. Doğrulama: 2026-12-15, `tr.indeed.com`. Form "gözden geçir" sayfasına kadar yürütüldü, gönderilmedi.

## Arama

```
https://tr.indeed.com/jobs?q=<sorgu>&l=<yer>&sort=date&fromage=<gün>&start=<0, 10, 20>
```

- `l`: `Türkiye` veya şehir (`İstanbul`). `Uzaktan` yazmak sonuçları uzaktan işlere **daraltmadı**; uzaktan olup olmadığını ilan metninden oku.
- `fromage`: 1, 3, 7, 14.
- "Keşfettiğin iş ilanlarına benzer" başlığının altındakiler aramanın sonucu değildir (staj, ilgisiz roller çıktı). Almasan da olur.
- "Bu aramayı ilk gören sen ol" penceresi çıkarsa çarpıyla kapat, e-posta alarmını açma.

| Bilgi | Yeri |
|---|---|
| İlan kimliği | Kart başlığı `a[data-jk]`, veya adresteki `vjk` |
| Şirket, yer | `[data-testid="company-name"]`, `[data-testid="text-location"]` |
| İlan adresi (kaydedilecek) | `https://tr.indeed.com/viewjob?jk=<kimlik>` |
| Kolay başvuru | Kartta "Kolayca başvur" |
| **Sahte kart** | Bazı sonuç sayfalarında bir kartın kopyası, sıralı veya düzenli onaltılık kimlikle çıkar (`123456789abcdef0`, `fedcba9876543210`, `0f1e2d3c4b5a6978`, `a1b2c3d4e5f67890`; görüldü, 2026-12-21 ve 2026-12-23). Bu kimlikleri kaydetme, açma; aynı başlığın gerçek kimlikli kartını kullan |
| **Zaten başvurulmuş** | Kartta veya ilan sayfasında "Başvuruldu" / "Applied" (beklenen yazı, doğrulanmadı; ilk gören özette tam metni yazar). Başvurma, `job applied-elsewhere` ile kaydet (`search.md` §3), sonraki ilana geç |

`/rc/clk` ve `/pagead/clk` adreslerini kaydetme, yukarıdaki adresi kur.

## Daha önce başvurulanlar listesi (doğrulanmadı)

`/jat-setup` §7 buraya bakar. Henüz kimse görmedi: hesap menüsünde "İşlerim" ("My jobs"), içinde "Başvurulan" ("Applied") sekmesi beklenir. **Adresi tahmin edip yazma**, menüden git.

- Yalnızca liste okunur: pozisyon, şirket, yer, tarih ve ilan kimliği (`jk`). İlan sayfası açma, en fazla 3 liste sayfası. Satırdaki "Başvurunun durumunu güncelle", "Arşivle" gibi düğmelere dokunma.
- Adresi `https://tr.indeed.com/viewjob?jk=<kimlik>` olarak kur. Kimlik görünmüyorsa o satırı atla, sayısını söyle.
- Listede "Şirket sitesinde başvuruldu" gibi profil sahibinin kendi işaretlediği satırlar da olabilir; site başvurulmuş gösterdiği için onları da al.
- **İlk gören çalıştırma kaydeder:** gerçek adres, sekmenin adı, satırda ne yazdığı, tarihin biçimi. Özette "Indeed el kitabına eklenecek" başlığıyla, tarihle yaz; profil sahibi isterse bu bölümü düzelt ve "doğrulanmadı"yı kaldır.

## Başvuru düğmesi

| Düğme | Nereye |
|---|---|
| "Indeed ile Başvur" | Aynı sekmede `smartapply.indeed.com`. Bu dosyadaki form |
| "Şirket Sitesinden Başvur" | `/applystart` üzerinden şirketin sitesi. Açılan adrese göre `_common.md` tablosu |

## Form (`smartapply.indeed.com`)

Adımlar ilana göre değişir. Üstte yüzde gösterir.

1. **CV** (`…/resume-selection`): iki kart olabilir. **"Indeed CV'ni kullan" seçili gelebilir**; bu, Indeed'in profilden ürettiği CV'dir, senin dosyan değildir. Dosya alanı gizlidir: `data-testid="resume-selection-file-resume-radio-card-file-input"` (PDF, DOC, DOCX; `find` onu "Dosya seç" adıyla verir). `file_upload` ile `cv_pdf_target`'ı yükle. Yükleyince o kart kendiliğinden seçilir: kartta dosya adının, "Az önce yüklendi" yazısının ve doğru sayfa sayısının göründüğünü doğrula (2026-12-15'te denendi). "CV seçenekleri" ve "Farklı bir dosya yükle"ye tıklama. Sonra "Devam et" (sayfanın altında, kaydırman gerekir; sayfada gizli kopyaları var, `find` yerine ekrandaki düğmeye tıkla).
2. **İşverenin soruları** (`…/questions/1`, `/2`…): zorunlular `*` ile işaretli. Görülen sorular: teknoloji yılı, haftada kaç gün ofis, maaş beklentisi (serbest metin), şehir. Evet/hayır soruları "True / False" olarak çıkabilir. "Devam".
3. **Ön yazı** (görüldü, 2026-12-16): ayrı adım değil, gözden geçirme sayfasında "Destekleyici belgeler" > "Ekle". Açılan sayfada "Ön yazı yaz" kutusu (4000 karakter), altta "Devam" gözden geçirmeye döner. Bu bölüm her ilanda yoktur; yoksa ön yazı dosyası bırakma. İş deneyimi adımı da olabilir (görülmedi).
4. **Başvurunu gözden geçir** (`…/review-module`): son sayfa.
   - İletişim e-postası **Indeed hesabının** adresidir. `profile.email` veya `email_aliases` listesinden biri olmalı (`_common.md`, "E-posta adresi"). İkisi de değilse gönderme: `OTHER_STOP`, "Indeed hesabının e-postası başvuru e-postası değil: dashboard > Ayarlar > Diğer e-posta adreslerin listesine ekle veya Indeed'de değiştir".
   - "… ilanları hakkında bilgilendirme e-mail'i al" anahtarı bazen açık gelir: kapalı olduğunu doğrula, açıksa kapat.
   - "İşverenin soruları" ve CV önizlemesi bu sayfada yeniden görünür: cevapları `answers.json` ile karşılaştır, seçmeli olanları da (2026-12-16: "Other" yerine "Friends" işaretlenmişti). Yanlışsa bölümün "Düzenle"si, sonra "Güncelle". Kanıt görüntüsünü cevaplar ve gönder düğmesi aynı ekrandayken al (CV önizlemesi uzundur, bülten anahtarına `scroll_to` ile in).

**Gönder düğmesi:** "Başvurunu gönder" (`data-testid="submit-application-button"`). "Devam et", "Devam" ve "Kaydet ve kapat" göndermez.

Sayfadan çıkarken "Leave site?" uyarısı çıkabilir; gönderilmemiş formda `navigate` ile `force: true` kullan.

**Onay ekranı** (ilk gerçek başvuru, 2026-12-15): adres `…/indeedapply/form/post-apply`, sayfa başlığı "Başvurun gönderildi | Indeed", büyük yazıyla "Başvurunuz gönderildi!" ve "… adresine bir onay e-mail'i göndereceğiz". CAPTCHA veya kod çıkmadı. "Önerilen işleri etkinleştir"e basma.

**CAPTCHA** (görüldü, 2026-12-15, aynı gün ikinci form): son sayfada gönder düğmesinin üstünde "Ben robot değilim" kutusu, düğme soluk. İşaretleme. `site event --type captcha` ve `blocked add --reason CAPTCHA`; sekmeyi **açık bırak** ve profil sahibine hemen yaz: form dolu, kutuyu işaretleyip gönderebilir, sonra dashboard'da "Kendim başvurdum"a basar. Başka işe yeni sekmede devam et.

**Konum adımı** (görüldü, 2026-12-16): bazı ilanlarda form CV'den önce "Konumunu ekle" (`…/profile-location`) ile açılır. Şehir dolu gelir; "Posta kodu" ve "Açık adres" yıldızsızsa isteğe bağlıdır: boş bırak, "Devam et".

**Adres soruları** (görüldü, 2026-12-15): bazı işverenler "Address", "State/Province", "Postal/ZIP" zorunlu ister. Profilde yalnızca şehir vardır: cevap bankasında yoksa `QUESTION_NOT_IN_BANK`, şehirden tahmin etme.
