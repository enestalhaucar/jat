# Workday

Anahtar: `workday` (`sites.company_ats` açıksa). **Her şirket için ayrı hesap ister.** Doğrulama: 2026-12-15, bir şirketin sitesinde hesap açma ekranına kadar gidildi. **Hesaptan sonraki adımlar görülmedi, aşağıda doğrulanmamış olarak yazılıdır.**

Arama yeri değildir. Bazı şirketler otomatik isteklere hemen 429 döner: `site event --type block`.

Adres: `https://<şirket>.wd<sayı>.myworkdayjobs.com/<dil>/<site>/job/<yer>/<başlık>_<ilan no>`. `?q=` ve sonrasını kaydetme.

## Akış

1. "Apply" (`data-automation-id="adventureButton"`) → "Start Your Application" penceresi: "Autofill with Resume", "Apply Manually", "Use My Last Application".
2. "Apply Manually" → "Create Account / Sign In".
3. **Burada dur.** Hesap ve şifre profil sahibinindir: `ACCOUNT_REQUIRED` ile takıldı yap, metne şirketi yaz. Profil sahibi Chrome'da o şirketin Workday hesabını açıp giriş yaptıktan sonra `/jat-answer` ile tekrar denenir.
4. Giriş yapılmışsa formun **ilk adımında dur** (aşağıdaki kural).

## Girişten sonrası: doğrulanmadı

**Görülen adımlar:** henüz yok.

Bu satır "henüz yok" dediği sürece girişten sonra gelen ilk adımda hiçbir alanı doldurma, "Save and Continue" dahil hiçbir düğmeye basma: `blocked add --reason OTHER_STOP --text 'Workday: formun adımları doğrulanmadı, ilk formu profil sahibiyle birlikte geçmek gerekiyor'`. Deneme modunda da böyledir.

Beklenen, ama kimsenin görmediği akış: My Information → My Experience (CV burada yüklenir) → Application Questions → Voluntary Disclosures → Review → "Submit". "Save and Continue"nun göndermediği bir **varsayımdır**.

Kuralı kaldırmak için profil sahibi bir formu baştan sona bir kez izler: her düğmeden önce ona ne yazdığını söyle, "bas" demesini bekle. Bir düğme beklenmedik biçimde başvuruyu gönderirse hemen `apply.md` 9a ve 9d ile kaydet; 9a izin vermezse profil sahibi dashboard'da "Kendim başvurdum" der. Gördüğün her adımı, düğmelerin tam adını ve hangisinin gönderdiğini tarihiyle "Görülen adımlar"a yaz. Yalnızca gördüğünü yaz; görülmeyen adım için kural sürer. Sonraki formlarda yazılandan farklı bir adım veya düğme çıkarsa yine `OTHER_STOP`.

İlanda "maximum of 3 roles within 12 months" gibi şirket sınırları olabilir, oku.
