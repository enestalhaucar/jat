# Tarayıcı yetenekleri (P2 keşfi, 2026-12-14)

Test: `pnpm dev` → `http://localhost:4317/dev/upload-test` (yalnızca geliştirme modunda açılan, başvuru formundaki CV alanını taklit eden sayfa). Test dosyası: tectonic ile derlenmiş 3776 baytlık PDF.

| Soru | Claude masaüstü yerleşik tarayıcısı (`mcp__Claude_Browser__*`) | Claude in Chrome (`mcp__claude-in-chrome__*`) |
|---|---|---|
| File input'a yerel PDF yüklenebiliyor mu? | **Hayır.** `form_input` hata verir: "This input element accepts a filename, which may only be programmatically set to the empty string." Dosya yükleme aracı yok. Input'a tıklamak sayfada bir şey değiştirmez (yerel dosya seçici ajan tarafından sürülemez). | **Evet.** `file_upload` (ref + mutlak yol) dosyayı koydu. Sayfa `test-cv.pdf · 3776 bayt · application/pdf · ilk baytlar 25 50 44 46 2d` (`%PDF-`) gösterdi. Tek çağrıda en fazla 10 MB. |
| Ekran görüntüsü diske kaydediliyor mu? | Evet. Her ekran görüntüsü Claude'un proje klasöründe `tool-results/…jpg` olarak kalır ve yolu sonuçta yazar. | Evet. `computer` → `screenshot` + `save_to_disk: true`, kaydedilen yolu döner. |
| `wait` için uzun bekleme engelleniyor mu? | — | — |

Uzun bekleme (Claude Code tarafı, tarayıcıdan bağımsız): `node -e "setTimeout(…,150000)"` Bash'te `timeout: 200000` ile engellenmeden çalıştı ve 150 saniye bekledi. `pnpm -s jat wait --seconds N` aynı yöntemi kullanacak. Skill'ler Bash `timeout` değerini en az `N*1000 + 30000` olarak verir. Üst sınır 600000 ms, bu yüzden bekleme 9 dakikayı geçemez; RULES §9'daki 2-6 dakika buna sığar.

## Sonuç

Başvurularda CV'yi her ilana göre uyarlayıp yüklemek şart. Yerleşik tarayıcı dosya yükleyemediği için başvuru akışı yerleşik tarayıcıyla tek başına yapılamaz. Karar: bkz. `.talha/runs/2026-12-14-jat-mvp/DECISIONS.md` ve RULES §4.
