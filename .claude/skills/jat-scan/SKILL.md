---
name: jat-scan
description: Yalnızca ilan arar ve puanlar; CV hazırlamaz, form doldurmaz, başvurmaz. Uygun çıkanlar bir sonraki /jat-run'da işlenir. TRIGGER "/jat-scan", "ilanlara bak", "ilan tara", "başvurmadan ara", "uygun iş var mı", "scan jobs", "find jobs without applying".
argument-hint: "<profil> [site veya rol sınırı]"
---

# /jat-scan: ara ve puanla, başvurma

Başlamadan oku: `docs/RULES.md`, `docs/cli.md`, [common.md](../jat-run/references/common.md), [search.md](../jat-run/references/search.md), [extraction.md](../jat-run/references/extraction.md).

Bu komut gönderme onayı **değildir**. `app prepare`, `app applying`, `app dry-done`, `app submitted` ve `run start` burada çağrılmaz. Başvuru formu açılmaz.

1. **Ön kontrol:** `pnpm -s jat preflight <profil>` (Bash `timeout` 180000). Kırmızıysa sorunları listele ve dur, hiçbir siteye gitme.
2. **Açık çalıştırma var mı:** `pnpm -s jat run status <profil>`. `open:true` ise başka bir oturum aynı sitelerde çalışıyor olabilir, profil sahibine sor.
3. **Kapalı siteler:** her site için:

```bash
pnpm -s jat limits check <profil> --site <site>
```

   `SITE_CLOSED_CAPTCHA` veya `SITE_CLOSED_ERRORS` ise siteyi atla. Neden CAPTCHA ise profil sahibine söyle: kendisi çözüp dashboard > Genel bakış'tan siteyi yeniden açabilir. Günlük başvuru limitinin dolması taramayı engellemez.

4. **Kalanlar:** `pnpm -s jat app list <profil> --status found` listesindeki puanlanmamış ilanları puanla.
5. **Ara, kaydet, puanla:** `search.md`. Profil sahibi sayı vermediyse yaklaşık 25 yeni ilanda dur.
6. **Özet:**

```
Tarama: <profil>, <tarih>
Yeni ilan: 23   Uygun: 6   Kuyrukta: 5   Atlanan: 12

Uygun (sonraki /jat-run'da başvurulur)
| Puan | Şirket | Pozisyon | Lokasyon | Neden |

Kuyrukta (dashboard'dan onaylayabilirsin)
| Puan | Şirket | Pozisyon | Belirsiz olan |

Atlanma nedenleri: …
Atlanan siteler: …
```

Uygun ilanların bir sonraki gerçek `/jat-run`'da tek tek sorulmadan gönderileceğini söyle. Profil sahibi bir ilanı istemiyorsa `blacklist add` ile ekle:

```bash
pnpm -s jat blacklist add <profil> --type job --value '<ilan URL>' --reason 'istemiyorum'
```
