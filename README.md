# JAT — Job Application Tracker

Claude Code ile yazılım işlerine yerelde, kendi Claude aboneliğinle başvuran bir sistem.

- İlanları LinkedIn, Indeed, Glassdoor, Kariyer.net ve şirketlerin kendi kariyer sayfalarında bulur.
- Profiline uyanları seçer, CV'ni ilana göre uyarlar, gerekirse kısa bir ön yazı yazar ve başvurur.
- Her şeyi `localhost`'taki bir dashboard'da takip edersin.

> **Hedef hacim değil, kalite:** günde 10-20 tane, kriterlerine gerçekten uyan başvuru.

Kurallar: [docs/RULES.md](docs/RULES.md). Kurulumdan önce mutlaka oku.

> ⚠️ **Durum:** Bu repo şu an kurallar ve tasarım aşamasında. Komutlar ve dashboard henüz yazılmadı.

---

## Ne gerekir?

- Claude aboneliği (Pro veya Max) ve [Claude Code](https://claude.com/claude-code) (masaüstü uygulamasının Code sekmesi ya da terminaldeki `claude`)
- **Google Chrome** ve **Claude in Chrome** eklentisi. Başvurular Chrome'da yapılır, çünkü CV dosyasını forma yükleyebilen tarayıcı bu. Chrome'un yoksa ücretsiz kur.
- Node 22+ ve pnpm
- Yalnızca iş arama için açılmış bir e-posta adresi (önerilen: Gmail, 2 adımlı doğrulama açık)
- LaTeX derleyicisi: [Tectonic](https://tectonic-typesetting.github.io/) önerilir (`brew install tectonic`)
- CV'nin İngilizce LaTeX hali (Jake's Resume şablonu önerilir)

Her kişi **kendi** aboneliğini kullanır. Hesap paylaşılmaz.

## Kurulum

1. Repoyu çek:
   ```bash
   git clone <repo-url> jat && cd jat
   ```
2. Örnek profili kopyala:
   ```bash
   cp -r profiles/example profiles/<isim>
   ```
3. `profiles/<isim>/cv/main.tex` olarak kendi İngilizce CV'ni koy. CV ve ön yazılar her zaman İngilizcedir.
4. Claude Code'u repo klasöründe aç ve `/jat-setup` çalıştır. Claude CV'ni okuyup `profile.yaml` dosyasını doldurur (deneyim yılı, roller, teknolojiler) ve eksik kalanları sorar: maaş, lokasyon, çalışma izni, kara liste.
5. Zorunlu alanları doldur: kimlik bilgileri, maaş (TRY aylık, USD ve EUR yıllık, hepsi için net **ve** brüt), ihbar süresi, askerlik durumu vb. Liste [RULES.md §2.1](docs/RULES.md)'de. **Eksik alan varsa sistem çalışmaz** ve neyin eksik olduğunu söyler.
6. İş e-postanı bağla: Gmail'de 2 adımlı doğrulamayı aç, bir **uygulama şifresi** oluştur, `profiles/<isim>/.env.example` dosyasını `.env` olarak kopyalayıp doldur. Sonra `pnpm jat mail test <isim>` çalıştır. Bu dosyayı sadece JAT'ın komut satırı aracı okur, Claude şifreni görmez.
7. Chrome'da kullanacağın iş sitelerine **kendin** giriş yap ve Claude in Chrome eklentisini bağla. Claude şifre girmez, mevcut oturumu kullanır.

`profiles/<isim>/` ve `data/` git'e girmez, kişisel bilgilerin sende kalır.

## Günlük kullanım

Sabah Claude Code'da şunu yaz:

```
/jat-run <isim> — bugün en fazla 15 başvuru, kriterlere uyanlara başvur ve gönder
```

Bu komut, o gün kriterlerine uyan ilanlara gönderme onayıdır. Claude arka planda çalışır, sen işine devam edersin. Çalışırken Chrome açık kalsın; JAT kendi sekme grubunda çalışır, senin sekmelerine dokunmaz.

Akşam dashboard'a bak:

- **Başvurular:** gönderilenler, gönderilen CV ve ön yazı
- **Gelen kutusu:** iş e-postana gelenler. Red, mülakat, test ve teklif mailleri başvuruyla eşleşir ve durumu kendiliğinden günceller
- **Kuyruk:** sınırda kalan ilanlar. İstersen onaylarsın
- **Takılanlar:** CAPTCHA, login, bilinmeyen form sorusu, online test
- **Kara liste:** başvurulmayacak şirketler ve ilanlar
- **Ayarlar:** dil, siteler, maaş, puan eşikleri, günlük limitler

Takılan sorulara cevap vermek için `/jat-answer <isim>` çalıştır. Verdiğin cevaplar kaydedilir ve bir daha sorulmaz.

## Bilmen gerekenler

- **Uydurma yok:** Claude CV'ne olmayan bir şey eklemez. Sadece sıralar ve vurgular.
- **Kara liste:**
  - Çalıştığın şirket otomatik olarak kara listeye girer.
  - Eklediğin şirketlerin hiçbir ilanına başvurulmaz.
  - Red gelen ilan engellenir, aynı şirketin diğer ilanlarına başvurulabilir.
- **İş e-postası:** her başvuruda bu adres kullanılır. JAT mailleri sadece okur: silmez, okundu yapmaz, cevaplamaz, linklere tıklamaz.
- **LinkedIn:** kullanım şartları otomasyonu yasaklıyor, bu yüzden varsayılan olarak kapalı. Açarsan düşük limitle çalışır ama hesap riski sana ait.
- **CAPTCHA ve engeller:** sistem bunları aşmaya çalışmaz. O siteyi o gün için bırakır.
