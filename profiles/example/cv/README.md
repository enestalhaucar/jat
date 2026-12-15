Ana CV'n bu klasörde `main.tex` olarak durur: İngilizce, Jake's Resume şablonu (LaTeX).
CV ve ön yazılar her zaman İngilizcedir, Türkçe CV gerekmez.

Buradaki `main.tex` kurgusal bir kişiye ait örnektir (Jake's Resume, Jake Gutierrez, MIT lisansı).
Yeni profile kopyalanmaz. Kendi CV'ni (`.tex` veya PDF) dashboard'daki **CV** kartından yükle ya da
`/jat-setup`'a ver; `profiles/<isim>/cv/main.tex` olarak kaydedilir, PDF'i `/jat-setup` `.tex`'e çevirir.

- Bu dosya kaynak kabul edilir: başvurular sırasında değişmez, uyarlanmış kopyalar `data/` altına yazılır.
  Yeni bir CV yüklediğinde öncekisi `cv/backup/` içinde saklanır.
- Ön kontrol (`pnpm -s jat preflight <isim>`) dosyayı geçici bir klasörde derler ve **tek sayfa**
  olduğunu kontrol eder. Derlenmiş PDF bu klasöre yazılmaz (`source.pdf` senin yüklediğindir).
- Derleme `tectonic` ile yapılır. İlk derlemeden önce `pnpm -s jat doctor --warm` çalıştır.
- Uyarlanmış CV ve ön yazı bu dosyayla karşılaştırılır: burada olmayan rakam, teknoloji veya
  kurum adı uyarlanmış CV'de ya da ön yazıda geçerse başvuru yapılmaz (`jat cv check`, `jat cover check`).
