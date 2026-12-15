# Lever

Anahtar: `lever` (`sites.company_ats` açıksa). Giriş istemez. Doğrulama: 2026-12-15, bir `jobs.lever.co` ilanının formu okundu, doldurulmadı.

Arama yeri değildir.

Adres: ilan `https://jobs.lever.co/<şirket>/<kimlik>`, form aynı adresin sonuna `/apply`. Kaydederken `/apply` olmadan yaz.

## Form

Tek sayfa.

| Alan | Not |
|---|---|
| Resume/CV | `input[name=resume]`. **Önce bunu yükle:** Lever CV'yi okuyup diğer alanları kendisi doldurabilir. Sonra her alanı kontrol et, yanlış okuduklarını düzelt |
| Full name, Email `✱` | `name`, `email` |
| Phone, Current location, Current company | Yer alanı öneri listesi açabilir, listeden seç |
| Links | `urls[LinkedIn]` gibi. Şirkete göre zorunlu olabilir |
| Şirketin soruları, Privacy Policy kutusu | `cards[...]`. Gizlilik onayı için `apply.md` KVKK kuralı |
| Additional information | `comments`. Ön yazı buraya |

**Gönder düğmesi:** "SUBMIT APPLICATION" (`#btn-submit`).

Lever hCaptcha kullanır. Gönder'e bastıktan **sonra** resimli soru açılabilir. Çözme: form henüz gitmemiş olabilir ama emin olamazsın, `apply.md`'de gönderim sonrası CAPTCHA kuralını uygula.
