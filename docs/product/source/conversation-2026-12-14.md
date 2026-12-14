# Kaynak: 2026-12-14 konuşmasında Enes'in istekleri

Bu dosya PRD'nin kaynağıdır. Enes'in sohbette söylediklerinin maddeli özetidir; kararların ayrıntılı hali `docs/RULES.md`'dedir.

1. Adı JAT (Job Application Tracker). İş başvurusu otomasyonu.
2. Sadece Claude ile, Claude aboneliğiyle, yerelde çalışır. Claude API kullanılmaz (maliyet).
3. GitHub reposu olur. Başka biri repoyu çekip kendi bilgilerini girer, istediği yerleri tikler, kendi Claude'uyla kullanır. Her profil farklı işlere başvurur. README ve dokümanlar buna uygun olur, Claude kuralları repodan öğrenir.
4. Siteler MCP sunmadığı için başvuru Claude'un tarayıcı oturumuyla yapılır.
5. Localhost'ta bir dashboard'dan takip edilir.
6. Profil sahibinin CV'si var; CV her başvuruya göre kaliteli biçimde yeniden düzenlenir.
7. Başvurulan ve red yenen ilanlar kara listeye alınır; bazı şirketlere hiç başvurulmaz.
8. Hedef: robotlara yakalanmadan, kriterlere uyan günde 10-20 başvuru. Ayda binlerce değil.
9. Para ödenmez, kimlik/pasaport yüklenmez. Hesap açma için onay verilir.
10. Sabah başlatılır, arka planda çalışır. Her gönderimde onay istenmez; sisteme güvenilir.
11. Beyaz yaka, yazılım. İlk profil backend developer ama diğer developer ilanlarına da başvurabilir.
12. İlanları sistem kendisi bulur: LinkedIn, Indeed, Glassdoor ve şirketlerin kendi başvuru siteleri.
13. Ön yazı otomatik: işe uygun, çok detaya girmeden kendini tanıtan.
14. CV LaTeX, Jake's Resume şablonu. CV sistemle paylaşılacak.
15. Maaş: rakam verilir, sistem girer. Form net isterse net, brüt isterse brüt; ikisi de profilden istenir.
16. Red gelirse sadece o ilan engellenir. Çalışılan şirket ve seçilen şirketlerin hiçbir ilanına başvurulmaz.
17. Alakasız işlere başvurulmaz.
18. Lokasyon: remote her yer, Türkiye'de onsite de olur.
19. İngilizce ilanlara da başvurulabilir; dil ayarı dashboard'un Ayarlar sekmesinden yapılır.
20. Kıdem CV'den çıkarılır; esnek: 3 yıl deneyim 5 yıla, 1 yıl deneyim 3 yıla kadar isteyen ilanlara başvurabilir. Tam eşleşme aranmaz.
21. CV ve ön yazı her zaman İngilizce; Türkçe CV gerekmez.
22. Zorunlu alanlar olur; doldurulmadan sistem çalışmaz.
23. Stack: TypeScript, Next.js + SQLite. Mod: adım adım. Repo: `~/project-s/jat`, kişisel kimlik.
24. Tarayıcı: Claude masaüstü uygulamasının kendi tarayıcısı (Chrome olmayan sistemler olabilir, kontrol daha rahat).
25. Repo private.
26. Test için Enes'in kendi profili kullanılır.
27. Profil sahibinin yalnızca iş için açtığı bir e-posta bağlanır; sistem bu postayı okur, redleri ve her şeyi görür. Önemli.
