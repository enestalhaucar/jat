# LinkedIn

Anahtar: `linkedin`. Doğrulama: 2026-12-15. "Easy Apply" 5 sayfalık formun 2. sayfasına kadar açıldı ve silindi, gönderilmedi.

## Bu sitede başvuru gönderilmez

**LinkedIn yalnızca arama için kullanılır.** Başvuru, şirketin kendi sitesine giden ilanlarda o sitede yapılır.

"Easy Apply" ilanlarına başvurma, nedeni:

- Formda dosya alanı yok. "Upload resume" düğmesi yalnızca yerel dosya seçiciyi açıyor, `file_upload` kullanılamıyor. Geriye LinkedIn'de kayıtlı eski bir CV'yi seçmek kalıyor; onun profil sahibinin şu anki CV'si olduğu doğrulanamaz (RULES §6.0).
- LinkedIn otomasyonu yasaklıyor; hesabın kısıtlanma riski en çok burada.

Uygun bir "Easy Apply" ilanı `auto` çıkarsa: `blocked add --reason OTHER_STOP --text 'LinkedIn Easy Apply: CV yüklenemiyor, elle başvur'`. Özette ilan adresiyle "elle başvurabileceklerin" altında yaz.

Profil sahibi elle başvurduktan sonra dashboard'da (Takılanlar, Kuyruk veya başvurunun sayfası) **"Kendim başvurdum"** düğmesine basar. Basmazsa aynı ilan şirketin kendi sitesinde bulunduğunda JAT ikinci kez başvurabilir ve gelen mailler eşleşmez. Bu düğmenin komutu yoktur: "başvurdum" derse dashboard'a yönlendir, `--to retry` ile çözme.

## Arama

```
https://www.linkedin.com/jobs/search/?keywords=<sorgu>&geoId=<yer kodu>&f_TPR=r604800&f_WT=2&sortBy=DD
```

- **Yeri `geoId` ile ver.** `location=European Union` gibi bir metin yok sayılıyor, LinkedIn hesabın kendi ülkesinde arıyor. Sonuçların üstünde yazan yeri (ör. "European Union") mutlaka kontrol et.

| Yer | `geoId` | Durum |
|---|---|---|
| Avrupa Birliği | `91000000` | Denendi, 2026-12-15 |
| Türkiye | `102105699` | Denenmedi. Hesap Türkiye'deyse `location=Turkey` çalışıyor |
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
| İlan kimliği | Adresteki `currentJobId` |
| İlan adresi (kaydedilecek) | `https://www.linkedin.com/jobs/view/<kimlik>/` |
| Kolay başvuru | Kartta "Easy Apply" |
| Çalışma şekli | Yerin yanındaki parantez: "(Remote)", "(Hybrid)", "(On-site)" |

İlan metnini okumak için `/jobs/view/<kimlik>/` sayfasını aç, "… more"u genişlet.

## Başvuru düğmesi (`/jobs/view/<kimlik>/`)

| Düğme | Nereye |
|---|---|
| "Apply" ve yanında dışarı ok (bağlantı, adı "Apply on company website") | Şirketin sitesi. Açılan adrese göre `_common.md` tablosu |
| "Easy Apply" | Yukarıdaki kural: başvurma |

Yanlışlıkla "Easy Apply" açılırsa: çarpı → "Discard". "Save" taslak bırakır, "Submit application" gönderir.
