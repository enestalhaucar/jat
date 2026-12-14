Ana CV'n bu klasörde `main.tex` olarak durur: İngilizce, Jake's Resume şablonu (LaTeX).
CV ve ön yazılar her zaman İngilizcedir, Türkçe CV gerekmez.

Buradaki `main.tex` kurgusal bir kişiye ait örnektir (Jake's Resume, Jake Gutierrez, MIT lisansı).
Kendi profilinde (`profiles/<isim>/cv/main.tex`) onu kendi CV'nle değiştir.

- Bu dosya kaynak kabul edilir: JAT onu değiştirmez, uyarlanmış kopyaları `data/` altına yazar.
- Ön kontrol (`pnpm -s jat preflight <isim>`) dosyayı geçici bir klasörde derler ve **tek sayfa**
  olduğunu kontrol eder. Bu klasöre PDF yazılmaz.
- Derleme `tectonic` ile yapılır. İlk derlemeden önce `pnpm -s jat doctor --warm` çalıştır.
- Uyarlanmış CV ve ön yazı bu dosyayla karşılaştırılır: burada olmayan rakam, teknoloji veya
  kurum adı uyarlanmış CV'de ya da ön yazıda geçerse başvuru yapılmaz (`jat cv check`, `jat cover check`).
