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
https://www.linkedin.com/jobs/search/?keywords=<sorgu>&location=Turkey&f_TPR=r604800&sortBy=DD
```

- `f_TPR`: `r86400` (24 saat), `r604800` (hafta).
- Adres `/jobs/search-results/` olarak değişir ve "AI-powered job search" açılır; filtrelerin bir kısmı kaybolabilir. "Remote" ve bölge için sayfadaki "Workplace type" filtresini kullan (denenmedi).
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
