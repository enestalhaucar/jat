---
name: jat-setup
description: JAT için yeni profil kurar veya eksik profili tamamlar - CV'yi okuyup deneyim yılı, rol ve teknolojileri önerir, zorunlu alanları grup grup sorar, başvuru e-postasını ve siteleri ayarlatır, ön kontrolü yeşile getirir. TRIGGER "/jat-setup", "profil oluştur", "kurulum", "profilimi ayarla", "maaş beklentimi değiştir", "set up my profile", "onboarding".
argument-hint: "[profil adı]"
---

# /jat-setup: profil kurulumu

Başlamadan oku: `docs/RULES.md` §2, §3, §4, §7, §12 ve [common.md](../jat-run/references/common.md). Bu komut hiçbir siteye başvurmaz.

İlkeler:

- **Öner, göster, onay al, sonra yaz.** Profil sahibinin söylemediği veya onaylamadığı hiçbir değeri yazma.
- Bir seferde bir grup sor. Zaten dolu ve doğru olanı tekrar sorma, gösterip "doğru mu?" de.
- Şablonda gerçek gibi duran değerler vardır (3 yıl deneyim, "1 ay" ihbar, "Tamamlandı" askerlik, B sınıfı ehliyet, İstanbul, Java). **Ön kontrol bunları yakalamaz.** Yeni profilde hepsini tek tek sor.
- Yazma yalnızca komutla: `profile set`, `answers add`, `blacklist add`. YAML dosyasını elle düzenleme.

## 1. Ortam

```bash
pnpm -s jat doctor
```

`tectonic` yoksa `brew install tectonic` öner. İlk kurulumda paketleri indirt (Bash `timeout` 600000):

```bash
pnpm -s jat doctor --warm
```

## 2. Profil klasörü

Ad küçük harf, rakam ve `-` (`enes`). `ls profiles` ile bak: klasör **varsa** kopyalama, eksikleri tamamla. Yoksa:

```bash
cp -R profiles/example profiles/<profil>
```

## 3. CV

1. Profil sahibinden kendi İngilizce, tek sayfalık LaTeX CV'sini `profiles/<profil>/cv/main.tex` olarak koymasını iste (Jake's Resume önerilir). Bu dosyayı sen değiştirmezsin. Tek dosya olmalı, `\input` kullanılamaz.
2. CV'nin geldiğini doğrula; CV gelmeden ilerleme. `problems` içinde `CV_IS_EXAMPLE` varsa dosya hâlâ örnek CV'dir, diğer `CV_…` kodları CV'nin kendi sorunudur. Henüz sorulmamış alanlar burada normal olarak kırmızıdır (Bash `timeout` 180000):

```bash
pnpm -s jat preflight <profil>
```

3. CV'yi oku ve öner, her birinin nereden geldiğini göster:
   - `experience.years`: işlerin tarih aralıklarından, çakışan aylar bir kez sayılır, staj ayrı belirtilir. Hesabı göster.
   - `roles.primary`, `roles.secondary`, `roles.excluded`
   - `tech.core` (işte düzenli kullandıkları), `tech.familiar`. CV'de olmayanı önerme.
   - `name`, `phone`, `city`, `linkedin`, `github`, `current_employer` ("Present" yazan iş)
4. Profil sahibi düzeltsin, onaylasın, sonra yaz.

## 4. Alanlar

```bash
pnpm -s jat profile set <profil> --path experience.years --value 3
pnpm -s jat profile set <profil> --path roles.primary --value '["Backend Developer","Backend Engineer"]'
pnpm -s jat profile set <profil> --path notice_period --value '1 ay' --file answers
```

Sayı ve `true`/`false` olduğu gibi, liste JSON olarak, metin tek tırnakla. Çıkış 2 ise dosya değişmemiştir; `VALIDATION_FAILED` mesajına göre düzelt.

| Grup | Alanlar (`*` zorunlu) |
|---|---|
| 1. Kimlik | `name`*, `email`* (yalnızca iş için açılmış adres), `phone`*, `city`*, `current_employer`* (çalışmıyorsa `none`; otomatik kara listeye girer), `linkedin`, `github` (yoksa boş: `--value ''`) |
| 2. Rol ve teknoloji | `roles.*`, `tech.*`, `experience.years`*, `experience.stretch_up`, `experience.stretch_down` (varsayılan 2 ve 2) |
| 3. Yer ve izin | `work_authorization`* (ülke kodları: `["TR"]`), `location.remote`, `location.onsite_countries`, `location.onsite_cities`, `location.relocation`, `location.timezone_max_offset`, `languages.apply_in` |
| 4. Maaş | `salary.TRY.net`*, `salary.TRY.gross`* (**aylık**), `salary.USD.net`*, `salary.USD.gross`*, `salary.EUR.net`*, `salary.EUR.gross`* (**yıllık**) |
| 5. Form cevapları (`--file answers`) | `notice_period`*, `military_service`*, `requires_visa_sponsorship`*, `earliest_start_date`*, `driving_license`, `willing_to_relocate`, `demographics.gender`, `demographics.ethnicity`, `demographics.disability` (varsayılan "belirtmek istemiyorum") |
| 6. Kara liste | Şirketler, kelimeler |
| 7. Siteler ve eşikler | `sites.*`, `thresholds.auto_apply` (70), `thresholds.review` (55), `limits.daily_total` (15) |

- **Maaş:** altı sayının hepsini sor. Netten brüte veya kurdan kura kendin çevirip yazma; tahmin istenirse tahmin olduğunu söyle ve onayını al.
- **KVKK sorusu** (hemen her formda çıkar). "Formlardaki **zorunlu** kişisel veri işleme onayını senin adına işaretleyeyim mi? Hayır dersen o formlar takılır." diye sor ve cevabı kaydet:

```bash
pnpm -s jat answers add <profil> --question 'KVKK/GDPR: başvuru formundaki zorunlu kişisel veri işleme onayı işaretlensin mi?' --answer '<Evet veya Hayır>'
```

- **Kara liste:**

```bash
pnpm -s jat blacklist add <profil> --type company --value '<şirket>'
pnpm -s jat blacklist add <profil> --type keyword --value '<kelime>'
```

- **Siteler:** Indeed, Glassdoor, Kariyer.net ve şirket sayfaları varsayılan olarak açık. **LinkedIn kapalıdır:** kullanım şartları otomasyonu yasaklar, hesap kısıtlanabilir veya kapatılabilir, risk profil sahibine aittir. Bunu söylemeden ve açık "evet" almadan `sites.linkedin` değerini `true` yapma.

## 5. Başvuru e-postası

Şifreyi **isteme, görme, yazma**; `.env` dosyasını açma. Profil sahibine şu adımları ver, kendi terminalinde yapsın:

1. Yalnızca iş için bir Gmail adresi aç (`profile.yaml`'daki `email` ile aynı).
2. Google Hesabı > Güvenlik: 2 adımlı doğrulamayı aç.
3. https://myaccount.google.com/apppasswords adresinde "JAT" adıyla uygulama şifresi oluştur.
4. `profiles/<profil>` klasöründe `.env.example` dosyasını `.env` adıyla kopyala, `JAT_IMAP_USER` ve `JAT_IMAP_PASSWORD` satırlarını doldur, kaydet.

"Hazır" deyince:

```bash
pnpm -s jat mail test <profil>
```

Hata kodlarının anlamı: [jat-mail](../jat-mail/SKILL.md) §1. Şifreyi sohbete yapıştırırsa kullanma; o şifreyi Google'dan silip yenisini oluşturmasını söyle.

## 6. Tarayıcı

Chrome ve Claude in Chrome eklentisi bağlı mı bak (`list_connected_browsers`). Profil sahibi açtığı sitelere Chrome'da **kendisi** giriş yapar. Sen giriş yapma.

## 7. Bitir

```bash
pnpm -s jat preflight <profil>
```

Bash `timeout` 180000. Yeşil olana kadar `problems`'taki `message_tr`'leri çöz. Sonra:

1. Kişisel verinin yanlışlıkla commit edilmesini engelleyen kancayı öner, "olur" derse kur:

```bash
pnpm -s jat hooks install
```

2. Profilin kısa özetini göster (`pnpm -s jat profile show <profil>`), son kez doğrulat.
3. İlk adım olarak göndermeden denemeyi öner: `/jat-run <profil> --dry — en fazla 3 ilan`. Kendin başlatma.
