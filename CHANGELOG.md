# Değişiklik Günlüğü

## 1.10.0: Kararlılık, Windows desteği, güvenlik ve geliştirici deneyimi

### Düzeltilen hatalar
- **Temiz kurulumda `npm run test:all` kırılıyordu.** `test:core` yalnızca test ikilisini derliyordu ve `core/bin/sitl_kernel` hiç oluşmuyordu, bu yüzden Python testlerinin 9/10'u `FileNotFoundError` ile düşüyordu. `test:core` artık çalışma zamanı çekirdeğini de derliyor (Makefile'da `test: all`).
- **Windows'ta çekirdek "derlenmemiş" görünüyordu.** MinGW `sitl_kernel.exe` üretiyor, kod ise `sitl_kernel` arıyordu. Yeni `mcp/runtime.ts` ve Python tarafındaki `_resolve_default_kernel()` artık iki adı da tanıyor. `AEROVERIFY_KERNEL` ile özel bir yol verilebiliyor.
- **Windows'ta `python3` komutu yok.** Yorumlayıcı sırayla `AEROVERIFY_PYTHON` → `python` → `py -3` → `python3` denenerek bulunuyor ve 3.10+ olduğu doğrulanıyor.
- **`npm start` Windows'ta çalışmıyordu.** `NODE_ENV=production tsx …` POSIX sözdizimi; artık `tsx server.ts --production` kullanılıyor.
- **Türkçe karakterler Windows'ta bozuluyordu.** Python çıktısı konsol kod sayfasıyla (cp1254) yazılıyor, Node ise UTF-8 bekliyordu. Bu cp1254 ile yeniden üretilip doğrulandı. Artık stdout/stdin UTF-8'e zorlanıyor ve alt süreçlere `PYTHONIOENCODING=utf-8` veriliyor.
- **Alt süreç çökerse sunucu da çökebiliyordu.** Çocuk süreç stdin'i okumadan kapanınca oluşan EPIPE hatasının dinleyicisi yoktu. Hata artık yakalanıyor ve anlamlı bir mesaja (stderr'in son satırları) dönüştürülüyor.
- **Arşivde sessiz veri kaybı oluyordu.** `regression_archive.json` bozulduğunda tohum veriyle üzerine yazılıyordu. Artık önce `.corrupt-<zaman>.json` olarak yedekleniyor, bozuk kayıtlar atlanıyor (önceden trend sorgusu `localeCompare` hatasıyla çöküyordu) ve Windows dosya kilidinde yeniden deneniyor.
- **Seed referans sürümleri API ile silinebiliyordu.** Sadece arayüz gizliyordu (README "non-seed" diyordu). Kısıt artık sunucu tarafında uygulanıyor. `source` alanı da doğrulanıyor.
- **MCP spesifikasyonu**: araç çalışma hataları artık `result.isError: true` olarak dönüyor (JSON-RPC hatası değil), bilinmeyen araçlar `-32602` alıyor, `id`'siz bildirimler hiç yanıtlanmıyor (HTTP'de `202`) ve `protocolVersion` müzakere ediliyor (`2024-11-05`, `2025-03-26`, `2025-06-18`).
- **stdio MCP sunucusu**: geçersiz istekte `-32600`, iç hatada `-32603` dönüyor. stdout yalnızca protokol mesajlarına ayrıldı (`console.log` stderr'e yönlendirildi).
- **C++ JSON**: `asInt()` aralık dışı değerlerde (ör. `seed: 1e300`) tanımsız `llround` davranışına düşüyordu. Değer artık önce sınırlanıyor.
- **Oluşturulan GitHub Actions YAML'ı** her zaman `aeroverify/` alt klasörünü varsayıyordu. Proje depo kökündeyse iş akışı kırılıyordu. Artık `projectDir` seçeneği (`.` = depo kökü) var ve iş akışı npm betiklerini kullanıyor.
- **3D panellerdeki `H` kısayolu** `Ctrl+H` gibi tarayıcı kısayollarını ve contentEditable alanlarını da yakalıyordu.
- **`tsx` devDependency'deydi**, bu yüzden `npm install --omit=dev` sonrası `npm start` çalışmıyordu.
- **README** 123 test olduğunu söylüyordu ama 86 test vardı, ayrıca mevcut olmayan `src/utils/*.test.ts` dosyalarına atıf yapıyordu.

### Güvenlik
- HTTP sunucusu varsayılan olarak **yalnızca `127.0.0.1`** adresini dinliyor (önceden `0.0.0.0` ve kimlik doğrulama yoktu). Ağ erişimi için `AEROVERIFY_HOST`, `AEROVERIFY_API_TOKEN` (Bearer) ve `AEROVERIFY_ALLOWED_HOSTS` kullanılıyor.
- DNS rebinding'e karşı `Host` başlığı izin listesi var. Çapraz kaynaklı (cross-origin) yazma istekleri reddediliyor.
- Ağır SITL işleri sınırlı bir FIFO kuyruğundan geçiyor (`AEROVERIFY_MAX_CONCURRENT_JOBS`); aşırı yükte `429` dönüyor.
- Güvenlik başlıkları eklendi, `X-Powered-By` kapatıldı, bilinmeyen `/api` yolları SPA yerine JSON `404` dönüyor.
- `.gitignore` eklendi: `.env`, `node_modules`, `core/bin`, `dist` ve rapor dosyaları depoya girmiyor.

### Geliştirmeler
- **Platformlar arası derleme**: `scripts/build-core.mjs` make gerektirmiyor, artımlı derliyor, MinGW'de statik bağlıyor ve derleyici yoksa kuruluma yönlendiren mesaj veriyor.
- **Testler 86'dan 119'a çıktı**: C++ 48, Python 10, MCP/HTTP 41, UI 20. Yeni UI testleri sahte veri yerine gerçek çekirdek ve ajan raporlarıyla çalışıyor. HTTP API, arşiv dayanıklılığı, MCP protokolü ve kötü niyetli JSON girdisi için de testler eklendi.
- **CI**: `.github/workflows/ci.yml` her push'ta Linux ve Windows'ta typecheck, 119 test, üretim derlemesi ve CI kapısını çalıştırıyor.
- **Performans**: three.js ve 3D paneller artık isteğe bağlı yükleniyor. İlk JS paketi 1263 kB'tan 586 kB'a indi (gzip 330 → 155 kB).
- **Kullanıcı deneyimi**: tema tercihi kaydediliyor ve işletim sistemi tercihine uyuyor, ilk açılışta tema yanıp sönmüyor, favicon, `theme-color` ve `noscript` eklendi, tema düğmesine `aria-pressed` eklendi.
- **Teşhis**: `/api/aeroverify/status` artık bulunan çekirdek ikilisini, Python sürümünü ve eksik kurulum için yapılacakları (`hints`) gösteriyor. Sunucu açılışta da bu uyarıları yazıyor. Yeni `/api/aeroverify/health` uç noktası eklendi.
- **CLI**: `npm run ci:gate -- --help`, alt klasöre JUnit yazma (`reports/junit.xml`) ve `--workflow` / `--project-dir` ile hazır iş akışı YAML'ı üretme.
- Yeni npm betikleri: `npm test`, `typecheck`, `check`, `test:ui`, `clean:core`.
- `GEMINI_MODEL` ile model seçilebiliyor. Gemini SDK'sı tembel yükleniyor, böylece başlangıç daha hızlı.
- Geliştirme modunda Vite HMR artık sunucuyla aynı portu (3001) kullanıyor. Tarayıcı konsolundaki `ws://localhost:24678` hatası giderildi ve kod kaydedilince sayfa kendiliğinden yenileniyor.
- Sunucu SIGINT/SIGTERM'de UDP köprüsünü kapatarak düzgün sonlanıyor. Port doluysa açık bir mesaj veriliyor.
