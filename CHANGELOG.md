# Değişiklik Günlüğü

## 1.12.0: Simülatör ↔ gerçek firmware sadakat ölçümü

### Yeni
- **Sadakat kıyaslaması:** MCP aracı `run_sitl_fidelity_benchmark`, `POST /api/aeroverify/ardupilot/fidelity` uç noktası ve MAVLink sekmesinde yeni bir panel. Her senaryo hem iç C++20 çekirdeğinde hem gerçek ArduCopter SITL'de aynı profille koşturuluyor. Rüzgâr, hamle, GPS kaybı, motor ve barometre arızaları ArduPilot'un kendi `SIM_*` parametreleriyle aynı zamanlamada veriliyor. 7 metrik aynı kodla hesaplanıp karşılaştırılıyor; sistematik sapmalar otomatik raporlanıyor. Panelde yatay iz bindirme grafiği ve Markdown raporu var.
- **Güvenlik kilidi (yalnızca SITL):** Otomatik ARM ve uçuş artık yalnızca `SIM_*` parametrelerine sahip bir simülatörde yapılıyor. localhost'a yönlendirilmiş gerçek bir uçuş kontrolcüsü reddediliyor ve ona hiçbir parametre yazılmıyor.
- Gerçek SITL kullanan işler için ortak kilit eklendi; uçuş testi ve kıyaslama aynı anda çalışamıyor.
- 5 yeni test: metrikler, toleranslar, rüzgâr yönü kuralı, çekirdekten ortak iz formatına eşleme ve gerçek SITL'de isteğe bağlı kıyaslama. Ayrıca gerçek uçuş kontrolcüsü kilidini doğrulayan bir test daha var.

### İlk ölçüm (ArduCopter 4.8.0-dev SITL): genel uyum %50 (DÜŞÜK)
- nominal %71 · rüzgâr %43 · GPS kesintisi %29 · motor/barometre %57
- **Sistematik:** İç model 4 senaryonun 4'ünde kendi eğim sınırını aşıyor (22° sınırda 34°). ArduCopter toplam yatış açısını sınırlıyor; iç çekirdek ise eksenleri ayrı ayrı sınırlıyor.
- **GPS kesintisi:** Gerçek ArduCopter EKF failsafe'e girip LAND moduna geçiyor; iç model hedefe uçmaya devam ediyor.
- **Şiddetli karşı rüzgâr:** İç model hız ve varış süresinde fazla iyimser.
- **Barometre kayması:** İrtifa etkisi abartılıyor (5,9 m'ye karşı 2,0 m).

## 1.11.0: Gerçek ArduPilot ile doğrulama (firmware-in-the-loop)

### Yeni
- **Gerçek ArduCopter SITL uçuş testi.** Mission Planner SIMULATION veya `sim_vehicle.py` ile çalışan ArduCopter'a TCP 5762/5763 portundan bağlanır. Akış: kazançları yükle → GUIDED → ARM → TAKEOFF → hover → konum basamağı → LAND. Ardından 8 fiziksel kontrolü puanlar ve parametreleri geri yükler. Testin erişim yolları: MCP aracı `run_ardupilot_sitl_flight_test`, `POST /api/aeroverify/ardupilot/flight-test` uç noktası ve MAVLink sekmesindeki yeni panel (grafik ve Markdown raporu ile).
- **`mcp/mavlink_link.ts`:** Gerçek otopilotlar için MAVLink v2 istemcisi. TCP ve UDP akış ayrıştırıcısı içeriyor; parçalı veri, çöp bayt, v1 çerçevesi, CRC bozulması ve MAVLink 2 yük kırpması durumlarını işliyor. GCS heartbeat'i gönderir, mesaj hızı isteğini yapar, parametre okuma/yazmayı onaylı yürütür ve COMMAND_ACK bekler. ArduCopter uçuş modlarını tanır.
- **Canlı köprüye `ardupilot_tcp` profili eklendi.** Gerçek uçuş modu, ARM durumu, bağıl irtifa, GPS ve batarya bilgisi konsolda görünüyor. Mission Planner'ın heartbeat'leri artık araç sanılmıyor.
- **ArduPilot 4.7+ parametre adı ve birim dönüşümü:** `PSC_POSZ_P → PSC_D_POS_P`, `ANGLE_MAX (cdeg) → ATC_ANGLE_MAX (deg)`, `WPNAV_SPEED (cm/s) → WP_SPD (m/s)` vb.; eski firmware için ters yönde de çalışır.
- **10 yeni test:** pymavlink (MAVLink referans uygulaması) ile üretilmiş tel düzeyi fixture'lar, sahte ArduCopter TCP eşi ve gerçek SITL ile isteğe bağlı uçuş testi.

### Düzeltilen hatalar
- **`MISSION_ITEM_INT` yanlış mesaj kimliğiyle gönderiliyordu.** C++, Python ve TypeScript tarafında #39 ve CRC_EXTRA 254 kullanılıyordu; bunlar eski float tabanlı `MISSION_ITEM` mesajına ait. Gerçek otopilot koordinatları yanlış yorumlardı. Artık resmi #73 ve CRC_EXTRA 38 kullanılıyor; çıktı pymavlink ile bayt bayt aynı.
- **Canlı köprüde uçuş modu yanlış gösteriliyordu.** Heartbeat'ten çözülmek yerine sabit "GUIDED" yazılıyordu; artık gerçek mod ve ARM durumu görünüyor. GPS'in deniz seviyesi irtifası da bağıl irtifanın üzerine yazılmıyor.
- **Geliştirme modunda HMR hatası.** Vite HMR ayrı bir porta (24678) bağlanmaya çalıştığı için tarayıcı konsolunda WebSocket hatası çıkıyordu; artık sunucuyla aynı portu kullanıyor.

### Bulgu (gerçek firmware ile çapraz doğrulama)
- AeroVerify'ın `pid_oscillation_step` kazançları gerçek ArduCopter'da da PASS (100/100) aldı. Ancak hover tutum RMS değeri varsayılana göre 0,17°'den 0,49°'ye, motor PWM yayılımı %0'dan %23,6'ya çıktı. Rate P kazancı varsayılanın 2,3 katı, D kazancı 5 katı olduğu için motorlar daha çok çalışıyor. Bu fark iç simülatörde görünmüyordu.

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
- Sunucu SIGINT/SIGTERM'de UDP köprüsünü kapatarak düzgün sonlanıyor. Port doluysa açık bir mesaj veriliyor.
