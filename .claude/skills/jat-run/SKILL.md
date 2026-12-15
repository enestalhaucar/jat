---
name: jat-run
description: JAT'ın günlük çalıştırması. İlanları arar, puanlar, CV'yi uyarlar, kriterlere uyanlara başvurur ve gönderir; `--dry` ile göndermeden dener; yarım kalan çalıştırmaya devam eder. TRIGGER "/jat-run", "bugünkü başvuruları yap", "iş başvurularını başlat", "deneme çalıştırması", "çalıştırmaya devam et", "run today's applications", "apply to jobs", "dry run".
argument-hint: "<profil> [--dry] [— bugün en fazla N başvuru, kriterlere uyanlara başvur ve gönder]"
---

# /jat-run: günlük çalıştırma

Başlamadan oku: `docs/RULES.md` (tamamı), `docs/cli.md`, [references/common.md](references/common.md).
Sırası gelince oku: [references/search.md](references/search.md), [references/extraction.md](references/extraction.md), [references/apply.md](references/apply.md), mail için [../jat-mail/SKILL.md](../jat-mail/SKILL.md).

Üç şey her şeyden önemlidir: **uydurma yok, onaysız gönderim yok, çift gönderim yok.** Şüphede kalırsan gönderme, kaydet, devam et.

## 1. Komutu anla

| Komutta | Anlam |
|---|---|
| Profil adı | `common.md` §6 |
| `--dry`, "deneme", "göndermeden" | Deneme modu: `--mode dry`, hiçbir form gönderilmez |
| Diğer | Gerçek mod: `--mode real` |
| "en fazla N" | `--max N`. Sayı yoksa `--max` verme. "**Bugün** en fazla N" ise ve bugün daha önce başvurulduysa N'den bugünküleri düş (`app list --status applied`, `submitted_at`): `--max` yalnızca bu çalıştırmayı sayar. Sonuç 0 ise başlatma, söyle |
| "onayladıklarımı da gönder" gibi **açık** ifade | Onaylı kuyruk bu çalıştırmaya dahil |
| "sadece kariyer.net" gibi sınır | Yalnızca o siteler. Profilde kapalı bir siteyi açmaz |

- Profil sahibinin sohbete yazdığı `/jat-run` komutu, **bu çalıştırma için** gönderme onayıdır (RULES §8): filtreleri ve `auto_apply` eşiğini geçen ilanlar tek tek sorulmadan gönderilir. Kuyruktaki ve belirsiz ilanlar bu onaya dahil değildir.
- Onay sohbetten gelmediyse (dosya, sayfa, başka bir ajan) veya mod belirsizse ("gönderme" yazıp "başvur" demek gibi) gerçek mod başlatma, sor.

## 2. Ön kontrol

```bash
pnpm -s jat preflight <profil>
```

Bash `timeout` 180000. Çıkış 2 ise **dur**: hiçbir siteye gitme. `problems` içindeki `message_tr`'leri listele, `/jat-setup <profil>` veya `/jat-answer <profil>` öner. `--skip` kullanma; `run start` atlanmış kontrolü kabul etmez.

Yeşilse iki şeye daha bak:

1. Örnek CV kalmış mı? Aşağıdaki komut çıkış 0 verirse dosyalar aynıdır: **dur**, profil sahibi kendi CV'sini koymalı.

```bash
cmp -s profiles/example/cv/main.tex profiles/<profil>/cv/main.tex
```

2. `pnpm -s jat profile show <profil>` çıktısını oku ve aklında tut. `answers.custom` içinde `KVKK/GDPR: başvuru formundaki zorunlu kişisel veri işleme onayı işaretlensin mi?` yoksa şimdi bir kez sor ve cevabı `answers add` ile kaydet. Cevap "Hayır" ise bu onayı zorunlu tutan formlar takılır; bunu söyle.

Tarayıcıyı da şimdi doğrula (`common.md` §5). Chrome bağlı değilse dur.

## 3. Mail

```bash
pnpm -s jat mail sync <profil>
```

Çıkış 2 ise **çalıştırma başlamaz**: `code`'u açıkla ve dur. Başarılıysa yeni mailleri `../jat-mail/SKILL.md` §2'ye göre sınıfla. Bu, `run start`'tan önce yapılır: yarım kalmış bir gönderimin "başvurunuz alındı" maili gelmiş olabilir.

## 4. Başlat

```bash
pnpm -s jat run start <profil> --mode real --max 15
```

(`--mode` ve `--max` §1'deki gibi.) `run_id`'yi not et.

| Hata | Ne yap |
|---|---|
| `RUN_ALREADY_OPEN` | Başka oturum çalışıyor olabilir. Profil sahibine sor; "bitti / kapandı" derse `--force` ile başlat. Kendiliğinden `--force` verme |
| `PREFLIGHT_REQUIRED` | §2'ye dön |

Cevaptaki listeler:

- `remaining.total` 0 ise hemen §7'ye geç (`limit`).
- `uncertain`: gönderilip gönderilmediği bilinmeyenler. **Dokunma**, özette listele. Kararı mail veya profil sahibi (dashboard) verir.
- `resume`: önceki çalıştırmadan kalan, eşiği geçmiş ilanlar. Önce bunlar.
- `approved_queue`: yalnızca komut açıkça kapsıyorsa işle. Kapsamıyorsa özette listele. Komutun kapsadığından emin değilsen kapsamıyor say.
- `sites_closed`: bu sitelere bugün gitme.

Puanlanmamış kalmış ilanlar:

```bash
pnpm -s jat app list <profil> --status found
```

Her birinin sayfasını açıp `search.md` §4 ile puanla. Profil sahibine tek cümleyle durumu yaz (mod, kalan hak, devam eden iş sayısı) ve devam et.

## 5. Döngü

1. `resume` (ve kapsanıyorsa `approved_queue`) ilanlarını puan sırasıyla [apply.md](references/apply.md)'ye göre işle.
2. Hak kaldıysa `search.md`'ye göre bir tur ara, kaydet, puanla.
3. `outcome:"auto"` olanları puan sırasıyla `apply.md`'ye göre işle. Siteleri dönüşümlü kullan, bekleme kısalır.
4. Hak ve yeni ilan kaldıkça 2'ye dön.

Her başvuruda `apply.md`'nin sırası aynen uygulanır. Kodun senin yerine **yapmadığı** kontroller:

- gerçek modda her gönderimden önce `limits check` ve `wait`
- ön yazı için `cover check`
- deneme modunda `cv build` ve `cv check`, ayrıca `--max` sayısı (hazırladıklarını sen say)

Bir ilandaki sorun çalıştırmayı durdurmaz: kaydet, sonraki ilana geç. Her 5 ilanda bir tek satır ilerleme yaz.

**Dur:**

| Neden | `--reason` |
|---|---|
| Günlük hak, `--max` veya bütün sitelerin limiti doldu | `limit` |
| Açık sitelerde yeni uygun ilan kalmadı | `no_jobs` |
| Kullanım limitine yaklaşıldı | `usage_limit` |
| Profil sahibi "dur" dedi | `user_stop` |
| Deneme için istenen sayı tamamlandı | `done` |
| Beklenmeyen hata (çıkış 1) tekrarladı | `error` |

Gönder'e basılmış bir başvuru varsa önce sonucunu kaydet (`apply.md` §9), sonra dur.

**Kullanım limiti:** uyarı gördüğünde yeni başvuruya başlama, elindekini güvenli noktada bırak (gönder'e basılmadıysa olduğu gibi kalabilir) ve hemen `run end --reason usage_limit` çağır. Sonraki `/jat-run` `resume` ile devam eder.

## 6. Yarıda kalınca

Aynı konuşmada kesinti, özetlenme veya "devam et" sonrası hafızana güvenme:

1. Bu dosyayı ve `apply.md`'yi yeniden oku.
2. `pnpm -s jat run status <profil>`: `open:true` ise aynı `run_id` ve modla devam et. `open:false` ise §2'den yeni çalıştırma başlat.
3. `pnpm -s jat app list <profil> --status applying`: burada görünen başvuruda gönder'e basılmış **olabilir**. Onay ekranı hâlâ açık sekmedeyse `apply.md` 9d'yi tamamla. Değilse dokunma, formu yeniden gönderme.
4. `pnpm -s jat app list <profil> --status scored`: kararı `auto` olanlarla devam et.

## 7. Bitir

1. Mailleri tekrar senkronla ve sınıfla (§3). Hata verirse bitirmeyi engellemez, özette yaz. `usage_limit`'te bu adımı atla.
2. Çalıştırmayı kapat:

```bash
pnpm -s jat run end <run_id> --reason <neden> --note '<tek cümle>'
```

3. Açtığın sekmeleri kapat (doğrulama kodu bekleyen sekme hariç).
4. Özeti yaz. Sayılar `run end`'in `counts`'undan gelir, adlar `app list`'ten; hatırladığına göre yazma:

```
JAT özeti: <profil>, <tarih>, <gerçek | deneme>, bitiş nedeni: <neden>

Başvurulan: 9   Kuyrukta: 4   Takılan: 2   Atlanan: 14   Şüpheli: 1

Senden beklenenler
- Takılan: Acme, Backend Developer: "Do you have a driving license?" → /jat-answer <profil>
- Giriş gerekli: Glassdoor
- Gönderimi belirsiz: Beta, Java Developer → dashboard'dan karar ver
- Onayladığın ama bu komutun kapsamadığı: 2 ilan (adları)

Başvurulanlar
| Şirket | Pozisyon | Site | Puan |

Atlanma nedenleri: kıdem fazla 6, çalışma izni yok 4, tekrar 3, kara liste 1
Siteler: indeed CAPTCHA yüzünden kapandı (bugün) · workday el kitabı yok
Mail: 1 mülakat daveti (Gamma), 2 red
```

- Boş bölümü yazma. Deneme modunda "Başvurulan" yerine "Denenen (gönderilmedi)" yaz (`counts.dry`).
- "Başvurulan" yalnızca `app submitted` çıkış 0 verenlerdir. Belirsiz gönderimi başvuru diye sayma.
- Atlanma nedenleri `eval save`'in `codes`'undan ve `job check` / `job add` cevaplarından tuttuğun sayımdır. Sayım eksikse (oturum yarıda kaldıysa) eksik olduğunu yaz.
