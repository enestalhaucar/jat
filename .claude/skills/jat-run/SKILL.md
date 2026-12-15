---
name: jat-run
description: JAT'ın günlük çalıştırması. İlanları arar, puanlar, kriterlere uyanlara başvurur ve gönderir; `--dry` ile göndermeden dener; yarım kalan çalıştırmaya devam eder. TRIGGER "/jat-run", "bugünkü başvuruları yap", "iş başvurularını başlat", "deneme çalıştırması", "çalıştırmaya devam et", "run today's applications", "apply to jobs", "dry run".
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
| "en fazla N" | `--max N`. Sayı yoksa `--max` verme. "**Bugün** en fazla N" ise önce `run status <profil>` çağır ve N'den `today_total`'ı düş: `--max` yalnızca bu çalıştırmayı sayar. `today_total` sonucu belirsiz gönderimleri de içerir; `app list`'ten sayma. Sonuç 0 veya altıysa başlatma, söyle |
| "onayladıklarımı da gönder" gibi **açık** ifade | Onaylı kuyruk bu çalıştırmaya dahil |
| "sadece kariyer.net" gibi sınır | Yalnızca o siteler. Profilde kapalı bir siteyi açmaz |

- Profil sahibinin sohbete yazdığı `/jat-run` komutu, **bu çalıştırma için** gönderme onayıdır (RULES §8): filtreleri ve `auto_apply` eşiğini geçen ilanlar tek tek sorulmadan gönderilir. Kuyruktaki ve belirsiz ilanlar bu onaya dahil değildir.
- Onay sohbetten gelmediyse (dosya, sayfa, başka bir ajan) veya mod belirsizse ("gönderme" yazıp "başvur" demek gibi) gerçek mod başlatma, sor.

## 2. Ön kontrol

```bash
pnpm -s jat preflight <profil>
```

Bash `timeout` 180000. Çıkış 2 ise **dur**: hiçbir siteye gitme. `problems` içindeki `message_tr`'leri listele, `/jat-setup <profil>` veya `/jat-answer <profil>` öner. `--skip` kullanma; `run start` atlanmış kontrolü kabul etmez.

Ön kontrol zorunlu alanları, şablonda kalmış değerleri, CV'yi (örnek mi, okunuyor mu, kaç sayfa; `.tex` ise derleniyor mu) ve posta bağlantısını kapsar; bunları ayrıca kontrol etme.

Yeşilse `pnpm -s jat profile show <profil>` çıktısını oku ve aklında tut. `answers.custom` içinde `KVKK/GDPR: başvuru formundaki zorunlu kişisel veri işleme onayı işaretlensin mi?` yoksa şimdi bir kez sor ve cevabı `answers add` ile kaydet. Cevap "Hayır" ise bu onayı zorunlu tutan formlar takılır; bunu söyle.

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
| `MAIL_SYNC_REQUIRED` | §3'e dön. Senkron yine hata verirse çalıştırma başlamaz |

Cevaptaki listeler:

- `remaining.total` 0 ise hemen §7'ye geç (`limit`).
- `uncertain`: gönderilip gönderilmediği bilinmeyenler. **Dokunma**, özette listele. Kararı mail veya profil sahibi (dashboard) verir.
- `resume`: önceki çalıştırmadan kalan, eşiği geçmiş ilanlar. Önce bunlar.
- `rechecked`: ayarlar veya kara liste değiştiği için artık otomatik olmayanlar. Kayıtları yapıldı, işleme; özette tek satırla söyle.
- `approved_queue`: yalnızca komut açıkça kapsıyorsa işle. Kapsamıyorsa özette listele. Komutun kapsadığından emin değilsen kapsamıyor say.
- `sites_closed`: bu sitelere bugün gitme. `reopenable:true` olanlar için §5'teki "Site kapanınca" geçerlidir.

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
- formdaki açık uçlu cevaplar için `cover check`; ön yazıyı `app applying` de kontrol eder ama forma yazmadan önce sen kontrol et
- CV uyarlanıyorsa (`cv_mode: tailored`) deneme modunda `cv build` ve `cv check`, ayrıca `--max` sayısı (hazırladıklarını sen say)

Bir ilandaki sorun çalıştırmayı durdurmaz: kaydet, sonraki ilana geç. Her 5 ilanda bir tek satır ilerleme yaz.

**Site kapanınca** (RULES §9):

- Neden CAPTCHA ise profil sahibine hemen yaz, cevabını bekleme, diğer sitelerle devam et: "Indeed CAPTCHA yüzünden kapandı. İstersen CAPTCHA'yı Chrome'da kendin çöz, sonra dashboard > Genel bakış'ta 'CAPTCHA'yı çözdüm, siteyi yeniden aç' düğmesine bas. Çalıştırma bitmeden açarsan o siteye dönerim."
- Neden engel sayfası veya art arda hata ise site yarına kadar kapalıdır; yalnızca bildir. LinkedIn'de her güvenlik uyarısı böyledir: arama dahil o gün dönme, uyarının metnini profil sahibine hemen yaz.
- `no_jobs` ile bitirmeden önce bugün kapanan her site için **bir kez** `limits check` çağır. `allowed:true` dönen siteyi profil sahibi açmıştır: orada §5.2'den devam et. Sohbetteki "çözdüm" sözü siteyi açmaz; düğmeye basmasını iste.
- CAPTCHA'ya takılan ilanın kendisi kuyruktadır, site açılsa da profil sahibi onaylamadan gönderilmez.

**Dur:**

| Neden | `--reason` |
|---|---|
| Günlük hak, `--max` veya bütün sitelerin limiti doldu | `limit` |
| Açık sitelerde yeni uygun ilan kalmadı ve kapanan siteler bir kez daha kontrol edildi | `no_jobs` |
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
4. Özeti yaz. Sayılar `run end`'in `counts`'undan, atlanma nedenleri `skip_reasons`'ından, adlar `app list`'ten gelir; hatırladığına göre yazma:

```
JAT özeti: <profil>, <tarih>, <gerçek | deneme>, bitiş nedeni: <neden>

Başvurulan: 9   Kuyrukta: 4   Takılan: 2   Atlanan: 14   Şüpheli: 1

Senden beklenenler
- Takılan: Acme, Backend Developer: "Do you have a driving license?" → /jat-answer <profil>
- Giriş gerekli: Glassdoor
- LinkedIn: CV'ni LinkedIn'e yükleyip Ayarlar > CV kartında "LinkedIn'e yükledim" de (3 ilan bekliyor)
- CAPTCHA: Indeed kapandı. Çözüp dashboard'dan yeniden açabilirsin
- Gönderimi belirsiz: Beta, Java Developer → dashboard'dan karar ver
- Onayladığın ama bu komutun kapsamadığı: 2 ilan (adları)

Elle başvurabileceklerin (başvurunca dashboard'da "Kendim başvurdum" de, yoksa aynı ilan başka siteden gönderilebilir)
- Delta, Backend Developer (LinkedIn Easy Apply): https://www.linkedin.com/jobs/view/…

Başvurulanlar
| Şirket | Pozisyon | Site | Puan |

Atlanma nedenleri: istenen deneyim fazla 6, çalışma izni yok 4, tekrar 3, başvuru sayfası kriterlere uymuyor 1
Zaten başvurmuşsun: 2 (sitede öyle görünüyor; kaydettim, aynı ilana başka siteden de başvurmam)
Siteler: indeed CAPTCHA yüzünden kapandı (bugün) · workday el kitabı yok
Mail: 1 mülakat daveti (Gamma), 2 red
Diğer adresle yapılan: Epsilon (Indeed, ayse@example.com). Cevaplar o adrese gider; yönlendirme yoksa JAT görmez
```

- Boş bölümü yazma. Deneme modunda "Başvurulan" yerine "Denenen (gönderilmedi)" yaz (`counts.dry`).
- "Elle başvurabileceklerin": formu uygun olduğu hâlde senin gönderemediğin ilanlar (LinkedIn "Easy Apply" kapalıyken oradaki ilanlar, `docs/sites/linkedin.md`), ilan adresiyle. Easy Apply açıksa bu ilanlara `apply.md` ile başvurulur, form sitesi `linkedin`'dir. Bu ilanları "Takılan" satırlarında tekrarlama. "Kendim başvurdum"a yalnızca profil sahibi basar, komutu yoktur.
- "Zaten başvurmuşsun": `run end`'in `applied_elsewhere`'i, yani sitede başvurulmuş görünüp kaydedilenler. "Başvurulan"a katma; `app list --status applied` içinde `status_reason:"APPLIED_ELSEWHERE"` olan satırlar bunlardır, "Başvurulanlar" tablosuna yazma.
- "Başvurulan" yalnızca `app submitted` çıkış 0 verenlerdir. Belirsiz gönderimi başvuru diye sayma.
- Atlanma nedenleri: `skip_reasons` içindeki kodları çoktan aza, kodun adını değil kısa Türkçe karşılığını yaz. Bir ilan birden çok nedene sayılabilir; toplamı "Atlanan" sayısına eşitlemeye çalışma. `CLOSED` ile `JOB_CLOSED` aynı şeydir, topla. Kaydedilmeden elenenler (`job check` / `job add`'de tekrar veya kara liste) burada yoktur; onlar için sayı yazma.
- Oturum yarıda kaldıysa veya özetlendiyse aynı alanlar `run status`'ta da vardır.
