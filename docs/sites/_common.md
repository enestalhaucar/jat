# Bütün siteler için ortak kurallar

Doğrulama: 2026-12-15, Claude in Chrome, profil sahibinin kendi oturumlarıyla. Hiçbir başvuru gönderilmedi.

Bu klasördeki her dosya bir sitenin tarifidir. Sayfa tariften farklıysa **tahmin etme**: ilanı `OTHER_STOP` ile bırak ve özette "el kitabı güncel değil: <site>, <ne farklı>" yaz.

## Hangi site anahtarı?

Limit, bekleme ve site olaylarında **formun açıldığı** sitenin anahtarı kullanılır, ilanın bulunduğu site değil.

| Formun adresi | Anahtar | El kitabı |
|---|---|---|
| `smartapply.indeed.com` (Indeed **ve** Glassdoor "Easy Apply") | `indeed` | indeed.md |
| `job-boards.greenhouse.io`, `boards.greenhouse.io`, `job-boards.eu.greenhouse.io` | `greenhouse` | greenhouse.md |
| `jobs.lever.co`, `jobs.eu.lever.co` | `lever` | lever.md |
| `jobs.ashbyhq.com` | `ashby` | ashby.md |
| `*.myworkdayjobs.com` | `workday` | workday.md |
| Başka bir adres | — | El kitabı yok: başvurma, `OTHER_STOP` |

Şirketin kendi sitesinde gömülü form da olabilir. Formun `iframe` adresi yukarıdakilerden biriyse o adresi doğrudan aç.

## CV yükleme

1. `read_page` (filter `all`) veya `find` ile `type="file"` olan alanın ref'ini bul. Alan çoğu sitede gizlidir, ekran görüntüsünde görünmez; "Attach", "Upload File", "Upload resume" yazan şey onun üstündeki düğmedir.
2. `file_upload` ile o ref'e `cv_pdf_target` yolunu ver.
3. **Düğmeye tıklama.** Yerel dosya seçici açılır, sen kapatamazsın ve tarayıcı kilitlenir.
4. Yüklemeden sonra sayfada dosya adının göründüğünü doğrula. Görünmüyorsa gönderme.
5. Sayfada dosya alanı yoksa CV yüklenemez. Kayıtlı eski bir CV'yi seçip gönderme: `OTHER_STOP`.

## "Devam" mı "Gönder" mi?

Gönder düğmesi başvuruyu bitirir, geri dönüşü yoktur. Her sitenin gönder düğmesi kendi dosyasında adıyla yazılıdır. Adı orada yazmayan bir düğmeye, "bu sadece sonraki adım" diye basma.

## Çerez, bildirim ve öneri pencereleri

- Çerez: isteğe bağlıları reddet.
- "İş alarmı oluştur", "bildirim al", "maaş beklentini gir", "profilini tamamla": kapat veya geç, doldurma.
- İşaretli gelen bülten ve alarm kutularının işaretini kaldır.

## Durma işaretleri

| Gördüğün | Ne |
|---|---|
| "Verify you are human", resim seçtirme, hCaptcha / reCAPTCHA **soru penceresi** | CAPTCHA → `site event --type captcha` |
| Sayfanın altındaki "protected by reCAPTCHA" yazısı | CAPTCHA **değil**, devam et |
| "Access denied", "unusual traffic", boş Cloudflare sayfası, 429 | Engel → `site event --type block` |
| Giriş formu | Profil sahibi giriş yapar, siteyi bu çalıştırmada bırak |
| "Enter the code we sent" | Profil sahibine söyle, kodu o girer (`apply.md`) |

## Kontrol listesi: gönder'e basmadan önce

- E-posta `profile.email` ile aynı mı? Değilse gönderme (bazı siteler kendi hesabındaki adresi kullanır).
- CV alanında bu ilan için hazırlanan dosya mı seçili?
- Zorunlu alanların hepsi dolu mu, cevapları sen mi verdin, yoksa site mi doldurdu? Otomatik doldurulanları da oku.
