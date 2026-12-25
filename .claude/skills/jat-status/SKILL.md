---
name: jat-status
description: JAT'ın durumunu özetler, hiçbir şeyi değiştirmez - son çalıştırma, takılanlar, onaylı kuyruk, mülakat ve teklifler, profil sahibinden beklenenler. TRIGGER "/jat-status", "durum ne", "kaç başvuru yapıldı", "takılan var mı", "başvurular ne durumda", "application status", "what is blocked".
argument-hint: "<profil>"
---

# /jat-status: durum

Salt okunur. Siteye gitme, mail çekme, durum değiştirme. Ortak kurallar: [common.md](../jat-run/references/common.md).

```bash
pnpm -s jat run status <profil>
pnpm -s jat app list <profil> --status interview,offer
pnpm -s jat blocked list <profil> --open
pnpm -s jat app list <profil> --status blocked,applying
pnpm -s jat queue list <profil>
pnpm -s jat mail pending <profil>
pnpm -s jat update check
```

Yorumla:

- `run:null` → henüz çalıştırma yok. `open:true` → sürüyor (veya yarıda kalmış), sayılar canlı.
- `status_reason:"AWAITING_CODE"` → site gönderimden sonra e-posta kodu istedi. Profil sahibi kodu siteye kendisi girer, sonra **dashboard'dan** karar verir. Tekrar başvurma önerme.
- `status_reason:"UNCERTAIN_SUBMIT"` → gönderilip gönderilmediği bilinmiyor. Siteden veya mailden bakıp **dashboard'dan** karar vermesi gerekir. Tekrar başvurma önerme.
- `applying` ve açık çalıştırma yok → gönderim yarıda kalmış, aynı uyarı.
- `queue list` içinde `approved:true` → onaylanmış. Gönderilmesi için komutta açıkça söylenmeli: `/jat-run <profil> — … kuyrukta onayladıklarımı da gönder`.
- `mail pending` boş değilse → `/jat-mail <profil>`.
- `update check` → `available:true` ise en sona bir satır: yeni sürüm ve en önemli değişikliği (common.md §8). Güncelleme yalnızca profil sahibi isterse.

Çıktı, en önemli en üstte, boş bölüm yok:

```
<profil>: son çalıştırma <tarih>, <mod>, <bitiş nedeni>: 9 başvuru, 4 kuyruk, 2 takıldı

Önce bunlar
- Mülakat: Gamma, Backend Developer

Senden beklenenler
1. 2 soru cevap bekliyor → /jat-answer <profil>
2. Glassdoor'a giriş yap
3. Gönderimi belirsiz: Beta, Java Developer → dashboard
4. Kuyrukta 5 ilan onay bekliyor, 2 onaylı ilan gönderilmedi
```

Dashboard: `pnpm dev`, sonra http://127.0.0.1:4317.
