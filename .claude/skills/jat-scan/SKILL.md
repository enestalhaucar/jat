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
5. **Ara, kaydet, puanla:** `search.md`; önce şirketlerin kariyer sayfaları (`boards scan`, §2.1), sonra iş siteleri. Profil sahibi sayı vermediyse yaklaşık 25 yeni ilanda dur. Sitede "Applied" / "Başvuruldu" görünen ilanı `search.md` §3'teki gibi `job applied-elsewhere` ile kaydet, sayısını tut; "Yeni ilan" sayısına katma.
6. **Özet:**

```
Tarama: <profil>, <tarih>
Yeni ilan: 23   Uygun: 6   Kuyrukta: 5   Atlanan: 12

Uygun (sonraki /jat-run'da başvurulur)
| Puan | Şirket | Pozisyon | Lokasyon | Neden |

Kuyrukta (dashboard'dan onaylayabilirsin)
| Puan | Şirket | Pozisyon | Belirsiz olan |

Zaten başvurmuşsun: 2 (kaydettim, başka siteden de başvurulmaz)
Atlanma nedenleri: …
Atlanan siteler: …
```

**Az ilan çıktıysa nedenini söyle ve tek bir somut öneri ver.** "Uygun ilan yok" deyip bırakma. Sayılara bak:

| En çok eleyen | Öneri |
|---|---|
| `SENIORITY_ABOVE_RANGE` | Kaç ilanın bir yıl farkla kaçtığını say. "Deneyim payını 2'den 3'e çıkarırsan bu 4 ilan da girer." Aradaki fark büyükse önerme |
| `TECH_NO_OVERLAP` | CV'de olup profilde olmayan teknoloji var mı bak, varsa eklemeyi öner |
| `LANGUAGE_NOT_ALLOWED` | Hangi dil olduğunu yaz. Profil sahibi o dili bilmiyorsa önerme |
| `REMOTE_REGION_UNKNOWN` (kuyrukta) | Dashboard'dan bakıp onaylayabileceğini söyle |
| Arama zaten az sonuç döndürdü | Aranmayan rol adını (ör. "Mobile Engineer") veya daha geniş uzaktan bölgeyi öner |

Ayarı kendin değiştirme. Profil sahibi "olur" derse `profile set` ile yaz.

Uygun ilanların bir sonraki gerçek `/jat-run`'da tek tek sorulmadan gönderileceğini söyle. Profil sahibi bir ilanı istemiyorsa `blacklist add` ile ekle:

```bash
pnpm -s jat blacklist add <profil> --type job --value '<ilan URL>' --reason 'istemiyorum'
```
