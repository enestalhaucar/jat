# Glassdoor

Anahtar (arama ve ilan): `glassdoor`. "Easy Apply" formu Indeed'indir: limit ve olaylarda **`indeed`** kullan. Doğrulama: 2026-12-15, `www.glassdoor.com`.

## Arama

Adres, kelimelerin harf sayısını içerir:

```
https://www.glassdoor.com/Job/<yer>-<sorgu>-jobs-SRCH_IL.0,<a>_<yer kodu>_KO<a+1>,<b>.htm?sortBy=date_desc&fromAge=<gün>
```

- `<yer>` ve `<sorgu>` küçük harf, boşluklar tire. `a` = yerin uzunluğu, `b` = `a + 1 +` sorgunun uzunluğu.
- Türkiye: `turkey`, `IN238`. Örnek: `turkey-backend-developer-jobs-SRCH_IL.0,6_IN238_KO7,24.htm`
- Remote: `remote`, `IS11047`. Örnek: `remote-backend-developer-jobs-SRCH_IL.0,6_IS11047_KO7,24.htm`. Çıkanların çoğu ABD ilanıdır; bölge kısıtını ilanda ara.
- `fromAge`: 1, 3, 7, 14, 30.
- "Your search … had limited or no results, but similar jobs are listed" yazıyorsa arama daralmıştır; alttaki "Similar jobs" aramanın sonucu değildir.
- Adres çalışmazsa arama kutularını kullan: kelime, yer, Enter. Yer listesinde ülke olan "Turkey"i seç; "Turkey, TX" gibi ABD kasabaları da çıkar.

| Bilgi | Yeri |
|---|---|
| Kart | `li[data-test="jobListing"]`, kimlik `data-jobid` |
| Başlık, yer, yaş | `[data-test="job-title"]`, `[data-test="emp-location"]`, `[data-test="job-age"]` |
| İlan adresi (kaydedilecek) | Başlık bağlantısının `?` öncesi + `?jl=<kimlik>` |

Türkiye'deki ilanların çoğu Indeed'de de var. `job check` bunları tekrar olarak yakalar, normaldir.

"Desired minimum salary", "Tailor my resume" ve "Get insights" kutularına dokunma.

## Başvuru düğmesi

| Düğme | Nereye |
|---|---|
| "Easy Apply" | **Yeni sekmede** `smartapply.indeed.com`. `tabs_context_mcp` ile yeni sekmeyi bul, [indeed.md](indeed.md) "Form" bölümünü uygula |
| "Apply on employer site" (`data-test="applyButton"`) | Şirketin sitesi. Açılan adrese göre `_common.md` tablosu |

Sayfa yüklenirken içerik kayar. Düğmeye koordinatla değil `find` ref'iyle tıkla.
