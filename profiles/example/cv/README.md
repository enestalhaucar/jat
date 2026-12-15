CV'n bu klasörde durur ve İngilizcedir. CV ve ön yazılar her zaman İngilizcedir, Türkçe CV gerekmez.

| Dosya | Ne |
|---|---|
| `source.pdf` | Yüklediğin PDF. Varsayılan ayarda başvurularda **bu dosyanın kendisi** gönderilir |
| `main.tex` | CV'nin LaTeX hâli (varsa). `.tex` yüklersen derlenmiş hâli gönderilir; "Her ilana göre uyarlansın" seçiliyse uyarlamanın kaynağıdır |
| `active.json` | Son yüklediğin hangisi: gönderilen odur. JAT yazar |
| `backup/` | Yeni bir CV yüklediğinde öncekiler |

Buradaki `main.tex` kurgusal bir kişiye ait örnektir (Jake's Resume, Jake Gutierrez, MIT lisansı).
Yeni profile kopyalanmaz. Kendi CV'ni dashboard'daki **CV** kartından yükle ya da `/jat-setup`'a ver.

- Bu dosyalar başvurular sırasında değişmez. Her başvuruda gönderilen PDF'in bir kopyası `data/` altında saklanır.
- Ön kontrol (`pnpm -s jat preflight <isim>`) gönderilecek CV'nin okunabildiğini ve sayfa sınırını (`cv.max_pages`)
  aşmadığını kontrol eder. PDF için LaTeX gerekmez; `.tex` `tectonic` ile derlenir, ilk derlemeden önce
  `pnpm -s jat doctor --warm` çalıştır.
- Ön yazı ve uyarlanmış CV, CV'nin metniyle karşılaştırılır: CV'nde olmayan rakam, teknoloji veya kurum adı
  geçerse başvuru yapılmaz (`jat cover check`, `jat cv check`).
