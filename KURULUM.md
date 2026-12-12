# AeroVerify: kurulum ve başlatma

*English: [INSTALL.md](INSTALL.md)*

İki yol var. Yalnızca kullanacaksanız **1. yolu**, kodu geliştirecekseniz **2. yolu** seçin.

## 1. Taşınabilir paket (önerilen, kurulum yok)

Node.js, Python veya derleyici kurmanız gerekmez; hepsi paketin içinde.

1. GitHub'daki **Releases** sayfasından `AeroVerify-<sürüm>-windows-x64.zip` dosyasını indirin.
2. Zip'e sağ tıklayıp **Tümünü ayıkla** deyin. Doğrudan zip içinden çalıştırmayın.
3. Klasördeki **`AeroVerify.cmd`** dosyasına çift tıklayın.
   - Windows "Bilgisayarınız korundu" uyarısı gösterirse **Ek bilgi → Yine de çalıştır** deyin. Dosya imzasız bir betik olduğu için bu uyarı normaldir.
   - İlk açılışta masaüstüne kısayol eklemek isteyip istemediğiniz sorulur.
4. Tarayıcı kendiliğinden açılır (`http://127.0.0.1:3001`). Arayüz İngilizce açılır; sağ üstteki **EN / TR** ile Türkçeye geçebilirsiniz.

**Kapatmak için** siyah pencereyi kapatın. Arka planda hiçbir şey çalışmaya devam etmez.
**Kaldırmak için** klasörü silmeniz yeterli.

## 2. Kaynak koddan (geliştiriciler)

```
git clone https://github.com/dundaryusuf566-maker/aeroverify.git
```

Ardından klasördeki **`AeroVerify.cmd`** dosyasına çift tıklayın. Başlatıcı şunları yapar:

| Eksikse | Ne yapılır |
| :--- | :--- |
| Node.js 20.6+ | `winget` ile kurmayı önerir (`OpenJS.NodeJS.LTS`) |
| Python 3.10+ | `winget` ile kurmayı önerir (`Python.Python.3.12`) |
| C++20 derleyicisi | `winget` ile kurmayı önerir (`BrechtSanders.WinLibs.POSIX.UCRT`, MSYS2 gerekmez) |
| npm bağımlılıkları | `npm ci` çalıştırır |
| C++ çekirdeği, arayüz | Yalnızca kaynak değiştiyse yeniden derler |

Hiçbir şey sormadan kurmak için: `AeroVerify.cmd --yes`.
Her kurulum için önce onay istenir. Windows'un yönetici onay penceresi açılabilir.

**Linux / macOS:** `sh aeroverify.sh`. Node.js 20.6+, Python 3 ve g++/clang++ önceden kurulu olmalıdır.

Başlatıcı mesajları sistem diline göre Türkçe veya İngilizce çıkar. `AEROVERIFY_LANG=tr` ya da `AEROVERIFY_LANG=en` ile seçebilirsiniz.

## Sorun giderme

| Durum | Çözüm |
| :--- | :--- |
| Neyin eksik olduğunu görmek | `node scripts/aeroverify.mjs doctor` (pakette: `runtime\node\node.exe app\aeroverify.mjs doctor`) |
| Port 3001 başka bir programda | Başlatıcı otomatik olarak sonraki boş portu seçer. Sabit port için `.env` içine `PORT=3005` yazın. |
| AeroVerify zaten açıksa | Tekrar çift tıklamak yeni sunucu açmaz; yalnızca tarayıcıyı açar. |
| "Python bulunamadı" | Kapalı döngü ajanı çalışmaz, geri kalan her şey çalışır. Taşınabilir paket bu sorunu yaşamaz. |
| Mission Planner SITL ile uçuş testi | Mission Planner'da SIMULATION → Multirotor'u başlatın; AeroVerify'da port **5762** kullanın. |

## Sunucu ve MCP araçlarının dili

- Web arayüzü her istekte kendi dilini gönderir; kararlar, teşhisler ve raporlar o dilde döner.
- MCP istemcileri (stdio) İngilizce alır. Türkçe için `AEROVERIFY_LANG=tr` ayarlayın.
- C++ çekirdeği ve Python ajanı JSON girdisinde `"lang": "tr"` alır (komut satırında `--lang tr`); varsayılan İngilizcedir.

## Taşınabilir paketi kendiniz oluşturmak

Windows'ta, kaynak klasörde:

```
npm run package -- --smoke
```

`release\AeroVerify-<sürüm>-windows-x64.zip` oluşur. `--smoke`, paketi kaynak klasörden bağımsız başlatıp arayüzü, C++ çekirdeğini ve Python ajanını dener.

`v1.16.0` gibi bir etiket gönderildiğinde `.github/workflows/release.yml` aynı paketi GitHub'da otomatik üretir ve Releases sayfasına ekler.
