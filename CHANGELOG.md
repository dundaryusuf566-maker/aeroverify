# Değişiklik Günlüğü

## 1.18.1: Çevrimiçi demo

- **Dockerfile:** C++20 çekirdeği, Python ajanı, MCP sunucusu ve web arayüzü tek bir container'da. Hugging Face Spaces, Render, Railway ve Fly.io'da olduğu gibi çalışır (port `$PORT`, varsayılan 7860).
- **`AEROVERIFY_PUBLIC_DEMO=1`:** herkese açık demoda sunucuda çalışan her şey açık; kullanıcının kendi bilgisayarını gerektiren ya da ortak durumu değiştiren araçlar kapalı. Kapalı olanlar:
  - ArduPilot SITL uçuş testi
  - sadakat kıyaslaması ve ölçüm uçuşu
  - UDP/MAVLink köprüleri
  - arşive kayıt ekleme ve silme
- Demo modunda arayüzün üstünde bunu söyleyen tek satırlık bir bilgi şeridi çıkıyor.
- **Düzeltme:** 3D tekrar ekranları zamanlayıcı ile çizim karesi kimliklerini aynı değişkende tutuyordu. Kapanırken her ikisini de aynı numarayla iptal ediyor, bu da ilgisiz bir zamanlayıcıyı durdurabiliyordu. Artık ayrı tutuluyorlar.
- Sayfanın varsayılan dili `en` (arayüz varsayılanıyla aynı).
- Testler 162 → 163: demo modunun yalnızca doğru araçları kapattığını denetleyen MCP testi.

## 1.18.0: Uçak için gerçek otopilot zinciri tamamlandı

Sabit kanat için akış artık drondaki gibi baştan sona kapalı: simülasyon → ajanın ayarı → gerçek ArduPlane'de uçuş → model ile gerçeğin karşılaştırılması.

### Gerçek ArduPlane uçuş testi (`mcp/plane_flight_test.ts`)
- Araç tipi HEARTBEAT'ten otomatik algılanıyor: ArduCopter'da eski hover testi, ArduPlane'de yeni uçak testi çalışıyor.
- Uçak testi: TAKEOFF moduyla kalkış (uçak zaten daire çiziyorsa onunla devam) → bekleme dairesi → irtifa basamağı → 500 m yeniden konumlanma → RTL. Uçak havada duramadığı için sonunda evin üstünde daire çizer halde bırakılıyor.
- 10 kontrol:
  - bekleme yarıçapı (AeroVerify tahminine göre)
  - irtifa RMS hatası
  - seyir hızını tutma
  - stall payı
  - kararlı yatış takibi (gerçek ile istenen yatış farkı, NAV_CONTROLLER_OUTPUT; yalnızca istenen yatış 2 s sabitken)
  - yatış basamağı / ters dönüş süresi
  - yatış sınırı
  - irtifa basamağına ulaşma ve aşım
  - güvenli dönüş (RTL)
- Gerçek ArduPlane SITL'de AeroVerify ayarlarıyla da fabrika ayarlarıyla da **PASS, 100/100**:
  - yarıçap 95,7 m (tahmin 96,2)
  - irtifa RMS 0,20 m
  - kararlı yatış takibi 0,36° (fabrika ayarlarıyla 0,41°)
  - ters dönüş 0,9 s
  - en düşük hava hızı 18,6 m/s
- Yatış takibi ilk sürümde tek bir RMS değeriydi. Dönüş yönü değişirken istenen yatış bir anda 84° sıçradığı için sonuç düz uçuşun süresine göre 3,9° ile 10,5° arasında oynuyordu. Kontrol bu yüzden kararlı takip ve ters dönüş süresi olarak ikiye ayrıldı.

### Ayar yükleme (`mcp/plane_gains.ts`)
- Ajanın uçak için bulduğu ayardan yalnızca modelin gerçekten doğruladığı iki etki taşınıyor:
  - yatış tepki hızı → `RLL2SRV_TCONST`
  - sönümleme → `RLL_RATE_P`
- Değerler mutlak değil, bağlı firmware'in kendi değerine oran olarak uygulanıyor. İlk denemede gerçek uçaklar için belgelenen 0,4–1,0 sınırı SITL'in 0,25 değerini ters yöne, 0,4'e itti; güvenlik sınırları bu yüzden genişletildi (0,1–2,0). ArduPlane SITL'in uçak modeli gerçek uçaklardan farklı değerler kullanıyor (`RLL2SRV_TCONST` 0,25, `RLL_RATE_P` 0,3); oran bu farkı koruyor.
- Test bitince parametreler havada geri yükleniyor.
- Uçak için dışa aktarılan `.param` artık ArduPlane'e özgü: drona ait ATC_/PSC_/WPNAV_/MOT_ satırları yok. Pil arızasında iniş yerine RTL var.

### Uçak sadakat kıyaslaması (`mcp/plane_fidelity.ts`)
- Dört senaryo, hem AeroVerify modelinde hem gerçek ArduPlane'de aynı hız, irtifa ve rüzgarla uçuruluyor:
  - durgun havada bekleme dairesi
  - 8 m/s batı rüzgarında bekleme dairesi
  - 60 m tırmanma
  - doğrulama: 18 m/s, 6 m/s güney rüzgarı (kalibrasyonda kullanılmadı)
- Karşılaştırılan metrikler: yarıçap, yatış, yer hızı, gaz, irtifa saçılımı, tırmanma hızı ve süresi.
- SITL gösterge hava hızı uçurur. Model aynı gerçek hava hızını uçsun diye, uçağın deniz seviyesine göre irtifasından ISA yoğunluğuyla dönüşüm yapılıyor.
- Ortalamalar yalnızca tam turlar üzerinden alınıyor. Rüzgarda uçak yavaş tarafta daha uzun kaldığı için yarım tur sonucu kaydırıyordu.
- Gerçek ArduPlane SITL'de sonuç: **%100 (HIGH)**, 31/31 metrik tolerans içinde. Kalibrasyonda kullanılmayan doğrulama senaryosu da %100 (yarıçap 93,0 / 93,5 m, yatış 24,2° / 23,9°, gaz %30,3 / %30,4).
- Düzeltme: sunucu, çekirdeğe giden girdiden yeni `fixedWingCruiseMps` ve `startHeadingDeg` alanlarını siliyordu. İlk denemede model bu yüzden hep 22 m/s uçtu ve uyum %78'de kaldı.

### Model düzeltmesi
- Dolu pil sabit kanadın itkisini %12 fazla gösteriyordu (gaz tahmini 2–4 puan düşüktü). Artık yalnızca pil gerilimi düştüğünde itki azalıyor, dolu pil nominal itki veriyor. Çok rotorlu sonuçları değişmedi.

### Arayüz
- Gerçek otopilot sekmesinde araç seçimi (otomatik / ArduCopter / ArduPlane). Sol panelde sabit kanat seçiliyse ArduPlane seçili geliyor.
- Uçak için bekleme irtifası, bekleme süresi ve irtifa basamağı alanları; grafikte kuzey konumu yerine yatış açısı.
- Sadakat panelinde ArduCopter / ArduPlane seçimi ve uçak senaryoları.

### Testler (159 → 162)
- 3 yeni MCP testi:
  - uçak parametre süzgeci ve kazanç oranları
  - kayıtlı bir uçuştan metrikler ve kontroller
  - modelin bekleme ve tırmanma sonuçlarının SITL ölçümleriyle uyumu

## 1.17.0: Sabit kanat, gerçek ArduPlane SITL'e göre kalibre edildi

Sabit kanat gövdesi artık çok rotorlu gibi davranan yaklaşık bir model değil. Gerçek ArduPlane SITL'de ölçülen uçuşlara göre ayarlanmış, ayrı bir uçak modeli var.

### Yeni uçak modeli (`core/sim/fixed_wing.hpp`)
- Koordineli dönüş yapan nokta kütle modeli: L1 seyrüsefer (NAVL1_PERIOD 15), TECS irtifa/hız kontrolü, yatış hız sınırı, gaz gecikmesi, enerji denklemiyle hava hızı.
- Uçak havada duramaz: hedefe varınca saat yönünde daire çizer (WP_LOITER_RAD 80). Ara yol noktalarında daire çizmez, 50 m yatay ve 8 m dikey yarıçapta noktayı yakalayıp bir sonrakine geçer.
- Çok rotorlu senaryolar uçak için ölçekleniyor: mesafeler ×10, geofence ×14, süre ×2,5 (en çok 120 s).
- Uçağa özgü arıza tepkileri: düşük pilde iniş yerine eve dönüş (RTL); GPS ve EKF arızasında iniş yerine daire (`GPS_LOSS_CIRCLE`, `EKF_FAILSAFE_CIRCLE`).
- Uçuş yasağı bölgesi için yeni kaçınma: rota bölgeye 30 m'den fazla yaklaşırsa geofence içinde kalan taraftan bir sapma noktası seçiliyor.
- Kütle 2,25 → 2,00 kg (SITL uçağıyla aynı). Akım modeli gaza göre.
- Çok rotorlu ve VTOL çıktıları değişmedi: 33 altın girdi önceki sürümle bayt bayt aynı.

### Kalibrasyon (`calibration/arduplane_sitl_reference.json`)
- Yeni MCP aracı **`probe_arduplane_sitl`** (araç sayısı 29 → 30). Mission Planner veya `sim_vehicle.py` ile açılmış bir ArduPlane SITL'e bağlanıp ölçüm uçuşu yapıyor:
  - `takeoff_wind`: kalkış, bacak uçuşu, rüzgarsız ve 8 m/s yan rüzgarlı daire.
  - `performance`: 16/22/28 m/s'de düz daire, tırmanma ve alçalma.
- Modelin SITL'e göre farkı:
  - 16/22/28 m/s düz dairede yarıçap ±0,4 m, yatış ±0,2°, gaz ±0,1 puan.
  - Tırmanma ve alçalma hızı 4,75 m/s; SITL'de 4,7 m/s.
  - 8 m/s yan rüzgarda yarıçap 96 m; SITL'de 97,6 m.
- MAVLink köprüsü uçağı tanıyor: ArduPlane uçuş modu tablosu, `COMMAND_INT` / `DO_REPOSITION`, VFR_HUD hava hızı.
- Parametre dışa aktarımı ve PX4 karşılaştırması gerçek ArduPlane değerlerini kullanıyor: AIRSPEED_CRUISE 22, AIRSPEED_MIN 10, AIRSPEED_MAX 30, ROLL_LIMIT_DEG 65, TECS_CLMB_MAX 5, TECS_SINK_MAX 5, WP_LOITER_RAD 80, WP_RADIUS 50, NAVL1_PERIOD 15.

### Arayüz
- Sabit kanatta motor göstergesi dört çubuk yerine tek **Gaz** çubuğu.
- Sabit kanat seçildiğinde senaryonun neden büyütüldüğünü anlatan kısa not.

### Testler (151 → 159)
- C++: 5 yeni uçak testi, SITL ölçümlerine karşı denetleniyor:
  - üç hızda daire
  - yan rüzgarda daire
  - seyir gazı ve tırmanma sınırı
  - uçağın asla havada durmaması
  - 4/4 yol noktası, uçuş yasağı bölgesi ve geofence ihlali olmadan
- MCP: 3 yeni test (çember uydurma, faz özeti, uçak mod tablosu).

## 1.16.0: Sunucu, çekirdek ve ajan da iki dilli

Artık yalnızca arayüz değil, sunucunun ürettiği her metin de İngilizce (varsayılan) ve Türkçe.

### Nasıl çalışıyor
- Arayüz her istekte dilini gönderiyor (`X-AeroVerify-Lang`). Kararlar, hata nedenleri, ajan teşhisleri, raporlar ve MCP araç açıklamaları o dilde dönüyor.
- Dil değiştirildiğinde senaryo listesi yenileniyor ve son doğrulama yeni dilde tekrar çalışıyor.
- **C++ çekirdeği:** JSON girdisinde `"lang": "tr"` (komut satırında `--lang tr`). Senaryo ve gövde adları ile hata nedenleri iki dilde. Türkçe çıktı önceki sürümle bayt bayt aynı (40 girdilik altın çıktı karşılaştırması); fizik değişmedi.
- **Python ajanı:** hipotezler ve planlar iki dilde (`--lang tr`). Ayar kararları dile bağlı değil (testle doğrulandı).
- **MCP (stdio) ve CI komut satırı:** varsayılan İngilizce; `AEROVERIFY_LANG=tr` ile Türkçe.
- **Başlatıcı:** mesajlar sistem diline göre; `AEROVERIFY_LANG` ile seçilebiliyor. `AeroVerify.cmd` iki dilde yazıyor.
- Altyapı: `mcp/i18n.ts` (istek başına dil, `L('English', 'Türkçe')`), `mcp/locales_tr.ts` (sabit metinlerin Türkçesi).

### API değişiklikleri
- Senaryo zorluk değerleri İngilizce: `low` / `medium` / `critical`.
- Sadakat kıyaslaması sonucu: `HIGH` / `MEDIUM` / `LOW` / `NOT_RUN`.
- Kopan köprü bağlantısının uçuş modu: `LINK_LOST`.

### Belgeler ve testler (149 → 151)
- **`INSTALL.md`**: kurulum rehberinin İngilizcesi. README ve KURULUM.md birbirine bağlantı veriyor.
- 2 yeni test: çekirdek, ajan, senaryo kataloğu ve araç açıklamalarının iki dilde doğru döndüğünü, fiziğin dile göre değişmediğini denetliyor.

## 1.15.0: Yeni tasarım ve İngilizce/Türkçe arayüz

### Arayüz iki dilli
- Arayüz artık **İngilizce** açılıyor; sağ üstteki **EN / TR** düğmesiyle Türkçeye geçiliyor. Seçim tarayıcıda hatırlanıyor.
- Tüm sekmelerdeki metinler (sonuçlar, 3B oynatıcı, görev planlayıcı, gerçek otopilot, parametre dışa aktarma, ajan ve araçlar, MCP konsolu) iki dilde. Yüzdeler dile göre yazılıyor (`45%` / `%45`).
- Altyapı: `ui/i18n.tsx` (İngilizce metin anahtar, eksik çeviri İngilizceye düşer) ve `ui/locales/tr.ts` (yaklaşık 900 çeviri).
- Henüz Türkçe kalanlar: sunucunun ürettiği metinler (karar özetleri, çekirdek ve ajan açıklamaları, MCP araç açıklamaları). Bunlar bir sonraki adımda İngilizceye taşınacak.

### Yeni görünüm
- Varsayılan **açık tema**; koyu tema da yenilendi. Yeni renkler: hava sahası mavisi ana renk, hedefler için harita macentası, nötr tonlar.
- Okunaklılık için tasarlanmış **Atkinson Hyperlegible** yazı tipi (çevrimdışı paketlenmiş). Küçük yazılar büyütüldü.
- Sol panel üç adımlı kurulum oldu: **1 Araç → 2 Senaryo → 3 Koşullar**. Donanım ve sensör arızaları açılır bölümde.
- İlk açılışta "Başlarken" rehberi. Sonuç sekmesinde tek satırlık karar şeridi ve üç önemli ölçüm.
- Grafikler: eksen değerleri, ızgara, eşik çizgisi, açıklama (legend) ve fareyle değer okuma. Renkler renk körlüğü denetiminden geçti.
- Dar ekran ve telefon: kurulum paneli çekmece olarak açılıyor, üstte durum çubuğu var.
- Gelişmiş sekmeler "Advanced / Gelişmiş" başlığı altında toplandı.

### Testler (144 → 149)
- 5 dil testi: anahtar ve yer tutucu (`{n}`) tutarlılığı, Türkçe karşılıklar, eksik çevirinin İngilizceye düşmesi.

## 1.14.0: Tek adımda kurulum ve kurulumsuz taşınabilir paket

### Kullanıcılar için: taşınabilir paket
- `AeroVerify-<sürüm>-windows-x64.zip` indirilip açıldıktan sonra **`AeroVerify.cmd`** çift tıklanıyor. Node.js, Python ve derleyici gerekmiyor.
- Paketin içinde şunlar var: sunucunun esbuild ile tek dosyaya paketlenmiş hâli, Node.js, CPython'un Windows gömülü (embeddable) dağıtımı, derlenmiş C++ çekirdeği ve arayüz.
- `npm run package -- --smoke` paketi oluşturuyor. Ardından paketi kaynak klasörden bağımsız başlatıp arayüzü, C++ çekirdeğini ve Python ajanını deniyor.
- `.github/workflows/release.yml`: `v*` etiketi gönderildiğinde Windows ve Linux paketlerini üretip GitHub Releases'a ekliyor.

### Geliştiriciler için: tek adımda başlatıcı
- **`AeroVerify.cmd`** (Windows) ve **`aeroverify.sh`** (Linux/macOS) eklendi. Node.js yoksa `winget` ile kurmayı öneriyor.
- **`scripts/aeroverify.mjs`** eksik Python'u ve C++ derleyicisini (WinLibs; MSYS2 gerekmez) `winget` ile kurmayı öneriyor ve kurulumdan sonra PATH'i yeniliyor.
- `npm ci`, çekirdek ve arayüz derlemesini yalnızca kaynak değiştiyse çalıştırıyor.
- İlk açılışta masaüstü kısayolu öneriyor, sunucuyu başlatıyor ve tarayıcıyı açıyor.
- AeroVerify zaten açıksa yalnızca tarayıcıyı açıyor. Port doluysa sonraki boş portu seçiyor.
- `doctor` komutu hiçbir şeyi değiştirmeden eksikleri raporluyor.
- `npm run launch`, `npm run setup` ve `npm run doctor` komutları eklendi. `--yes` seçeneği onay sormadan kuruyor.

### Düzeltmeler
- Sunucu arayüz klasörünü kendi konumuna göre değil proje köküne göre buluyor (paketlenmiş sunucu için gerekliydi).
- Python ajanı kardeş modüllerini izole yorumlayıcıda da (gömülü Python) bulabiliyor.

### Belgeler ve testler (136 → 144)
- **`KURULUM.md`**: adım adım kurulum ve sorun giderme rehberi. README'ye "Install in one step" bölümü eklendi.
- 8 başlatıcı testi eklendi: sürüm ayrıştırma, Windows PATH yenileme, WinLibs ve Python yolları, `.env` okuma, paket algılama, `doctor`.

## 1.13.1: Büyük dosyalar bölündü (davranış değişikliği yok)

### Neden
`core/physics_engine.hpp` (2120 satır; tek bir `runSimulation` fonksiyonu 1260 satırdı) ve `mcp/control_plane.ts` (2226 satır) fizik, kontrol, puanlama, protokol ve araç tanımlarını iç içe barındırıyordu. 1.13.0'daki kalibrasyonda tek bir kontrolcü değişikliği yaw'ı, puanlamayı ve senaryo sonuçlarını birlikte etkiledi. Bu nedenle hataların kaynağını bulmak zorlaştı.

### C++ çekirdeği → `core/sim/` (17 dosya)
- `runSimulation`, `Simulation` sınıfına dönüştü ve her adımda sırayla çalışan 8 aşamaya ayrıldı: ortam ve arızalar → GPS, batarya ve failsafe → durum kestirimi → uçuş modu ve görev → kontrol ve karıştırıcı → RK4 dinamiği → telemetri ve MAVLink → iniş veya çarpma.
- Tipler, gövdeler, senaryolar, JSON girdisi, değerlendirme ve JSON çıktısı ayrı dosyalarda. Dosya haritası `core/sim/README.md` içinde.
- `physics_engine.hpp` aynı API'yi sunan ince bir giriş noktası olarak kaldı.
- **Kanıt:** 40 girdi (6 senaryo × 4 gövde ve özel PID/failsafe ayarları) ile çekirdeğin JSON çıktısı bölmeden önce ve sonra **bayt bayt aynı**.

### MCP kontrol düzlemi → 8 modül
- `mcp_protocol`, `tool_definitions`, `tool_dispatch`, `kernel_runner`, `scenario_catalog`, `monte_carlo`, `param_exporters` ve `audit_log`.
- `control_plane.ts` aynı 62 dışa aktarımı sunan bir cephe (facade) ve JSON-RPC yönlendiricisi olarak kaldı. Sunucu, stdio MCP sunucusu, CI aracı ve testler değişmeden çalışıyor.
- **Kanıt:** Eski ve yeni modülün dışa aktarımları, araç tanımları ve `initialize`, `tools/list`, `resources/list`, `tools/call` yanıtları birebir aynı.

### Derleme
- `scripts/build-core.mjs` ve `core/Makefile` artık `core/sim/*.hpp` değişikliklerini de algılayıp yeniden derliyor.

## 1.13.0: İç model gerçek ArduCopter'a göre kalibre edildi (sadakat %50 → %100)

### Sonuç (ArduCopter 4.8.0-dev SITL, gerçek konum `SIM_STATE` ile ölçüldü)
| Senaryo | 1.12.0 | 1.13.0 |
| :--- | :---: | :---: |
| nominal | %71 | **%100** |
| şiddetli rüzgâr + hamle | %43 | **%100** |
| GPS kesintisi | %29 | **%100** |
| motor + barometre arızası | %57 | **%100** |
| doğrulama senaryosu (kalibrasyonda kullanılmadı) | — | **%100** |
| **Genel** | **%50 DÜŞÜK** | **%100 YÜKSEK** (35/35 metrik) |

Kalan farklar tolerans içinde: iç model tepe eğimini ~2–4° ve motor komutunu en fazla ~12 puan fazla tahmin ediyor.

### Çekirdek (C++20) kalibrasyonu
- **Toplam eğim sınırı:** ArduPilot gibi yatış açısının toplamı sınırlanıyor; önceden her eksen ayrı sınırlandığı için çapraz manevrada 22° sınırda 34°'ye çıkılıyordu.
- **ArduPilot tarzı konum kontrolcüsü:** Araçtan bağımsız, ivme (2,5 m/s²) ve jerk (5 m/s³) sınırlı hedef yörünge; konum-P + hız-PI + ivme ileri beslemesi ve hız integratöründe anti-windup. Eski yapı hover'da ±20°'lik sürekli salınım (limit cycle) üretiyordu; RMS eğimin fazla çıkmasının asıl nedeni buydu.
- **Hedef açı hızının ileri beslemesi** (ATC_RATE_FF benzeri) ile tutum, navigasyon komutunu gecikmesiz izliyor.
- **EKF bir hata-durum filtresi olarak modellendi:** Tahmin, IMU ile ilerletilen gerçek değer artı bir hata. Önceki alçak geçiren filtre her kontrol döngüsüne sahte faz gecikmesi ekliyordu.
- **Sürükleme SITL çerçevesine göre kalibre edildi:** Doğrusal (rotor momentum) + karesel terim. Eski katsayı sürüklemeyi ~2,5 kat düşük tahmin ediyordu; bu yüzden karşı rüzgârda hız fazla iyimserdi.
- **EKF failsafe → LAND:** Yardımcı sensör olmadan GPS kaybında 8,4 s ölü hesaptan sonra (ArduCopter'da ölçüldü) araç seviyeye geliyor, rüzgârla sürükleniyor, 4 s bekleyip 1,5 / 0,5 m/s ile iniyor. GPS geri gelse de failsafe sürüyor. Yerde motorlar kapanıyor; bu bir çarpma sayılmıyor.
- **Yaw kontrolü:** Karıştırıcının yaw yolu ~2 s'lik bir zaman sabiti bırakıyordu ve zayıf bir motorun sabit yaw torku aracı döndürüyordu. Yaw yetkisi düzeltildi ve bir yaw hız integratörü eklendi; araç artık gerçek ArduCopter gibi yönünü koruyor.
- Senaryolar rüzgâr trim'i yüklenmiş, oturmuş bir hover'dan başlıyor.

### Değerlendirme kuralları
- **Hava sahası ihlali ve çarpma artık her zaman FAIL** (puan 65'in üstünde olsa bile; önceden WARN olabiliyordu).
- **İlerleme yok kuralı:** Tek hedefli bir görev, hiçbir failsafe devreye girmeden rotanın %75'inden fazlası kalmışken biterse (ör. eğim sınırının yenemediği karşı rüzgâr) `MISSION_NO_HEADWAY` olarak işaretleniyor. Yavaş ama düzenli ilerleme cezalandırılmıyor.

### Sadakat kıyaslaması
- **Kıyaslama hatası düzeltildi:** SITL'in varsayılan `SIM_WIND_T=0` ayarı rüzgârı 60 m altında √(irtifa/60) ile ölçekliyordu; 15–22 m'de senaryo rüzgârı sessizce yarıya iniyordu. Artık irtifadan bağımsız rüzgâr profili kullanılıyor ve hamle başlangıcı (`SIM_WIND_TC`) iç modele yakın.
- Gerçek tarafta konum ve tutum artık EKF tahmini yerine simülatörün **gerçek durumundan** (`SIM_STATE` #108) okunuyor. Böylece GPS kaybı ve barometre kayması iki tarafta da fiziksel olarak ölçülüyor.
- **Adil kıyas:** SITL'in yeniden üretemediği etkiler (pusula biası, rüzgâr kesmesi, IMU biası, batarya çökmesi, faydalı yük) iç modelde de kapatılıyor.
- Yeni **`holdout_crosswind`** doğrulama senaryosu eklendi (kalibrasyonda kullanılmadı).
- Senaryolar arasında iniş sağlamlaştırıldı: önce ortam geri yükleniyor, sonra iniliyor. Yerde takılan bir araç (yalnızca doğrulanmış simülatörde) DISARM ediliyor. Kalkış birkaç kez yeniden deneniyor.
- Tam hızlı izler için `onTracks` kancası eklendi.

### Testler (134 → 136)
- **Kalibrasyon regresyon testi:** `mcp/fidelity_reference.json` dosyası gerçek ArduCopter ölçümlerini saklıyor. Bir fizik değişikliği uyumu %85'in altına düşürürse CI simülatörsüz olarak kırılıyor.
- C++: EKF failsafe LAND (optik akış ile tetiklenmemesi) ve toplam eğim sınırı testleri.
- MAVLink: `SIM_STATE` çözümleyicisi pymavlink fixture'ı ile doğrulanıyor.

### Senaryo sonuçlarına etkisi (kapalı döngü ajanı yine hepsini PASS'e getiriyor)
- `pid_oscillation_step` FAIL (0): Yanlış ayarlı kazançlar basamaktan sonra kontrol kaybına yol açıyor.
- `wind_energy_crisis` FAIL (48): Gerçekçi sürüklemeyle 16 m/s hamlede ilerleme yok.
- `mission_geofence_rtl` FAIL (68): NFZ ihlali artık kesin FAIL.
- README'deki "flight-ready" ifadesi "SITL-verified" olarak düzeltildi.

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
