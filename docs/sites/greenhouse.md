# Greenhouse

Anahtar: `greenhouse` (`sites.company_ats` açıksa). Giriş istemez. Doğrulama: 2026-12-15, bir `job-boards.greenhouse.io` ilanının formu okundu, doldurulmadı.

Arama yeri değildir. İlana LinkedIn, Indeed veya Glassdoor'dan gelinir.

Adres: `https://job-boards.greenhouse.io/<şirket>/jobs/<kimlik>`. Şirket sitesinde `?gh_jid=<kimlik>` ile gömülü de olabilir.

## Form

İlanla aynı sayfada, altta. Üstteki "Apply" yalnızca forma kaydırır.

| Alan | Not |
|---|---|
| First Name, Last Name, Email `*` | `#first_name`, `#last_name`, `#email` |
| Country, Phone | Ülke kodu ayrı bir açılır liste. Önce ülke, sonra numara |
| Resume/CV | Gizli dosya alanı `#resume`. "Attach" düğmesine tıklama |
| Cover Letter | Gizli dosya alanı `#cover_letter`; yanındaki "Enter manually" metin kutusu açar, ön yazıyı oraya yapıştır |
| Şirketin soruları | `question_<sayı>`. Açılır listeler özel bileşendir (`role=combobox`): tıkla, yaz, listeden seç, seçimin göründüğünü doğrula |
| Gender, Hispanic/Latino, Veteran, Disability | İsteğe bağlı. `answers.demographics` |

Sık sorulanlar: ikamet ülkesi, vize desteği ihtiyacı, rekabet yasağı, şirkette daha önce çalışma, açık kaynak bağlantıları, ana programlama dili. Bankada yoksa `QUESTION_NOT_IN_BANK`.

**Gönder düğmesi:** "Submit application". Sayfada başka gönder düğmesi yok.

Bazı şirketlerde gönderdikten sonra e-postayla güvenlik kodu istenebilir (görülmedi): `apply.md`'deki kod kuralı.
