# Workday

Anahtar: `workday` (`sites.company_ats` açıksa). **Her şirket için ayrı hesap ister.** Doğrulama: 2026-12-15, bir şirketin sitesinde hesap açma ekranına kadar gidildi. Hesaptan sonraki adımlar görülmedi.

Arama yeri değildir. Bazı şirketler otomatik isteklere hemen 429 döner: `site event --type block`.

Adres: `https://<şirket>.wd<sayı>.myworkdayjobs.com/<dil>/<site>/job/<yer>/<başlık>_<ilan no>`. `?q=` ve sonrasını kaydetme.

## Akış

1. "Apply" (`data-automation-id="adventureButton"`) → "Start Your Application" penceresi: "Autofill with Resume", "Apply Manually", "Use My Last Application".
2. "Apply Manually" → "Create Account / Sign In".
3. **Burada dur.** Hesap ve şifre profil sahibinindir: `ACCOUNT_REQUIRED` ile takıldı yap, metne şirketi yaz. Profil sahibi Chrome'da o şirketin Workday hesabını açıp giriş yaptıktan sonra `/jat-answer` ile tekrar denenir.
4. Giriş yapılmışsa adımlar: My Information → My Experience → Application Questions → Voluntary Disclosures → Review. CV, "My Experience" adımında yüklenir (görülmedi). Her adımda "Save and Continue" göndermez.

**Gönder düğmesi:** yalnızca "Review" adımında "Submit" (görülmedi). İlk gerçek başvuruda adımları ve düğmeyi gördüğün gibi buraya yaz; o zamana kadar tariften farklı bir şey görürsen gönderme.

İlanda "maximum of 3 roles within 12 months" gibi şirket sınırları olabilir, oku.
